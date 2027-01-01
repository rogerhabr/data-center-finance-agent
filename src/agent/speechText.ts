import { metricText, type Line } from './narrate.js';
import { spokenName } from './said.js';

/*
 * What a line sounds like.
 *
 * The panel's lines are written to be read: "Minimum DSCR falls from 1.45× to 1.12×" is exactly
 * right on a screen and close to unintelligible out of a speaker, which renders it as "minimum
 * dee-ess-see-arr falls from one point four five multiplication sign to one point one two". A
 * voice surface is not the text surface with a speaker bolted on; the same record has to be said
 * a second way.
 *
 * **The guarantee carries over.** `narrate` composes every figure in a line from the run's own
 * record and nothing else, and the test under it asserts that. This module is a transformation
 * of those lines, so the same thing has to be true here or the guarantee stops at the eye: a
 * spoken figure must be a figure that was in the line. The test asserts it numerically — every
 * number heard equals a number that was there — which is stronger than matching digits and is
 * what actually matters, since this module's whole job is to respell numbers.
 *
 * **What it may do is leave things out.** A gate with nine metrics is a table on screen and a
 * minute of talking aloud, so a long list is cut short — and says so, because an abridgement
 * that sounds complete is the one way this could mislead somebody who is only listening.
 */

/** Said aloud rather than read out: the ones a synthesiser reliably mangles. */
const SPELLED: Record<string, string> = {
  DSCR: 'D S C R',
  IRR: 'I R R',
  NPV: 'N P V',
  MOIC: 'M O I C',
  PUE: 'P U E',
  LCOE: 'L C O E',
  DSRA: 'D S R A',
  TCS: 'T C S',
  WACC: 'wack',
  EBITDA: 'ebit-dah',
  CDU: 'C D U',
  SFN: 'S F N',
  FWS: 'F W S',
  UPS: 'U P S',
  BMS: 'B M S',
  RFP: 'R F P',
  AI: 'A I',
};

/** Unit tokens, longest first — `MWh` has to be spent before `MW` can match its first two letters. */
const UNITS: readonly (readonly [RegExp, string])[] = [
  [/\bMWh\b/g, 'megawatt hours'],
  [/\bkWh\b/g, 'kilowatt hours'],
  [/\bGWh\b/g, 'gigawatt hours'],
  [/\bMW\b/g, 'megawatts'],
  [/\bkW\b/g, 'kilowatts'],
  [/\bGW\b/g, 'gigawatts'],
  [/\bkPa\b/g, 'kilopascals'],
  [/\bkg\b/g, 'kilograms'],
  [/\bbps\b/g, 'basis points'],
  [/°C/g, ' degrees Celsius'],
  [/\bm²/g, ' square metres'],
];

/*
 * A figure the way a person says it.
 *
 * Measured on 2026-12-31 by reading every unit's acknowledgement back through this module:
 * "4375800 dollars per megawatt it is", "Right, 1 kilowatts", "1 years it is", "0.0935 dollars
 * per kilowatt hour". Each is a figure the screen prints correctly and the ear has to decode.
 * A person says "four point three eight million dollars a megawatt", "one kilowatt", "one
 * year", "nine point three five cents a kilowatt hour". The written line keeps the exact
 * figure; what is rounded here is heard beside a screen that shows it in full, and it is
 * rounded to three significant figures, the precision anyone reads a spoken number at. The
 * test asserts that every spoken figure rounds the written one.
 */
const SIGNIFICANT = 3;

/** 4375800 → "4.38 million"; 1250000000 → "1.25 billion". Below a million a voice already says it well. */
function millions(text: string): string {
  return text.replace(/\b(\d{7,})\b(?!\.\d)/g, (whole) => {
    const n = Number(whole);
    const [scale, word] = n >= 1e9 ? [1e9, 'billion'] : [1e6, 'million'];
    return `${Number((n / scale).toPrecision(SIGNIFICANT))} ${word}`;
  });
}

/** "0.0935 dollars" → "9.35 cents": nobody prices power in fractions of a dollar out loud. */
function cents(text: string): string {
  return text.replace(/\b0\.(\d+) dollars\b/g, (_m, frac: string) => {
    const figure = Number((Number(`0.${frac}`) * 100).toPrecision(SIGNIFICANT));
    return `${figure} ${figure === 1 ? 'cent' : 'cents'}`;
  });
}

/** "per megawatt" → "a megawatt"; "per kilowatt-month" → "a kilowatt a month": the rate as it is said. */
const PER_SAID: readonly (readonly [RegExp, string])[] = [
  [/\bper kilowatt-month\b/g, 'a kilowatt a month'],
  [/\bper (megawatt|kilowatt|gigawatt)-year\b/g, 'a $1 a year'],
  [/\bper (megawatt|kilowatt|gigawatt) hour\b/g, 'a $1 hour'],
  [/\bper (megawatt|kilowatt|gigawatt|rack|year|month|day|hour|tonne|ton|unit|square metre|kilogram)\b/g, 'a $1'],
];

/** "1 megawatts" → "1 megawatt": the count came as a figure, so the noun agrees with it. */
const PLURALS = /\b(1|one) (megawatt|kilowatt|gigawatt|kilopascal|kilogram|month|year|dollar|cent|degree|hour|day|tonne|rack|phase|point|time|thing)s\b/g;

