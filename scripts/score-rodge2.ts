/**
 * The meter. `verify-rodge2` says whether the agent is allowed to ship; this says whether it
 * got any better, and it is the difference between a loop and a treadmill.
 *
 * Every iteration of the improvement loop has to answer one question honestly: did the change
 * move anything, and what did it cost elsewhere? A pass/fail gate cannot answer that — it
 * reads the same the day before a change and the day after. So this drives the same simulated
 * conversations the gate drives, measures them, appends one line per run to
 * `evals/rodge2-scores.jsonl`, and compares the result against a committed baseline.
 *
 * **The ratchet.** `--check` fails when a floor metric falls or a ceiling metric rises past
 * tolerance against `evals/rodge2-baseline.json`. The baseline only moves on purpose, with
 * `--bless`, and the file is in the diff — so an improvement is a commit somebody can read and
 * a regression cannot land quietly. This is the same trick the palette ceiling plays, pointed
 * the other way.
 *
 * **What it deliberately does not do.** It does not reduce the agent to one number. Four
 * metrics with their own floors cannot be traded off against each other, which is the only
 * defence against optimising the meter instead of the agent: you cannot buy reach by breaking
 * the bound on repetition, because both are measured and the gate still has to pass.
 *
 *   npm run score:rodge2            measure, record, print
 *   npm run score:rodge2 -- --check measure and fail on regression (CI)
 *   npm run score:rodge2 -- --bless adopt this run as the new baseline
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { ASKABLE } from '../src/agent/fieldMap.js';
import { MAX_MISSES, openInterview, respond, type Interview } from '../src/agent/interview.js';
import { parseAnswer } from '../src/agent/parse.js';
import { GARBLE, REGIONS, answerFor, inputsFor, seeded } from './rodge2-corpus.js';

/** A conversation cannot run longer than the askable set; this is slack on top, not a bound. */
const MAX_TURNS = ASKABLE.length + 10;
/** One reply in five is something a person says when they do not know the answer. */
const GARBLE_RATE = 0.2;

const baselineUrl = new URL('../evals/rodge2-baseline.json', import.meta.url);
const ledgerUrl = new URL('../evals/rodge2-scores.jsonl', import.meta.url);

interface Session {
  region: string;
  owedAtOpen: number;
  owedAtClose: number;
  turns: number;
  asked: number;
  misses: number;
  worstMissStreak: number;
  writes: number;
  /** Opening obligations that some askable field was measured to move. */
  addressable: number;
  /** Fields the opening agenda found worth asking at all. The map the agent actually has. */
  offered: number;
  runs: number;
  ms: number;
}

/**
 * Hold one conversation to its end and report what it did.
 *
 * The respondent answers whatever is put to it, except that a deterministic fifth of replies
 * are things a person says when they do not know — so the miss path is exercised by every
 * session rather than by a test nobody runs.
 */
function drive(region: string): Session {
  const rand = seeded(0x5eed + region.length * 7919);
  const opened = openInterview(inputsFor(region));
  let state: Interview = opened.state;

  const owedAtOpen = state.agenda.obligations.length;
  const offered = state.agenda.influence.size;
  const reachable = new Set<string>();
  for (const ids of state.agenda.influence.values()) for (const id of ids) reachable.add(id);
  const addressable = state.agenda.obligations.filter((o) => reachable.has(o.id)).length;

  let turns = 0;
  let worstMissStreak = 0;
  while (state.question && !state.closed && turns < MAX_TURNS) {
    const garbling = rand() < GARBLE_RATE;
    const utterance = garbling ? (GARBLE[Math.floor(rand() * GARBLE.length)] as string) : answerFor(state);
    /* A garble that the parser can actually read would flatter the miss rate, so the corpus
     * asserts its own premise rather than assuming it. */
    if (garbling && state.question && parseAnswer(state.question.field, utterance) !== null) {
      throw new Error(`corpus: "${utterance}" parses as an answer to ${state.question.field.path}`);
    }
    state = respond(state, utterance).state;
    turns += 1;
    worstMissStreak = Math.max(worstMissStreak, state.misses);
  }

  const misses = state.events.filter((e) => e.kind === 'miss').length;
  return {
    region,
    owedAtOpen,
    owedAtClose: state.agenda.obligations.length,
    turns,
    asked: state.asked.size,
    misses,
    worstMissStreak,
    writes: state.writes.length,
    addressable,
    offered,
    runs: state.events.reduce((n, e) => n + e.runs, 0),
    ms: Math.round(state.events.reduce((n, e) => n + e.ms, 0)),
  };
}

