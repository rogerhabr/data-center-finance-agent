/**
 * The gate between what the model wrote and what the speaker is allowed to say.
 *
 * A composed line is only spoken if every figure in it was already on the screen. This
 * repository's first rule is that no number is invented, and a language model asked to
 * "say this naturally" will, some fraction of the time, round a figure its own way, add a
 * count, or turn "a few" into "three". The guard refuses any such line and the caller falls
 * back to the screen's own wording, so the worst a bad composition can do is sound like the
 * old voice for one turn. It is pure, so it is mutation-tested like the engine.
 */

/** Scales at which a spoken figure may round a written one: units, thousands, millions, billions, cents, percent-as-fraction. */
const SCALES: readonly number[] = [1, 1e3, 1e6, 1e9, 0.01, 100];
const SIGNIFICANT = 3;

const SMALL_WORDS: Readonly<Record<string, number>> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
  eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60,
  seventy: 70, eighty: 80, ninety: 90, hundred: 100, thousand: 1e3, million: 1e6, billion: 1e9,
  half: 0.5, quarter: 0.25, dozen: 12, both: 2, twice: 2, double: 2, triple: 3,
};
const SMALL_WORD = new RegExp(`\\b(${Object.keys(SMALL_WORDS).join('|')})\\b`, 'gi');

/** Abbreviations the screen may print and the voice may never say. */
const UNSAID = /\b(DSCR|ICR|LLCR|IRR|NPV|MOIC|EBITDA|COD|COP|FWS|TCS|DLC|DSRA|LCOE|BOQ|CRAH|WACC|PUE|WUE|kW|MW|GW|kWh|MWh|kVA|MVA|kPa|capex|opex)\b/;
const SYMBOLS = /[$%/€£#*_<>{}[\]|\\^~=+]/;
const MAX_CHARS = 320;

export interface GuardVerdict {
  ok: boolean;
  /** The first reason the line was refused; null when ok. */
  reason: string | null;
}

/** Every numeral in the text, as numbers, with thousands separators removed. */
export function numeralsIn(text: string): number[] {
  const out: number[] = [];
  for (const m of text.matchAll(/\d[\d,]*(?:\.\d+)?/g)) {
    const n = Number(m[0].replace(/,/g, ''));
    if (Number.isFinite(n)) out.push(n);
  }
  return out;
}

/** Whether `heard` is `present` itself or `present` at some scale, rounded to three significant figures. */
export function rounds(heard: number, present: number): boolean {
  if (heard === present) return true;
  for (const scale of SCALES) {
    const scaled = present / scale;
    if (Number(scaled.toPrecision(SIGNIFICANT)) === heard) return true;
    if (Number(scaled.toPrecision(SIGNIFICANT - 1)) === heard) return true;
  }
  return false;
}

/**
 * Judge a composed line against the text it was composed from.
 *
 * `source` is everything the screen is about to print for this turn: the line, its detail,
 * and the person's own words where the line answers them. A numeral in `spoken` passes if it
 * rounds a numeral in `source`; a number word passes if its value does, or if the word
 * itself is in the source. A question in the source must still be a question, and the last
 * thing said.
 */
export function judge(spoken: string, source: string): GuardVerdict {
  const line = spoken.trim();
  if (line.length === 0) return { ok: false, reason: 'empty' };
  if (line.length > MAX_CHARS) return { ok: false, reason: `too long: ${line.length} characters` };
  if (/!/.test(line)) return { ok: false, reason: 'exclamation' };
  if (UNSAID.test(line)) return { ok: false, reason: `abbreviation: ${UNSAID.exec(line)?.[0]}` };
  if (SYMBOLS.test(line)) return { ok: false, reason: `symbol: ${SYMBOLS.exec(line)?.[0]}` };

  const present = numeralsIn(source);
  const sourceLower = source.toLowerCase();
  for (const heard of numeralsIn(line)) {
    if (!present.some((p) => rounds(heard, p))) return { ok: false, reason: `figure not on screen: ${heard}` };
  }
  for (const m of line.matchAll(SMALL_WORD)) {
    const word = m[1].toLowerCase();
    if (sourceLower.includes(word)) continue;
    const value = SMALL_WORDS[word];
    if (present.some((p) => rounds(value, p))) continue;
    /* "million" is a scale, not a count: allowed whenever a figure of that size is on screen. */
    if (value >= 100 && present.some((p) => p >= value)) continue;
    return { ok: false, reason: `number word not on screen: ${word}` };
  }

  const asks = source.includes('?');
  const marks = (line.match(/\?/g) ?? []).length;
  if (asks && !line.endsWith('?')) return { ok: false, reason: 'question not last' };
  if (asks && marks !== 1) return { ok: false, reason: `${marks} questions` };
  if (!asks && marks > 0) return { ok: false, reason: 'question invented' };
  return { ok: true, reason: null };
}
