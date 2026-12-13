import type { ModelInputs } from '../engine/types.js';
import { fieldLabel } from '../grid/labels.js';
import { SPINE_PATHS } from './spine.js';
import { ALLOWED_TOKENS } from '../agent/valueRef.js';

/**
 * Whether a figure the chat just said is one it was entitled to speak.
 *
 * WHAT THIS REPLACES, AND WHY THE OLD RULE HAD TO GO. The intake forbade digits in prose
 * outright: "YOU MAY NOT WRITE A NUMBER IN A TEXT FRAGMENT — not a figure, not a year, not
 * a count", and any digit threw the whole turn away. To state a figure at all the model
 * had to emit a reference to a field by dotted path, and the rendering layer substituted
 * the value.
 *
 * That rule is right where it came from. It was written for the analyst path, where the
 * agent reports conclusions about a finished model and an invented figure is a lie about
 * somebody's deal. It is wrong here. Taking a brief is a conversation almost entirely
 * about numbers, in which the person supplies them and the useful reply is to say them
 * back — "forty megawatts, mostly liquid, got it". Under the old rule that sentence is
 * impossible; the model slips, the turn is discarded, and the person is shown "That turn
 * could not be written down". The safeguard was producing the stall.
 *
 * SO THE GUARANTEE IS KEPT AND THE BAN IS DROPPED. The guarantee was never "no numbers",
 * it was "no number the model made up". That is checkable directly: every figure in the
 * prose must be one the case now holds, or one the person just said. A read-back is both,
 * so it passes. An invented total, a derived annual revenue, a rounded-up load — none of
 * them are in the case and none of them were said, so they fail, and the turn is asked
 * for again before anybody sees it.
 *
 * HOW WELL IT HOLDS, MEASURED. Against this product's Dubai reference case, sweeping
 * every figure in a plausible range and asking whether an invented sentence carrying it
 * would pass:
 *
 *                              blind scales   by kind   by kind, in play
 *   integer megawatt figures          5.5%       0.8%               0.3%
 *   bare figures                         —       2.8%               1.0%
 *   one-decimal $m figures            3.1%       2.8%               1.0%
 *   whole percentages                    —      21.2%               5.1%
 *
 * The percentages column is why the third pass exists. Kinds alone left a fifth of all
 * whole percentages speakable, because the case holds thirty-six share-valued fields
 * between one and ninety-nine and every one of them founded any percentage of the right
 * magnitude. Narrowing to the figures actually in play — see `inPlay` — cut it to a
 * twentieth without costing a single legitimate read-back, including the two the
 * narrowing put at risk: a field the person asked about by name, and one the chat names
 * himself while quoting it.
 *
 * It is still a push onto the checked path, not a seal. A stated figure is guaranteed to
 * be one the case holds or one just said, not necessarily the one the chat means by it.
 * Writes are validated separately and rest on none of this.
 *
 * WHAT IS DELIBERATELY NOT CHECKED. Number words standing alone. "One of the halls", "a
 * hundred per cent of nothing", "the first phase" are ordinary English, and a rule that
 * refused them would spend a round trip per turn rediscovering that. A number word is
 * checked only where it is unmistakably a quantity — immediately before a unit. This is a
 * push onto the checked path rather than a seal, which is the same honesty `valueRef.ts`
 * states about its own relation lint.
 */

/**
 * What a figure may be scaled by, decided from the unit written beside it.
 *
 * The first version of this applied a blind list of scales — a thousand either way, a
 * million either way, and a hundred either way for a share held as a fraction. Measured
 * against this product's own Dubai reference case it waved through 5.5% of arbitrary
 * integers and 3.1% of arbitrary one-decimal figures, because a hundred either way turns
 * every ratio in the model into a plausible two-digit number: 0.45 becomes 45, 1.5
 * becomes 150, 0.5 becomes fifty. Four invented figures written to test the refusal were
 * accepted by it.
 *
 * Two corrections. The hundreds are gone outright: this engine stores a share as a
 * percentage — `gearingPct` holds 65, not 0.65 — so the conversion was speculative
 * generality that only ever cost precision. And the thousands now depend on the unit
 * actually written, so "40 MW" may be read against a load held in kW and "$40" may not.
 */
function factorsFor(unit: string | undefined): readonly number[] {
  const u = (unit ?? '').toLowerCase();
  if (u === 'mw' || u.startsWith('megawatt')) return [1, 1 / 1_000];
  if (u === 'kw' || u.startsWith('kilowatt')) return [1, 1_000];
  if (u === 'gw' || u.startsWith('gigawatt')) return [1, 1 / 1_000, 1 / 1_000_000];
  return [1];
}

