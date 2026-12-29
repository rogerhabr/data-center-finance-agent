/**
 * Tell the server what the agent DID, so there is a record it cannot rewrite.
 *
 * The rubric wants the audit log append-only and outside the agent's own write scope. The
 * ledger in `ledger.ts` is neither: the agent writes it, rewrites it each turn, and since the
 * retention work can erase it on request. That is right for what the ledger holds and it is
 * not an audit log.
 *
 * WHAT GOES AND WHAT STAYS. No utterance is sent. The server refuses to store one, and this
 * file does not have one to send: `actionsOf` reads the interview's WRITES, which are paths
 * and values, and never its `said`. The reader's sentences stay in the browser where they can
 * be exported for the parser and forgotten on request; what the agent did goes where it
 * cannot be taken back. Putting spoken sentences into an append-only store the week after
 * shipping a Forget it button would have been a worse answer to privacy than no log at all.
 *
 * FAILURE IS NOT THE CONVERSATION'S PROBLEM. Every call here is fire-and-forget and every
 * failure is swallowed: signed out, offline, server down, a deployment without a database -
 * none of it may interrupt somebody mid-sentence. That is the same trade `writeRun` makes for
 * a full quota, and it is the reason this is not awaited anywhere.
 */
import type { Interview } from './interview.js';

/** One thing the agent did. Paths and values; never prose. */
export interface TrailAction {
  convoId: string;
  turn: number;
  kind: 'write' | 'skip' | 'close';
  path?: string | null;
  value?: number | string | boolean | null;
  owedBefore?: number | null;
  owedAfter?: number | null;
  region?: string | null;
}

/** The server caps an append at 24; sending more would be refused whole. */
export const TRAIL_CAP = 24;

/**
 * What this turn did, read from the interview's own writes.
 *
 * `since` is how many writes the server has already been told about, so a turn reports only
 * what is new - the interview carries every write of the conversation, not just this turn's.
 */
export function actionsOf(convoId: string, state: Interview, since: number, owedBefore: number): TrailAction[] {
  const fresh = state.writes.slice(since, since + TRAIL_CAP);
  const region = state.inputs.technical.region;
  const owedAfter = state.agenda.obligations.length;
  return fresh.map((w, i) => ({
    convoId,
    /* The write's own index, so a retry lands on the same row the first attempt would have. */
    turn: since + i,
    kind: 'write' as const,
    path: w.path,
    value:
      typeof w.value === 'number' || typeof w.value === 'boolean' || typeof w.value === 'string' ? w.value : null,
    owedBefore,
    owedAfter,
    region,
  }));
}

/**
 * Send them. Resolves to whether the server took them, and never rejects.
 *
 * `fetcher` is injected so the swallowing can actually be tested: a function that must not
 * throw is only proved by handing it something that throws.
 */
export async function sendTrail(
  actions: readonly TrailAction[],
  token: string | null,
  fetcher: typeof fetch = fetch,
): Promise<boolean> {
  if (actions.length === 0 || !token) return false;
  try {
    const response = await fetcher('/api/agent/conversation', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ actions: actions.slice(0, TRAIL_CAP) }),
    });
    return response.ok;
  } catch {
    /* Offline, blocked, aborted. The conversation is unaffected and says nothing about it:
     * there is nothing the reader could do, and an audit log is not their errand. */
    return false;
  }
}