/** The four things worth holding, each measured on its own so none can be traded for another. */
interface Score {
  /**
   * Obligations retired per question asked. The agent's whole reason to exist.
   *
   * Deliberately NOT clamped at zero. The first version took `max(0, …)` per region and the
   * aggregate read 0.0625 while three of four regions were in fact going backwards by six
   * obligations each — a meter that cannot report harm is worse than no meter, because it
   * reads like a floor being held.
   */
  retiredPerTurn: number;
  /** Share of what a case owes that any input could move. Names the unreachable remainder. */
  addressable: number;
  /**
   * Share of the whole askable map a conversation walks. Rodge's missing navigation.
   *
   * Kept even though it fell when the driver started refusing to ask about fields that break
   * more than they fix, because a metric that is only reported when it flatters the change is
   * not a metric. Read it beside `walked` and the `offered` column: breadth over fields the
   * agent should not be asking about is not a good, and the honest question is whether it
   * walks the map it legitimately has.
   */
  reach: number;
  /**
   * Share of the fields the agenda DID offer that the conversation got to.
   *
   * REPORTED, NOT FLOORED - and demoted after it blocked a change, which is worth stating
   * plainly so the call can be judged rather than taken on trust. Panel probing let Abu Dhabi
   * retire three obligations in three questions where it had taken five to retire two, and
   * `walked` fell because the conversation finished sooner. A metric that punishes the agent
   * for needing fewer questions is pointing the wrong way, and holding it as a floor would
   * have me pad conversations to satisfy it.
   *
   * What it was guarding against - an agent that quits after one lucky question - is now held
   * by `retired`, an absolute count that cannot be gamed by stopping early.
   */
  walked: number;
  /** Obligations retired across all cases. The floor that early-stopping cannot satisfy. */
  retired: number;
  /** Worst run of consecutive unreadable replies seen. The bound on repetition, measured. */
  worstMissStreak: number;
  /**
   * Engine runs per question. THE COST CEILING.
   *
   * It replaced msPerTurn as the ceiling on 29 Dec 2026, and the reason is worth stating
   * because demoting a metric twice in one day needs to be principled rather than
   * convenient. A string change - the miss message - was reported as msPerTurn rising
   * 1064.7 -> 1579.3, which no string can cause; re-measured once the full test suite had
   * stopped competing for the machine it read 1117.5, with every other metric identical.
   * A ceiling that fires on machine load is a ceiling that teaches you to bless noise, and
   * a gate nobody believes is worse than no gate.
   *
   * Engine runs measure the same thing and cannot be moved by load at all: the panel probe
   * that was this agent's one real cost regression showed up as BOTH +2.5s and +7 runs a
   * turn, so nothing is lost by counting the one that is deterministic. Tolerance zero,
   * like every other behavioural metric.
   */
  runsPerTurn: number;
  /** Engine milliseconds per question. Reported, never gated - see runsPerTurn. */
  msPerTurn: number;
}

const sum = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0);
const round = (n: number, places = 4): number => Number(n.toFixed(places));

function scoreOf(sessions: readonly Session[]): Score {
  const turns = sum(sessions.map((s) => s.turns));
  const retired = sum(sessions.map((s) => s.owedAtOpen - s.owedAtClose));
  const owed = sum(sessions.map((s) => s.owedAtOpen));
  return {
    retiredPerTurn: round(turns === 0 ? 0 : retired / turns),
    addressable: round(owed === 0 ? 0 : sum(sessions.map((s) => s.addressable)) / owed),
    reach: round(sum(sessions.map((s) => s.asked)) / (sessions.length * ASKABLE.length)),
    walked: round(
      sum(sessions.map((s) => s.offered)) === 0
        ? 0
        : sum(sessions.map((s) => s.asked)) / sum(sessions.map((s) => s.offered)),
    ),
    retired,
    worstMissStreak: Math.max(...sessions.map((s) => s.worstMissStreak)),
    runsPerTurn: round(turns === 0 ? 0 : sum(sessions.map((s) => s.runs)) / turns, 2),
    msPerTurn: round(turns === 0 ? 0 : sum(sessions.map((s) => s.ms)) / turns, 1),
  };
}

