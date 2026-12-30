/**
 * What the conversation actually did, kept after the tab closes.
 *
 * Until now an `InterviewEvent` lived in memory and died with the tab, so the only thing the
 * improvement loop could learn from was a simulated respondent answering its own questions.
 * That measures the agent against my model of a reader, not against a reader. The gap between
 * those two is exactly where an agent fails quietly for months: APEX rejected about 270 orders
 * over three months and the diagnosis arrived at the end of it, because nothing wrote down
 * what the live runs had done.
 *
 * Three decisions worth stating, because each one could reasonably have gone the other way:
 *
 *  - **It is capped, oldest dropped.** localStorage is small, and silently losing the newest
 *    conversation to keep the oldest would be the wrong way round. The same reasoning as the
 *    version history in `autosave.ts`.
 *
 *  - **A miss keeps what was said; nothing else does.** An unreadable reply IS the parser's
 *    bug report — "as high as the bank will go" is a sentence the agent should learn to read,
 *    and there is no way to learn it from the fact that a miss occurred. Every other event is
 *    structural: a path, a value, which obligations moved. The reader's prose is not recorded
 *    anywhere the agent understood them, because there the structure already says it.
 *
 *  - **It writes every turn, not at the close.** A conversation that is abandoned is the most
 *    interesting one there is, and an interview is only `closed` when somebody says stop. The
 *    run is rewritten under its own id as it goes, the way a draft is.
 *
 * The store is injected, as in `autosave.ts`: the interesting behaviour is what happens when
 * `setItem` throws on a full quota, and a real localStorage cannot be made to throw on demand.
 */
import type { Store } from '../autosave.js';
import { isTurnStart } from './interview.js';
import type { Interview, InterviewEvent } from './interview.js';

export const LEDGER_KEY = 'dcfa.rodge.ledger.v1';

/** Conversations kept. Past this the oldest goes, so the newest is never the one lost. */
export const LEDGER_CAP = 40;

/** One conversation, as the loop will read it back. */
export interface LedgerRun {
  /** Stable across the turns of one conversation, so a run is rewritten and not duplicated. */
  id: string;
  /** When the conversation opened. */
  at: string;
  /** The case it was held on, so a line can be interpreted without the case beside it. */
  region: string;
  owedAtOpen: number;
  owedAtClose: number;
  asked: readonly string[];
  events: readonly InterviewEvent[];
}

const asRuns = (raw: string | null): LedgerRun[] => {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as LedgerRun[]) : [];
  } catch {
    /* A ledger that will not parse is a ledger somebody else wrote, or one a quota truncated.
     * Starting again loses history; refusing to start loses every future run. */
    return [];
  }
};

/**
 * How long a conversation is kept.
 *
 * The cap above bounds the ledger by COUNT, which is a storage limit and not a promise to
 * anybody. This bounds it by TIME, which is the one a reader would actually want: a miss keeps
 * what was said out loud, so this file holds the reader's own sentences, and "we keep them
 * until forty more conversations push them out" is not a retention rule - on a machine used
 * twice a month it means years.
 *
 * Thirty days is set by what the improvement loop needs, which is the only reason the record
 * exists: a miss is promoted into a golden case within days of being recorded, and a phrase
 * nobody has promoted in a month is not waiting to be useful. Keeping it longer would be
 * keeping it for no stated purpose.
 */
export const RETENTION_DAYS = 30;

const fresh = (run: LedgerRun, now: number): boolean => {
  const at = Date.parse(run.at);
  /* A run whose date will not parse is kept. It is either from an older shape or from a
   * truncated write, and silently deleting somebody's record because a field is malformed is
   * worse than keeping one line too long. */
  if (Number.isNaN(at)) return true;
  return now - at <= RETENTION_DAYS * 86_400_000;
};

