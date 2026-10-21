import type { Pool } from 'pg';
import { accessToModel } from '../access.js';
import { AuthError, type Principal } from '../auth.js';
import type { RunKnowledge } from '../agent/tools.js';
import type { ProposalFiled } from '../agent/stepper.js';
import { proposedBy } from '../../../src/agent/propose.js';
import type { KnowledgeDraft } from '../../../src/knowledge/types.js';
import { approvedFor, KnowledgeError, submit } from './store.js';

/**
 * The knowledge a step of a run may draw on.
 *
 * The client is read from the run's case on every step, after checking the run's owner
 * can still open it: access can be withdrawn mid-run, and then the run falls back to the
 * shared knowledge rather than keeping a client's. A run with no case draws on the shared
 * knowledge only.
 */
export async function runKnowledge(pool: Pool, principal: Principal, modelId: string | null, at: Date): Promise<RunKnowledge> {
  let client: string | null = null;
  if (modelId) {
    try {
      client = (await accessToModel(principal, modelId)).client;
    } catch (error) {
      if (!(error instanceof AuthError)) throw error;
    }
  }
  return { entries: await approvedFor(pool, client), client, at };
}

/**
 * How a run files a knowledge proposal: as a submission, attributed to the agent.
 *
 * The case is this function's argument, not the agent's, and `submit`'s `fromCase` then
 * forces the entry's scope to that case's client — so there is no path from a tool call to
 * a shared entry, and none to another client's. Filing fails closed: a case with no client
 * is refused by `submit` with a 409, which comes back here as a problem the model is told
 * about rather than an exception that ends the run.
 *
 * `submittedBy` says plainly that a model wrote it, and names the run, so the approver can
 * read the whole run before deciding. A proposal whose provenance was the owner's email
 * would look like the owner had written it.
 */
export function proposeFromRun(
  pool: Pool,
  run: { runId: string; ownerEmail: string; modelId: string | null },
  client: string | null,
  at: Date,
): (draft: KnowledgeDraft) => Promise<ProposalFiled> {
  return async (draft) => {
    if (!run.modelId) return { ok: false, problems: ['This run is not on a case, so there is no client to file knowledge under.'] };
    try {
      const entry = await submit(pool, proposedBy(run.runId, run.ownerEmail), draft, at, { modelId: run.modelId, client });
      return { ok: true, id: entry.id, status: entry.status };
    } catch (error) {
      if (error instanceof KnowledgeError) return { ok: false, problems: error.problems.length ? error.problems : [error.message] };
      throw error;
    }
  };
}