/** Magnitude words that multiply the figure immediately before them. */
const MAGNITUDE: Readonly<Record<string, number>> = Object.freeze({
  k: 1_000,
  thousand: 1_000,
  m: 1_000_000,
  mm: 1_000_000,
  million: 1_000_000,
  bn: 1_000_000_000,
  billion: 1_000_000_000,
});

/** Number words, but only ever read as a quantity when a unit follows them. */
const WORD_VALUE: Readonly<Record<string, number>> = Object.freeze({
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8,
  nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15,
  sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30,
  forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100,
});

/** Units that make the word before them a quantity rather than an article. */
const UNIT_WORD =
  '(?:mw|megawatts?|kw|kilowatts?|gw|gigawatts?|%|per\\s?cent|percent|years?|months?|' +
  'million|billion|thousand|dollars?|usd|racks?|phases?|tiers?|times|×|x)';

/**
 * Tolerance for a figure written to a given precision.
 *
 * Half a unit of its last significant digit, so "40" accepts anything that rounds to
 * forty and "12.5" does not accept thirteen. Without this a case holding 141.12 could
 * never be read back as "141", which is how a person would say it.
 */
export function toleranceFor(written: string): number {
  const dot = written.indexOf('.');
  if (dot < 0) return 0.5;
  const decimals = written.length - dot - 1;
  return 0.5 * 10 ** -decimals;
}

/**
 * What sort of quantity something is, so a figure is only founded by a figure of its own
 * kind.
 *
 * Without this the check is only as good as a coincidence. A populated reference case
 * holds about sixty distinct numbers, so an invented "fifty megawatts" is founded by any
 * field that happens to hold fifty — an occupancy, a share of soft cost, a tenor. Four
 * refusals this file is supposed to make were waved through on exactly that. A spoken
 * unit is a strong clue and it is free: a load may only be founded by a load.
 *
 * `unknown` on either side matches anything, which is deliberate. "That solves at $141"
 * carries no unit and must still be readable back, and a field the grid has not given a
 * unit to must not become unspeakable.
 */
export type Quantity =
  | 'power'
  | 'share'
  | 'duration'
  | 'money'
  | 'count'
  | 'ratio'
  | 'temperature'
  | 'unknown';

/**
 * The kind a unit denotes.
 *
 * Read in this order for a reason found by measuring it. Power was tested first and
 * "USD per MW per year" contains MW, so every rate per megawatt was classified as a load
 * and founded an invented one; money has to be decided before power, because a compound
 * unit is named by its numerator. Temperature needed a kind of its own for the same
 * reason in reverse: falling through to `unknown` made a return water temperature of
 * forty-five found "forty-five megawatts", which is how two of these refusals were lost.
 */
export function quantityOf(unit: string | undefined | null): Quantity {
  const u = (unit ?? '').trim().toLowerCase();
  if (!u) return 'unknown';
  if (u.includes('%') || u.includes('per cent') || u.includes('percent')) return 'share';
  if (u.includes('usd') || u.includes('$') || u.includes('dollar')) return 'money';
  if (u.includes('°c') || u.includes('celsius')) return 'temperature';
  if (/\b(mw|kw|gw|megawatts?|kilowatts?|gigawatts?)\b/.test(u)) return 'power';
  if (/\b(years?|months?)\b/.test(u)) return 'duration';
  if (/\b(racks?|phases?|count|tiers?)\b/.test(u)) return 'count';
  if (u.includes('×') || u.includes('ratio') || u === 'x') return 'ratio';
  return 'unknown';
}

/**
 * The kind a field's NAME denotes, for the fields the grid gives no unit.
 *
 * Thirteen numeric inputs carry no unit in the grid, and an unkinded candidate founds a
 * figure of any kind — a procurement tolerance of fifty founded "fifty megawatts". The
 * engine names its fields by their unit as a matter of course, so the suffix settles it
 * without anybody maintaining a second table.
 */
export function quantityOfKey(key: string): Quantity {
  if (/Pct$/.test(key)) return 'share';
  if (/(Kw|Mw|Gw)$/.test(key)) return 'power';
  if (/Usd$/.test(key) || /Usd[A-Z]/.test(key)) return 'money';
  if (/(Years|Months)$/.test(key)) return 'duration';
  if (/C$/.test(key) && /Temp/.test(key)) return 'temperature';
  if (/(Count|Racks|Phases)$/.test(key)) return 'count';
  if (/(Multiple|Covenant|Factor)$/.test(key)) return 'ratio';
  return 'unknown';
}

function compatible(a: Quantity, b: Quantity): boolean {
  return a === 'unknown' || b === 'unknown' || a === b;
}