/** A slash is "per" only in front of something it could be per. Otherwise it is left alone. */
const PER = /\/(?=(MWh|kWh|GWh|MW|kW|GW|rack|racks|year|yr|month|day|hour|hr|kg|unit|m²)\b)/g;

/** Small counts as words, so an abridgement never introduces a numeral that was not in the line. */
const COUNT_WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'] as const;
const countWord = (n: number): string => COUNT_WORDS[n] ?? 'several';

/**
 * A written figure as a number is said.
 *
 * Trailing zeroes go because "one point eight zero" is a figure read by a machine, and the
 * thousands separators go because a synthesiser that honours them says "one comma two three
 * four". Neither changes the value, which is the thing the test holds this module to.
 */
function numbers(text: string): string {
  return text
    .replace(/(\d),(?=\d{3}\b)/g, '$1')
    .replace(/(\d),(?=\d{3}\b)/g, '$1')
    .replace(/(\.\d*[1-9])0+(?!\d)/g, '$1')
    .replace(/(\d)\.0+(?!\d)/g, '$1')
    /*
     * The fractional part must be digits, not "any run of dots and digits". Written the loose
     * way this swallowed the full stop ending the sentence and said "nine million four hundred
     * thousand point, dollars" — a figure the record never carried, produced by punctuation.
     */
    .replace(
      /\$(-?)(\d+(?:\.\d+)?)/g,
      (_m, sign: string, value: string) => `${sign === '-' ? 'minus ' : ''}${value} dollars`,
    );
}

/** The whole transform, in the one order that works. */
export function speakable(text: string): string {
  let out = numbers(text);
  out = out.replace(PER, ' per ');
  for (const [pattern, said] of UNITS) out = out.replace(pattern, said);
  out = out
    .replace(/×/g, ' times')
    .replace(/[→➔]/g, ' to ')
    .replace(/(\d)\s*%/g, '$1 percent')
    .replace(/%/g, ' percent')
    /* A dash is a pause. The comma gives the voice one; the spaces round the dash would
     * otherwise be heard as a stumble before it: "Right , here's" was measured. */
    .replace(/\s*[–—]\s*/g, ', ')
    .replace(/\bvs\.?\b/gi, 'versus')
    /*
     * A rate's denominator is singular: "dollars per megawatt hour", never "per megawatt
     * hours". The unit table cannot know this on its own — the same token is plural standing
     * alone ("85 megawatt hours") and singular behind a "per" — so it is fixed once, here,
     * after the units have been spelt out.
     */
    .replace(/\bper ([a-z]+(?: [a-z]+)?)s\b/g, 'per $1');
  for (const [written, said] of Object.entries(SPELLED)) {
    out = out.replace(new RegExp(`\\b${written}\\b`, 'g'), said);
  }
  out = cents(millions(out));
  for (const [pattern, said] of PER_SAID) out = out.replace(pattern, said);
  out = out.replace(PLURALS, '$1 $2');
  return out.replace(/\s{2,}/g, ' ').trim();
}

/** Beyond this a gate is a table being read aloud, so the rest is left on screen. */
const MAX_SPOKEN_METRICS = 4;

/** Sentences end in a stop, or a synthesiser runs two of them together. */
const sentence = (s: string): string => (/[.!?]$/.test(s.trim()) ? s.trim() : `${s.trim()}.`);

/**
 * What this line sounds like, or null where it is not worth hearing.
 *
 * The reader's own words are never read back — hearing your own sentence returned is how a
 * voice assistant announces that it is a toy — and a line with nothing in it stays silent
 * rather than becoming a pause with no explanation.
 */
export function lineToSpeech(line: Line): string | null {
  if (line.from === 'you') return null;
  /* A line that carries its own short form is said in that form, or, when it is empty, not at all. */
  if (line.said !== undefined) {
    const short = speakable(line.said);
    return short.length > 0 ? short : null;
  }

  const parts: string[] = [];
  if (line.text) parts.push(sentence(line.text));
  if (line.because) parts.push(sentence(line.because));
  if (line.steps?.length) parts.push(sentence(line.steps.map((s) => s.replace(/\.$/, '')).join('. Then ')));

  if (line.diff) {
    if (line.diff.error) {
      parts.push(sentence(`That change cannot be run: ${line.diff.error}`));
    } else if (line.diff.metrics.length) {
      const shown = line.diff.metrics.slice(0, MAX_SPOKEN_METRICS);
      parts.push(sentence(shown.map(metricText).join('. ')));
      const rest = line.diff.metrics.length - shown.length;
      if (rest > 0) parts.push(sentence(`${countWord(rest)} more ${rest === 1 ? 'figure is' : 'figures are'} on screen`));
    }
  }

  if (line.failingChecks?.length) {
    const named = line.failingChecks.map((c) => spokenName(c.id, c.label ?? c.id)).join(', ');
    parts.push(sentence(`${line.failingChecks.length === 1 ? 'A check did' : 'Checks did'} not pass: ${named}`));
  }

  const said = speakable(parts.join(' '));
  return said.length > 0 ? said : null;
}
