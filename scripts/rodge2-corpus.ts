/**
 * The simulated respondent: one place that knows how to drive a conversation.
 *
 * Both the gate (`verify-rodge2`) and the meter (`score-rodge2`) need to hold a conversation
 * without a person in it, and they must hold the SAME one or the gate proves nothing about
 * what the meter measured. So the respondent lives here, deterministic and shared, rather
 * than copied into each script where the two could drift apart unnoticed.
 */
import { defaultInputs } from '../src/engine/defaults.js';
import type { Interview } from '../src/agent/interview.js';
import type { ModelInputs, RegionKey } from '../src/engine/types.js';

/**
 * The cases worth measuring: three real markets with different binding constraints, plus the
 * empty one. `empty` is not a curiosity — it is what a new project gives, so it is the case
 * every reader meets first, and it is the case whose opening was broken.
 */
export const REGIONS = ['dubai', 'kuwait-city', 'abu-dhabi', 'empty'] as const;

/** An empty case is what a new project gives, and it is the one every reader starts from. */
export function inputsFor(region: string): ModelInputs {
  if (region !== 'empty') return defaultInputs(region as RegionKey);
  const empty = defaultInputs('dubai');
  return {
    ...empty,
    technical: { ...empty.technical, itLoadMw: 0, dlcLoadKw: 0, airLoadKw: 0, horizonYears: 0, constructionMonths: 0, itUtilisationPct: 0 },
  };
}

export const read = (inputs: ModelInputs, path: string): unknown => {
  const [section, key] = path.split('.');
  return (inputs as unknown as Record<string, Record<string, unknown>>)[section][key];
};

/** A plausible answer to whatever is on the table, so a conversation can be driven. */
export function answerFor(state: Interview): string {
  const q = state.question;
  if (!q) return 'stop';
  if (q.field.kind === 'boolean') return 'yes';
  if (q.field.kind === 'option') return Object.values(q.field.options ?? {})[0]?.[0] ?? 'skip';
  if (q.field.kind === 'text') return 'a case';
  const current = read(state.inputs, q.field.path);
  const n = typeof current === 'number' && current !== 0 ? current * 1.1 : 1;
  return q.field.unit === 'percent' ? `${n.toFixed(2)} per cent` : `${n.toFixed(4)}`;
}

/**
 * Replies no parser should read as a figure.
 *
 * Not nonsense for its own sake: these are the things a person actually says when they do not
 * know the answer. The bound on repetition is only worth measuring against replies that
 * genuinely fail to parse, so a reply that sneaks through as a number would quietly flatter
 * the miss rate. Each one is asserted unreadable by the scorer.
 */
export const GARBLE: readonly string[] = [
  'as high as the bank will go',
  'whatever the lender signs off on',
  'ask the EPC',
  'I would have to check the drawings',
  'same as the last one',
  'hmm',
];

/**
 * A seeded generator, so a score is a property of the code and not of the day it ran.
 * mulberry32: small, has no dependency, and its sequence is stable across Node versions.
 */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