/** A figure the case holds, with what kind of quantity it is and what it is called. */
export interface Candidate {
  value: number;
  quantity: Quantity;
  /** `section.key`, or null for a figure that came out of what was just said. */
  path?: string | null;
  /** Words that name it: the grid's label and its unit, lowercased. */
  words?: readonly string[];
}

/** The words a field goes by, for deciding whether a sentence is talking about it. */
function wordsFor(path: string, label: { label: string; unit: string } | null): string[] {
  return `${label?.label ?? path} ${label?.unit ?? ''}`
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter((w) => w.length > 2 && !STOP_WORDS.has(w));
}

/** Words too common to mean a sentence is about a particular field. */
const STOP_WORDS: ReadonlySet<string> = new Set([
  'the', 'and', 'per', 'usd', 'for', 'of', 'from', 'with', 'year', 'years', 'month',
  'months', 'total', 'cost', 'rate', 'pct', 'one', 'two',
]);

/**
 * Every finite number the case holds, with its kind taken from the grid's own label.
 *
 * Labelled scalars rather than every number at any depth: a figure with no name in the
 * product is one nobody can be read back to, and including it only widens the coincidence
 * the kinds above exist to narrow.
 */
export function figuresIn(inputs: ModelInputs): Candidate[] {
  const out: Candidate[] = [];
  const sections = inputs as unknown as Record<string, Record<string, unknown>>;
  for (const [section, values] of Object.entries(sections)) {
    if (!values || typeof values !== 'object' || Array.isArray(values)) continue;
    for (const [key, held] of Object.entries(values)) {
      if (typeof held !== 'number' || !Number.isFinite(held)) continue;
      const path = `${section}.${key}`;
      const label = fieldLabel(path);
      const byUnit = quantityOf(label?.unit);
      out.push({
        value: held,
        quantity: byUnit === 'unknown' ? quantityOfKey(key) : byUnit,
        path,
        words: wordsFor(path, label),
      });
    }
  }
  return out;
}

/**
 * A number word, including the hyphenated compounds people actually write.
 *
 * "Sixty-five per cent" parsed as "five" before this existed, because a word character
 * class stops at the hyphen — so a correct read-back of a sixty-five per cent gearing was
 * refused as an invented five.
 */
export function wordValue(word: string): number | undefined {
  const parts = word.toLowerCase().split('-').filter(Boolean);
  if (parts.length === 0) return undefined;
  let total = 0;
  for (const part of parts) {
    const value = WORD_VALUE[part];
    if (value === undefined) return undefined;
    total += value;
  }
  return total;
}

/** Every number written in a stretch of text, as a plain value. */
export function figuresSpokenIn(text: string): number[] {
  const out: number[] = [];
  for (const m of text.matchAll(/(\d[\d,]*(?:\.\d+)?)\s*([a-z]+)?/gi)) {
    const value = Number(m[1]!.replace(/,/g, ''));
    if (!Number.isFinite(value)) continue;
    const magnitude = MAGNITUDE[(m[2] ?? '').toLowerCase()];
    out.push(magnitude ? value * magnitude : value);
    if (magnitude) out.push(value);
  }
  for (const m of text.matchAll(new RegExp(`\\b([a-z-]+)\\s+${UNIT_WORD}\\b`, 'gi'))) {
    const word = wordValue(m[1]!);
    if (word !== undefined) out.push(word);
  }
  return out;
}

/** One figure in the prose that nothing in the case or the conversation supports. */
export interface Unfounded {
  /** The figure as it was written. */
  written: string;
  /** The value it was read as. */
  value: number;
}

export interface SpokenCheck {
  ok: boolean;
  unfounded: Unfounded[];
}

/**
 * Whether a spoken value matches a candidate under the conversions its unit allows.
 *
 * The tolerance is in the units the figure was written in, not the units the case stores
 * it in: a hall held as 40000 kW is read back as "40 MW", and the comparison that has to
 * hold is between forty and forty, to half of the last digit written.
 */
function matches(
  spoken: number,
  written: string,
  candidate: Candidate,
  factors: readonly number[],
  quantity: Quantity,
  /**
   * What a magnitude word multiplied the written figure by. "601.8 million" is written to
   * a tenth of a million, so its tolerance is half of that, not half of a tenth.
   */
  scale = 1,
): boolean {
  if (!compatible(quantity, candidate.quantity)) return false;
  const tol = toleranceFor(written) * scale;
  return factors.some((f) => Math.abs(spoken - candidate.value * f) <= tol);
}

/** Strips what carries a digit without claiming a quantity. */
function withoutIdentifiers(text: string): string {
  let rest = text;
  for (const token of ALLOWED_TOKENS) rest = rest.split(token).join(' ');
  // Ordinals and the clock. "the 1st phase", "N+1", "2N" are names, not measurements.
  return rest.replace(/\b\d+(?:st|nd|rd|th)\b/gi, ' ');
}