/**
 * Reading applies the retention rule, so no caller can see past it and none has to remember to.
 *
 * Expired runs leave storage on the next write, because `writeRun` builds from this. That is a
 * deliberate ordering: reading is not a side effect, and a page that only reads should not
 * rewrite the reader's storage underneath them.
 */
export function readLedger(store: Store | null, now: number = Date.now()): LedgerRun[] {
  if (!store) return [];
  try {
    return asRuns(store.getItem(LEDGER_KEY)).filter((r) => fresh(r, now));
  } catch {
    return [];
  }
}

/**
 * Forget every conversation on this machine.
 *
 * The counterpart to the record existing at all. A reader who can see that their sentences were
 * kept must be able to remove them, and `localStorage.clear()` in a console is not an answer -
 * it is a different person's answer, and it takes the saved case with it.
 *
 * Returns whether storage is now empty of it. A browser that refuses the removal must not be
 * reported as success.
 */
export function forget(store: Store | null): boolean {
  if (!store) return false;
  try {
    store.removeItem(LEDGER_KEY);
    return store.getItem(LEDGER_KEY) === null;
  } catch {
    return false;
  }
}

/**
 * Write this conversation, replacing any earlier write of the same run.
 *
 * Returns whether it was kept. False is a real answer and the caller may ignore it: the
 * conversation still works without a ledger, and failing the interview because the browser
 * will not store a record of it would be the wrong trade.
 */
export function writeRun(store: Store | null, run: LedgerRun): boolean {
  if (!store) return false;
  const kept = readLedger(store).filter((r) => r.id !== run.id);
  kept.push(run);
  while (kept.length > LEDGER_CAP) kept.shift();
  try {
    store.setItem(LEDGER_KEY, JSON.stringify(kept));
    return true;
  } catch {
    /* Quota. Drop the oldest half and try once; a ledger that gives up at the first full
     * quota stops recording for good, which is the failure this module exists to prevent. */
    try {
      store.setItem(LEDGER_KEY, JSON.stringify(kept.slice(Math.floor(kept.length / 2))));
      return true;
    } catch {
      return false;
    }
  }
}

/** The run as it stands, for the ledger. Derived from the interview, never from narration. */
export function runOf(id: string, region: string, owedAtOpen: number, state: Interview): LedgerRun {
  return {
    id,
    at: new Date(Date.now() - Math.round(performance.now() - state.started)).toISOString(),
    region,
    owedAtOpen,
    owedAtClose: state.agenda.obligations.length,
    asked: [...state.asked],
    events: state.events,
  };
}

/** One JSON object per line, which is what the scorer and every log tool already read. */
export const toJsonl = (runs: readonly LedgerRun[]): string =>
  runs.map((r) => JSON.stringify(r)).join('\n') + (runs.length > 0 ? '\n' : '');

/**
 * What the ledger says about how the agent is doing, for the reader rather than for CI.
 *
 * `runs: 0` and `misses: 0` must not read the same as "it was asked plenty and understood
 * everything" — the first is silence and the second is success. The caller says which.
 */
export function summary(runs: readonly LedgerRun[]): {
  runs: number;
  turns: number;
  misses: number;
  missed: readonly string[];
  retired: number;
} {
  const events = runs.flatMap((r) => [...r.events]);
  const misses = events.filter((e) => e.kind === 'miss');
  return {
    runs: runs.length,
    /* One sentence can settle several inputs, and each is its own write event for the audit's
     * sake - so counting events over-states turns. See `isTurnStart`: within a batch only the
     * last write carries the recompute, and the ones before it continue the same utterance. */
    turns: events.filter((e) => e.kind !== 'open' && e.kind !== 'close' && isTurnStart(e)).length,
    misses: misses.length,
    /* The phrases to teach it next, most recent first and de-duplicated. */
    missed: [...new Set(misses.map((e) => e.said).filter((s): s is string => Boolean(s)))].reverse(),
    retired: runs.reduce((n, r) => n + (r.owedAtOpen - r.owedAtClose), 0),
  };
}
