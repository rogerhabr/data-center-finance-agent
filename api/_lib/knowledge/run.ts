import type { Pool } from 'pg';
import { accessToModel } from '../access.js';
import { AuthError, type Principal } from '../auth.js';
import type { RunKnowledge } from '../agent/tools.js';
import { approvedFor } from './store.js';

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