/**
 * Whether everything numeric in `say` is founded.
 *
 * `heard` is what the person said on this turn: a figure they have just given is
 * speakable before it has been written down, which is exactly the read-back that makes a
 * misheard number catchable. Anything else must already be in the case.
 */
/**
 * Which of the case's figures the chat is entitled to state on this turn.
 *
 * Measured, because the kinds alone were not enough: a populated case holds thirty-six
 * share-valued fields between one and ninety-nine, so twenty-one per cent of all whole
 * percentages were founded by some unrelated field — an occupancy founding a gearing, a
 * soft-cost share founding a tax rate. Everything in the case was speakable, including
 * the fields the conversation had never been near.
 *
 * A figure is in play when it is one of the handful the conversation is for, one the
 * person has stated, or one this turn recorded. To that is added anything the sentence
 * or the question actually names — so "what tax rate are you assuming?" can be answered
 * with the tax rate even though nothing in the brief ever mentioned it. That widener is
 * why this narrows the pool without taking away a legitimate read-back: a field the
 * conversation is talking about by name is in play by definition.
 */
export function inPlay(
  candidates: readonly Candidate[],
  told: readonly string[],
  context: string,
): Candidate[] {
  const spine = new Set(SPINE_PATHS);
  const stated = new Set(told);
  const text = context.toLowerCase();
  return candidates.filter((c) => {
    if (!c.path) return true;
    if (spine.has(c.path) || stated.has(c.path)) return true;
    return (c.words ?? []).some((w) => text.includes(w));
  });
}

export function checkSpoken(
  say: string,
  inputs: ModelInputs,
  heard: string,
  /** What the person has stated. Those figures are always speakable. */
  told: readonly string[] = [],
  /**
   * Figures the engine produced this turn that are not inputs: a result read from the
   * model, a workbook cell, a check's value. Each carries its own kind, so a result read
   * as a share cannot found the same digits spoken as money. Always in play, because the
   * only way one gets here is that a tool returned it.
   */
  extra: readonly Candidate[] = [],
): SpokenCheck {
  // What they just said carries no unit this can trust, so it founds a figure of any
  // kind. That is the read-back, and it is the one place the kinds are deliberately not
  // enforced: a person saying "fourteen" must be answerable with "fourteen".
  const candidates: Candidate[] = [
    ...inPlay(figuresIn(inputs), told, `${say} ${heard}`),
    ...figuresSpokenIn(heard).map((value) => ({ value, quantity: 'unknown' as const, path: null })),
    ...extra,
  ];
  const unfounded: Unfounded[] = [];
  const prose = withoutIdentifiers(say);

  for (const m of prose.matchAll(/(\d[\d,]*(?:\.\d+)?)\s*([a-z%]+)?/gi)) {
    const written = m[1]!;
    const base = Number(written.replace(/,/g, ''));
    if (!Number.isFinite(base)) continue;
    const trailing = (m[2] ?? '').toLowerCase();
    const magnitude = MAGNITUDE[trailing];
    const readings = magnitude ? [base * magnitude, base] : [base];
    const factors = factorsFor(trailing);
    const quantity = magnitude ? 'unknown' : quantityOf(trailing);
    const founded = readings.some((value, i) =>
      candidates.some((c) => matches(value, written, c, factors, quantity, magnitude && i === 0 ? magnitude : 1)),
    );
    if (!founded) unfounded.push({ written, value: readings[0]! });
  }

  for (const m of prose.matchAll(new RegExp(`\\b([a-z-]+)\\s+(${UNIT_WORD})\\b`, 'gi'))) {
    const value = wordValue(m[1]!);
    if (value === undefined) continue;
    const unit = m[2]!.toLowerCase();
    const factors = factorsFor(unit);
    const quantity = MAGNITUDE[unit] ? 'unknown' : quantityOf(unit);
    const founded = candidates.some((c) =>
      matches(value, String(value), c, factors, quantity),
    );
    if (!founded) unfounded.push({ written: m[1]!, value });
  }

  return { ok: unfounded.length === 0, unfounded };
}

/**
 * What the model is told when it spoke a figure it could not support.
 *
 * Addressed to the model, not to a person: this never reaches a screen. The turn is
 * asked for again, and a correction the model cannot act on produces the same turn twice.
 */
export function unfoundedNote(check: SpokenCheck): string {
  const list = check.unfounded.map((u) => u.written).join(', ');
  return (
    `You wrote ${list}, which is not in the case and is not what they just said. ` +
    'Say only figures you were given or that the case holds. Do not work one out, ' +
    'do not round one up, and do not total anything. Say it again without it.'
  );
}
