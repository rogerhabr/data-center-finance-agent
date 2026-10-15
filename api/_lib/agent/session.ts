import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import type { RecordedCall } from '../../../src/agent/valueRef.js';
import type { ModelInputs } from '../../../src/engine/types.js';
import { appendEntries, readEntries, type AgentRun, type RunEntry } from './runStore.js';
import { toolContent } from './toolContent.js';
import { applyTool, freshScenario } from './tools.js';
import type { ModelMessage } from './stepper.js';

/**
 * Everything a step needs that outlives the function it runs in.
 *
 * The run row holds the state machine; this holds the working material — the scenario the
 * tools act on, the transcript the model is re-sent, and the tool results a statement may
 * cite. All three are rebuilt from the database on every invocation, because the next step
 * will usually run in a different container and nothing in memory survives.
 */

export interface Session {
  scenario: ModelInputs;
  messages: ModelMessage[];
  recorded: RecordedCall[];
}

/** A change proposed at a gate and not yet applied. */
export interface ParkedCall {
  toolUseId: string;
  tool: string;
  args: Record<string, unknown>;
}

export async function loadMessages(pool: Pool, runId: string): Promise<ModelMessage[]> {
  const { rows } = await pool.query(
    `SELECT role, content FROM agent_run_messages WHERE run_id = $1 ORDER BY seq`,
    [runId],
  );
  return rows.map((r) => ({ role: r.role as 'user' | 'assistant', content: r.content }));
}

/**
 * Append only what is new.
 *
 * The stepper is handed the whole transcript and pushes onto it, so saving the lot each
 * time would duplicate every earlier turn. The count held before the step is the cut.
 */
export async function saveMessages(
  pool: Pool,
  runId: string,
  messages: readonly ModelMessage[],
  from: number,
): Promise<number> {
  let written = 0;
  for (const message of messages.slice(from)) {
    const { rows } = await pool.query(
      `INSERT INTO agent_run_messages (run_id, uuid, role, content)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (run_id, uuid) DO NOTHING
       RETURNING uuid`,
      [runId, randomUUID(), message.role, JSON.stringify(message.content)],
    );
    written += rows.length;
  }
  return written;
}

export async function saveScenario(
  pool: Pool,
  runId: string,
  scenario: ModelInputs,
): Promise<void> {
  await pool.query(`UPDATE agent_runs SET scenario = $2, updated_at = now() WHERE run_id = $1`, [
    runId,
    JSON.stringify(scenario),
  ]);
}

/**
 * Rebuild the citable results from the entry log.
 *
 * The log is the record, so the set of figures a statement may cite is derived from it
 * rather than carried separately. That means a reference can only resolve to something
 * that was actually written down — there is no in-memory cache a figure could come from
 * without having been recorded first.
 */
export function recordedFrom(entries: readonly RunEntry[]): RecordedCall[] {
  const calls: RecordedCall[] = [];
  for (const entry of entries) {
    if (entry.kind !== 'tool_result') continue;
    const payload = entry.payload as { tool?: string; result?: unknown } | null;
    if (!payload) continue;
    // The result entry's uuid is "<tool_use_id>:result"; the ref cites the call id.
    const id = entry.uuid.endsWith(':result') ? entry.uuid.slice(0, -':result'.length) : entry.uuid;
    calls.push({ id, tool: payload.tool ?? 'unknown', result: payload.result });
  }
  return calls;
}

/**
 * A change that was approved and has not yet been applied.
 *
 * Approving a gate sets the run back to queued; it deliberately does not apply anything,
 * so the change lands against the scenario as it stands when the next step runs. That
 * leaves two things to finish here, and missing either of them breaks the run: the tool
 * has to actually run, and the model's transcript has to receive a tool_result for the
 * tool_use it is still holding open. An assistant turn with an unanswered tool_use is
 * rejected outright by the API, so an approved gate that is not closed here does not
 * degrade — it stops the run dead on the next call.
 */
export function pendingApproval(entries: readonly RunEntry[]): ParkedCall | null {
  let parked: ParkedCall | null = null;
  let approved = false;

  for (const entry of entries) {
    if (entry.kind === 'approval_request') {
      const p = entry.payload as { tool?: string; args?: Record<string, unknown>; toolUseId?: string };
      parked = p?.toolUseId
        ? { toolUseId: p.toolUseId, tool: p.tool ?? '', args: p.args ?? {} }
        : null;
      approved = false;
      continue;
    }
    if (entry.kind === 'approval') {
      approved = Boolean((entry.payload as { approved?: boolean })?.approved);
      continue;
    }
    // A result for the parked call means it has already been applied.
    if (entry.kind === 'tool_result' && parked && entry.uuid === `${parked.toolUseId}:result`) {
      parked = null;
      approved = false;
    }
  }

  return approved && parked ? parked : null;
}

/**
 * Apply an approved change and close the open tool call.
 *
 * Writes the result to the entry log under the same uuid the stepper would have used, so
 * `pendingApproval` sees it as settled and a replayed step cannot apply it twice.
 */
export async function applyApproved(
  pool: Pool,
  run: AgentRun,
  session: Session,
  parked: ParkedCall,
): Promise<void> {
  const outcome = applyTool({ scenario: session.scenario }, parked.tool, parked.args);

  await appendEntries(pool, run.runId, run.stepCount, [
    {
      kind: 'tool_result',
      uuid: `${parked.toolUseId}:result`,
      payload: { tool: parked.tool, ok: outcome.ok, result: outcome.result, afterApproval: true },
    },
  ]);

  session.recorded.push({ id: parked.toolUseId, tool: parked.tool, result: outcome.result });
  session.messages.push({
    role: 'user',
    content: [
      {
        type: 'tool_result',
        tool_use_id: parked.toolUseId,
        content: toolContent(outcome.result),
      },
    ],
  });
}

/** Load the whole working session for a run, settling any approved gate first. */
export async function loadSession(pool: Pool, run: AgentRun): Promise<Session> {
  const entries = await readEntries(pool, run.runId, 0, 2000);
  const session: Session = {
    scenario: (run.scenario as ModelInputs | null) ?? freshScenario(),
    messages: await loadMessages(pool, run.runId),
    recorded: recordedFrom(entries),
  };

  const parked = pendingApproval(entries);
  if (parked) await applyApproved(pool, run, session, parked);

  return session;
}