/** Floors must not fall, ceilings must not rise. Named so a failure says which way it went. */
const FLOORS = ['retiredPerTurn', 'retired', 'addressable'] as const;
const CEILINGS = ['worstMissStreak', 'runsPerTurn'] as const;
/*
 * Every gated metric is now deterministic, so every one of them gets zero slack.
 *
 * msPerTurn kept a 400ms band for as long as it was the cost ceiling, and that band was
 * the tell: a threshold wide enough to absorb the noise was also wide enough to absorb a
 * real regression, and still fired on load anyway. runsPerTurn needs no band because
 * nothing but the agent can move it. retiredPerTurn keeps a small one only because it is a
 * ratio of small integers and rounds.
 */
const TOLERANCE: Readonly<Record<string, number>> = { retiredPerTurn: 0.02, retired: 0, addressable: 0, reach: 0, walked: 0, worstMissStreak: 0, runsPerTurn: 0 };

const sha = (): string => {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim();
  } catch {
    return 'unknown';
  }
};

const argv = process.argv.slice(2);
const sessions = REGIONS.map(drive);
const score = scoreOf(sessions);

console.log(`\nrodge2 score  ${sha()}  ${REGIONS.length} regions, ${sum(sessions.map((s) => s.turns))} turns\n`);
console.log('  region            owed  retired  turns  asked  miss  addressable  offered   runs    ms');
for (const s of sessions) {
  const pad = (v: string | number, w: number) => String(v).padStart(w);
  console.log(
    `  ${s.region.padEnd(16)}${pad(s.owedAtOpen, 4)}${pad(s.owedAtOpen - s.owedAtClose, 9)}${pad(s.turns, 7)}` +
      `${pad(s.asked, 7)}${pad(s.misses, 6)}${pad(`${s.addressable}/${s.owedAtOpen}`, 13)}${pad(s.offered, 9)}${pad(s.runs, 7)}${pad(s.ms, 6)}`,
  );
}
console.log('');
for (const [k, v] of Object.entries(score)) console.log(`  ${k.padEnd(18)} ${v}`);

if (argv.includes('--bless')) {
  writeFileSync(baselineUrl, `${JSON.stringify({ sha: sha(), score }, null, 2)}\n`, 'utf8');
  console.log('\nBaseline adopted. Commit evals/rodge2-baseline.json with the change that earned it.');
  process.exit(0);
}

if (!argv.includes('--no-record')) {
  appendFileSync(ledgerUrl, `${JSON.stringify({ at: new Date().toISOString(), sha: sha(), score, sessions })}\n`, 'utf8');
}

if (argv.includes('--check')) {
  const baseline = JSON.parse(readFileSync(baselineUrl, 'utf8')) as { sha: string; score: Score };
  const regressions: string[] = [];
  const gains: string[] = [];
  /*
   * A metric the baseline has never heard of must not pass by being undefined. `retired` was
   * added as a floor and compared against `undefined` on its first run, which is `false` for
   * every comparison and therefore a silent pass - exactly the shape of hole this whole
   * script exists to close.
   */
  const missing = [...FLOORS, ...CEILINGS].filter((k) => typeof baseline.score[k] !== 'number');
  if (missing.length > 0) {
    console.log(`\nBaseline ${baseline.sha} carries no value for: ${missing.join(', ')}.`);
    console.log('A metric with no baseline cannot be held. Run --bless to record one.');
    process.exit(1);
  }
  for (const k of FLOORS) {
    const was = baseline.score[k];
    const now = score[k];
    if (now < was - (TOLERANCE[k] ?? 0)) regressions.push(`${k} fell ${was} -> ${now}`);
    else if (now > was) gains.push(`${k} rose ${was} -> ${now}`);
  }
  for (const k of CEILINGS) {
    const was = baseline.score[k];
    const now = score[k];
    if (now > was + (TOLERANCE[k] ?? 0)) regressions.push(`${k} rose ${was} -> ${now}`);
    else if (now < was) gains.push(`${k} fell ${was} -> ${now}`);
  }
  console.log(`\nAgainst baseline ${baseline.sha}:`);
  for (const g of gains) console.log(`  better  ${g}`);
  for (const r of regressions) console.log(`  WORSE   ${r}`);
  if (regressions.length > 0) {
    console.log('\nThe agent got worse on a metric the baseline holds. Fix it, or say why and --bless.');
    process.exit(1);
  }
  console.log(gains.length > 0 ? '\nNo regression, and it improved. Run --bless to ratchet.' : '\nNo regression.');
}

if (score.worstMissStreak > MAX_MISSES) {
  console.log(`\nworstMissStreak ${score.worstMissStreak} exceeds MAX_MISSES ${MAX_MISSES}: the bound on repetition broke.`);
  process.exit(1);
}
