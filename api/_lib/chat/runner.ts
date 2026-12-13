import type { Pool } from 'pg';
import type { ModelInputs } from '../../../src/engine/types.js';
import { AuthError } from '../auth.js';
import {
  appendEvent,
  expireTurn,
  FINAL_STATUSES,
  finishTurn,
  loadHistory,
  readEvents,
  readTurn,
} from './store.js';
import { chatTurn, type ChatModel, type TurnEvent, type TurnMetrics } from './turn.js';

/*
 * Runs a turn, or replays one, and owns everything about time.
 *
 * WHY THE TURN DOES NOT DEPEND ON THE CONNECTION. The answer is generated and saved whether
 * or not anyone is still listening. A phone that drops the connection in a lift reconnects
 * with the last sequence number it saw and gets the rest of the same answer, because the
 * answer was never tied to the request that started it.
 *
 * TIME. A turn gets `TURN_DEADLINE_MS` and the function gets more (see vercel.json), so a
 * slow turn ends with a message and a Retry, not a platform timeout with no message at
 * all. A heartbeat goes out every `HEARTBEAT_MS` while the model works, so the browser can
 * tell "still thinking" from "connection gone" without guessing from silence.
 */

/** Longest a turn may run before it is ended with a message. Under the function's 120 s. */
export const TURN_DEADLINE_MS = 100_000;
/** How often the browser hears that the turn is still alive, and how often a stop is looked for. */
export const HEARTBEAT_MS = 1_000;
/** How long a claimed turn counts as owned by its runner. Past this a reader may mark it failed. */
export const LEASE_MS = TURN_DEADLINE_MS + 15_000;
/** How long one replay request waits for a running turn before the client reconnects. */
export const REPLAY_WAIT_MS = 105_000;
const REPLAY_POLL_MS = 400;

export const DEADLINE_LINE = "That took longer than I allow for one answer, so I stopped. Your question is kept: try it again.";
export const FAILED_LINE = "I couldn't finish that answer. Your question is kept: try it again.";

export type StreamEvent =
  | TurnEvent
  | { type: 'failed'; message: string; retryable: boolean }
  | { type: 'stopped'; reply: string };

/** Where events go while somebody is listening. Closing it stops nothing but the sending. */
export interface Sink {
  event(seq: number, event: StreamEvent): void;
  heartbeat(): void;
  readonly closed: boolean;
}

export interface RunnerDeps {
  pool: Pool;
  model: ChatModel;
  now?: () => number;
  turnDeadlineMs?: number;
  heartbeatMs?: number;
  log?: (line: string) => void;
}

export function isTerminal(e: { type?: unknown }): boolean {
  return e.type === 'done' || e.type === 'failed' || e.type === 'stopped';
}

/** Runs a claimed turn to its end, saving every event, sending them while the sink is open. */
export async function runTurn(
  deps: RunnerDeps,
  args: { conversationId: string; turnId: string; said: string; scenario: ModelInputs; told: readonly string[] },
  sink: Sink,
): Promise<void> {
  const { pool } = deps;
  const now = deps.now ?? Date.now;
  const log = deps.log ?? ((line: string) => console.log(line));
  const started = now();
  const controller = new AbortController();
  let abortedBy: 'deadline' | 'stop' | null = null;

  let seq = 0;
  let saving: Promise<void> = Promise.resolve();
  let saveError: unknown = null;
  let held: { seq: number; event: StreamEvent } | null = null;
  const emit = (event: StreamEvent) => {
    seq += 1;
    const n = seq;
    /*
     * The terminal event is held back until the turn is recorded as finished. Sent first,
     * a quick next question could start before this turn counted as history, and the model
     * would answer it without the exchange just had.
     */
    if (isTerminal(event)) held = { seq: n, event };
    else if (!sink.closed) sink.event(n, event);
    // Saved in order, without making the person wait on the database for each sentence.
    saving = saving.then(() =>
      appendEvent(pool, args.conversationId, args.turnId, n, event).catch((error) => {
        saveError = error;
      }),
    );
  };

  const deadline = setTimeout(() => {
    abortedBy = 'deadline';
    controller.abort();
  }, deps.turnDeadlineMs ?? TURN_DEADLINE_MS);
  let polling = false;
  const ticker = setInterval(() => {
    if (!sink.closed) sink.heartbeat();
    if (polling) return;
    polling = true;
    readTurn(pool, args.conversationId, args.turnId)
      .then((t) => {
        if (t?.status === 'stop_requested' && !controller.signal.aborted) {
          abortedBy = 'stop';
          controller.abort();
        }
      })
      .catch(() => undefined)
      .finally(() => {
        polling = false;
      });
  }, deps.heartbeatMs ?? HEARTBEAT_MS);

  const reply: string[] = [];
  let done: Extract<TurnEvent, { type: 'done' }> | null = null;
  let failure: string | null = null;
  try {
    const history = await loadHistory(pool, args.conversationId, args.turnId);
    for await (const event of chatTurn(
      deps.model,
      { said: args.said, scenario: args.scenario, history, told: args.told },
      controller.signal,
      now,
    )) {
      if (event.type === 'sentence') reply.push(event.text);
      if (event.type === 'done') done = event;
      emit(event);
    }
  } catch (error) {
    if (!controller.signal.aborted) {
      failure = error instanceof Error ? error.message : String(error);
      console.error('[chat]', error);
    }
  } finally {
    clearTimeout(deadline);
    clearInterval(ticker);
  }

  let status: 'done' | 'stopped' | 'failed';
  if (done) {
    status = 'done';
  } else if (abortedBy === 'stop') {
    status = 'stopped';
    emit({ type: 'stopped', reply: reply.join(' ') });
  } else if (abortedBy === 'deadline') {
    status = 'failed';
    failure = 'deadline';
    emit({ type: 'failed', message: DEADLINE_LINE, retryable: true });
  } else {
    status = 'failed';
    // A refused key is the one failure the person can act on, so it is said as itself.
    const message = failure && /API key/.test(failure) ? failure : FAILED_LINE;
    emit({ type: 'failed', message, retryable: true });
  }

  await saving;
  const metrics: TurnMetrics & { status: string; saveFailed: boolean } = {
    ...(done?.metrics ?? {
      firstSentenceMs: null,
      totalMs: now() - started,
      modelCalls: 0,
      toolCalls: [],
      corrections: 0,
      usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
    }),
    status,
    saveFailed: saveError !== null,
  };
  await finishTurn(pool, args.conversationId, args.turnId, {
    status,
    reply: done?.reply ?? reply.join(' '),
    failure,
    metrics,
    told: done?.told ?? null,
  });
  const last = held as { seq: number; event: StreamEvent } | null;
  if (last && !sink.closed) sink.event(last.seq, last.event);
  // One line per turn, for the log and the nightly audit. No text of the conversation in it.
  log(`[chat-turn] ${JSON.stringify({ turnId: args.turnId, ...metrics })}`);
}

/**
 * Sends a turn's saved events after `after`, then follows the turn while it runs.
 *
 * Ends when the terminal event has been sent, or after `REPLAY_WAIT_MS`, when the client
 * reconnects again. A turn whose runner is gone (its lease has passed) is marked failed
 * here, with a failed event, so a reader is never left waiting on a function that died.
 */
export async function replayTurn(
  deps: { pool: Pool; now?: () => number; waitMs?: number; pollMs?: number; heartbeatMs?: number },
  args: { conversationId: string; turnId: string; after: number },
  sink: Sink,
): Promise<void> {
  const { pool } = deps;
  const now = deps.now ?? Date.now;
  const until = now() + (deps.waitMs ?? REPLAY_WAIT_MS);
  let after = args.after;
  let lastBeat = now();
  for (;;) {
    if (sink.closed) return;
    const events = await readEvents(pool, args.conversationId, args.turnId, after);
    for (const e of events) {
      sink.event(e.seq, e.event as StreamEvent);
      after = e.seq;
      if (isTerminal(e.event)) return;
    }
    const turn = await readTurn(pool, args.conversationId, args.turnId);
    if (!turn) throw new AuthError(404, 'No such turn.');
    if (FINAL_STATUSES.has(turn.status)) {
      // Final, but its last event not yet visible: read once more, then synthesise if absent.
      const rest = await readEvents(pool, args.conversationId, args.turnId, after);
      for (const e of rest) {
        sink.event(e.seq, e.event as StreamEvent);
        after = e.seq;
        if (isTerminal(e.event)) return;
      }
      const event: StreamEvent = { type: 'failed', message: FAILED_LINE, retryable: true };
      await appendEvent(pool, args.conversationId, args.turnId, after + 1, event);
      sink.event(after + 1, event);
      return;
    }
    if (turn.leaseUntil.getTime() < now()) {
      await expireTurn(pool, args.conversationId, args.turnId, new Date(now()));
      continue;
    }
    if (now() >= until) return;
    if (now() - lastBeat >= (deps.heartbeatMs ?? HEARTBEAT_MS)) {
      sink.heartbeat();
      lastBeat = now();
    }
    await new Promise((r) => setTimeout(r, deps.pollMs ?? REPLAY_POLL_MS));
  }
}
