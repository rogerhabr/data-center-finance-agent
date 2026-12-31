/**
 * An utterance to a value, in the unit the engine stores.
 *
 * The map says what can be addressed and the driver says what to ask; this is the half that
 * reads the answer. It is deliberately not a model: a figure that reaches `ModelInputs`
 * through a guess nobody can audit is worse than one that was not understood, because the
 * second says so and the first does not.
 *
 * **What it is defending against.** Speech recognition returns "forty megawatts", "40 MW" and
 * "40mw" for the same sentence, and the stored field is kilowatts. The unit is therefore read
 * from the whole utterance and converted into the field's own unit, never assumed — the
 * tariff taught this repo the hundredfold class of error once already, and a per-MW-year opex
 * line read as a one-off dollar figure is the same mistake with a different sign.
 *
 * **Cents.** A tariff is said in cents by everybody who works with one. `0.08` and `8 cents`
 * are the same number and `8` is not, so the word is read and divided by a hundred.
 *
 * **What it refuses.** Anything it cannot read returns null, and the caller re-states the
 * question rather than writing a number nobody said.
 */
import { FIELDS, type Field, type FieldKind, type Unit } from './fieldMap.js';
import { optionWord } from './phrasing.js';

export interface Parsed {
  /** The value to write, in the field's stored unit. */
  value: number | string | boolean | null;
  /** How it is read back, so a misheard figure is audible before it is believed. */
  spoken: string;
}

/** Normalised for matching: case, punctuation and hyphens carry no meaning in a spoken figure. */
export function plain(text: string): string {
  return text
    .toLowerCase()
    /* Dropped, not spaced: "that's" has to stay one word, or every contraction below needs
     * a second spelling. */
    .replace(/['\u2018\u2019]/g, '')
    /*
     * A MINUS IN FRONT OF A FIGURE IS A WORD, NOT PUNCTUATION.
     *
     * The line below strips every dash to a space, which is right for "dry-bulb" and was wrong
     * for "-2%": the sign went with the hyphens, and the one place that looked for it - the
     * raw utterance, before this function ran - never sees the clause `parseNamedWrite` cuts
     * out of the PLAIN text. So "set the price escalation to -2%" wrote +2, read back as
     * "2%", and nothing downstream could tell. Spelt as the word here, the sign travels with
     * the figure through every slice. The typographic minus (U+2212) and a sign inside
     * brackets or behind a dollar are the same sign, written by a keyboard that had them.
     */
    .replace(/\u2212/g, '-')
    /*
     * A DASH BETWEEN TWO FIGURES IS A RANGE, and the words path already refuses one: "sixty
     * five to seventy" is asked again. Typed, the same band read as its first end - "65-70%"
     * wrote 65, because the dash became a space here and `fromNumeral` took the first number it
     * met. Spelt as the word, the band reaches the range check below like any other.
     */
    .replace(/(\d)\s*[-\u2010-\u2015]\s*(?=\d)/g, '$1 to ')
    .replace(/\$\s*-/g, '-$')
    .replace(/(^|[\s(])-\s*(?=[\d.$])/g, '$1minus ')
    .replace(/[\u2010-\u2015]/g, ' ')
    .replace(/[-/_]/g, ' ')
    .replace(/[^a-z0-9.,$%\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const SMALL: Readonly<Record<string, number>> = {
  zero: 0, oh: 0, nought: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7,
  eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14,
  fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20,
  thirty: 30, forty: 40, fourty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};

const SCALE: Readonly<Record<string, number>> = {
  hundred: 100, thousand: 1_000, million: 1_000_000, billion: 1_000_000_000,
};

/** A trailing magnitude on a numeral: `250k`, `1.2m`, `3bn`. Never `kw`, which is a unit. */
const SUFFIX: Readonly<Record<string, number>> = { k: 1_000, m: 1_000_000, bn: 1_000_000_000 };

/** Whether a figure begins at this token. "A" counts only where it means one of something. */
function startsAFigure(tokens: readonly string[], i: number): boolean {
  const t = tokens[i];
  if (t in SMALL || t === 'hundred' || t in SCALE) return true;
  if (/^\d/.test(t)) return true;
  /* "A hundred" is a hundred; "a case" is not a number, and reading it as one would put a 1
   * into whichever field was named. */
  const next = tokens[i + 1];
  if (next === undefined) return false;
  /* "A quarter of a million" opens with an article too. */
  if (t === 'a' || t === 'an') return next === 'hundred' || next in SCALE || next in FRACTION;
  /* "Half a million" is a figure, and used to read as a whole one. */
  return t in FRACTION && (next === 'a' || next === 'an' || next === 'of' || next === 'hundred' || next in SCALE);
}

/**
 * A figure said in words.
 *
 * The usual accumulator, with "point" switching to digit-by-digit because that is how a
 * decimal is said: "one point two five" is three tokens after the point, not twenty-five.
 *
 * It finds where the figure starts rather than requiring it first. "Set the gearing to sixty
 * per cent" is how people answer, and a parser that gave up on "set" read nothing at all —
 * which it then reported as "I did not catch that" on a perfectly clear sentence.
 */
/**
 * Words that make the figure a fraction of what was read, and the fraction each one is.
 *
 * "nine and a half thousand" read as 9 is not a near miss, it is off by a thousand - the
 * exact class of error the unit suffixes exist to prevent, arriving through the number
 * parser instead. These used to be refused outright, which was honest, except that the
 * agent ITSELF invites "four and a half million" and "eight and a half cents" as the way to
 * answer the two biggest drivers in the model - so the refusal landed on exactly the
 * sentences it had asked for. A fraction of a figure in hand ("nine and a half") or of a
 * stated scale ("a quarter of a million") is now carried. A bare count fraction ("two
 * thirds") is still refused: of what?
 */
const FRACTION: Readonly<Record<string, number>> = {
  half: 1 / 2, halves: 1 / 2, third: 1 / 3, thirds: 1 / 3,
  quarter: 1 / 4, quarters: 1 / 4, fifth: 1 / 5, fifths: 1 / 5,
};

/**
 * Words that say the amount is vague. "A few thousand" read as a thousand and "several
 * hundred" as a hundred: a hedge dropped and the scale word kept, a guess presented as a
 * figure. A figure these qualify is refused, so the agent asks again instead.
 */
const VAGUE = new Set(['few', 'several', 'some', 'couple', 'many', 'multiple', 'numerous', 'various']);

function fromWords(tokens: readonly string[]): number | null {
  let total = 0;
  let current = 0;
  let seen = false;
  /** The largest multiplier actually applied, so a bigger one left behind can be spotted. */
  let scaled = 0;
  let i = 0;
  while (i < tokens.length && !startsAFigure(tokens, i)) i += 1;
  /* "A few thousand" starts at "thousand"; the word just before says it is not a figure. */
  const before = tokens[i - 1] === 'of' ? tokens[i - 2] : tokens[i - 1];
  if (before !== undefined && VAGUE.has(before)) return null;
  for (; i < tokens.length; i += 1) {
    const t = tokens[i];
    if (t === 'and' && seen) {
      const next = tokens[i + 1];
      /* "Nine and a half thousand": the fraction belongs to the figure in hand. */
      const fraction = tokens[i + 2];
      if ((next === 'a' || next === 'an') && fraction !== undefined && fraction in FRACTION) {
        if (current === 0) return null;
        current += FRACTION[fraction];
        i += 2;
        continue;
      }
      /*
       * "one hundred and fifty" is ONE figure; "between eight and ten thousand" is TWO, and
       * reading it as one gave 18,000 for a load somebody described as about nine. Adding
       * across "and" is only ever right when a hundred or larger has already scaled what we
       * hold - that is the only shape where the words after "and" are the remainder of the
       * same number rather than a second number. Anything else is a range or a list, and a
       * range has no single answer, so it is refused and asked again rather than guessed.
       */
      if (next !== undefined && next in SMALL && current % 100 !== 0) return null;
      /*
       * The remainder test above lets "one hundred and fifty" through and stops "eight and
       * ten", and was blind to a second figure that happened to start where a remainder
       * could: "between one hundred and two hundred" read 10,200 and "one thousand and two
       * thousand" read 3,000. A figure led in by "between" has no remainder, only another
       * end. And a remainder never carries a "hundred" when hundreds are already in hand,
       * nor a scale as large as the one just applied - those are the next number, not the
       * rest of this one.
       */
      if (before === 'between') return null;
      let j = i + 1;
      while (j < tokens.length && (tokens[j] in SMALL || tokens[j] === 'hundred')) j += 1;
      const run = tokens.slice(i + 1, j);
      if (current > 0 && run.includes('hundred')) return null;
      const nextScale = tokens[j];
      if (current === 0 && nextScale !== undefined && nextScale in SCALE && SCALE[nextScale] >= scaled) return null;
      continue;
    }
    if (t === 'a' || t === 'an') {
      if (seen) break;
      current = 1;
      seen = true;
      continue;
    }
    if (t in FRACTION) {
      /*
       * "Half a million", "a quarter of a million", "three quarters of a million": a fraction
       * of the scale that follows. Of anything else - "half of it", "two thirds" - there is
       * nothing to count, and it is refused rather than written as half of one kilowatt.
       */
      let j = i + 1;
      if (tokens[j] === 'of') j += 1;
      if (tokens[j] === 'a' || tokens[j] === 'an') j += 1;
      const scale = tokens[j];
      if (scale === undefined || !(scale === 'hundred' || scale in SCALE)) return null;
      current = (current === 0 ? 1 : current) * FRACTION[t];
      seen = true;
      i = j - 1;
      continue;
    }
    if (t in SMALL) {
      /* "Nine fifty" is 950 to one listener and 9.50 to another; it read as 59 to this one. */
      if (SMALL[t] >= 20 && current > 0 && current < 20) return null;
      current += SMALL[t];
      seen = true;
      continue;
    }
    if (t === 'hundred') {
      current = (current === 0 ? 1 : current) * 100;
      scaled = Math.max(scaled, 100);
      seen = true;
      continue;
    }
    if (t in SCALE) {
      total += (current === 0 ? 1 : current) * SCALE[t];
      scaled = Math.max(scaled, SCALE[t]);
      current = 0;
      seen = true;
      continue;
    }
    if ((t === 'dollar' || t === 'dollars') && seen) {
      /*
       * "Nine dollars fifty" - the cents said after the unit, as the hint for the colocation
       * price invites. It read as 9, the fifty dropped without a word. The cents are the small
       * words that follow, under a hundred, with "and" and "cents" allowed around them.
       */
      let j = i + 1;
      if (tokens[j] === 'and') j += 1;
      let cents = 0;
      let k = j;
      for (; k < tokens.length && tokens[k] in SMALL; k += 1) cents += SMALL[tokens[k]];
      if (k === j) break;
      if (cents >= 100) return null;
      const rest = tokens[k];
      if (rest !== undefined && (rest === 'hundred' || rest in SCALE)) return null;
      current += cents / 100;
      i = rest === 'cents' || rest === 'cent' ? k + 1 : k;
      break;
    }
    break;
  }
  if (!seen) return null;
  let value = total + current;
  let end = i;
  if (tokens[i] === 'point' || tokens[i] === 'decimal') {
    const digits: string[] = [];
    for (let j = i + 1; j < tokens.length; j += 1) {
      const t = tokens[j];
      if (t in SMALL && SMALL[t] < 10) digits.push(String(SMALL[t]));
      else if (/^\d+$/.test(t)) digits.push(t);
      else break;
      end = j + 1;
    }
    if (digits.length > 0) value += Number(`0.${digits.join('')}`);
    /*
     * "Ten point five thousand" is "nine and a half thousand" in other words, and was refused
     * for the same leftover: the decimal carries its multiplier too. Only where nothing has
     * been scaled yet - "two thousand point five million" is not a figure.
     */
    const after = tokens[end];
    if (after !== undefined && after in SCALE && total === 0) {
      value *= SCALE[after];
      scaled = SCALE[after];
      end += 1;
    }
  }

  /*
   * WHAT WAS LEFT BEHIND DECIDES WHETHER WHAT WAS READ IS TRUE.
   *
   * The loop stops at the first token it cannot use and returns what it has, which is right
   * for "ten megawatts of it" and was wrong for "nine and a half thousand": there it stopped
   * at "a", returned 9, and dropped the thousand - a figure off by three orders of magnitude,
   * written into the case with no sign anything had gone wrong. That phrase is read now; the
   * check stays for what still cannot be - "nine and two thirds thousand" - because a
   * silently wrong number is worse than a refusal, which is visible and says what would work.
   *
   * So a leftover fraction word, or a multiplier BIGGER than any already applied, means the
   * figure is not what was said. Smaller leftovers are hedges - "nine thousand give or take
   * a few hundred" still means nine thousand - and are left alone, so the check costs
   * nothing on the way people actually talk.
   */
  const tail = tokens.slice(end);
  if (tail.some((t) => t in FRACTION)) return null;
  if (tail.some((t) => t in SCALE && SCALE[t] > scaled)) return null;
  /*
   * A range said the other way round. "sixty five to seventy" stopped at "to" and returned
   * 65, which is one end of a band the speaker deliberately did not narrow - the same guess
   * as the "and" case, reached down a different path. It is the MARKER FOLLOWED BY A NUMBER
   * that makes it a range: "ten megawatts for phase one" also leaves a number word behind
   * and means exactly what it says, so refusing on a stray number alone would reject the way
   * people really talk to buy nothing.
   */
  if (spansARange(tokens, end)) return null;
  return value;
}

const RANGE: ReadonlySet<string> = new Set(['to', 'or', 'through', 'til', 'till', 'until', 'between']);
const numberish = (t: string | undefined): boolean =>
  t !== undefined && (t in SMALL || t in SCALE || /^\$?\d/.test(t));

/**
 * Whether what follows a figure makes it one end of a band rather than the figure itself.
 *
 * Shared by the words path and the numeral path, because the second had none of its own:
 * "65 to 70", "65 or 70" and "between 65 and 70" all read 65 while their spoken twins were
 * refused. "between" is read from the other side - the marker sits before the first figure
 * and "and" after it - so a figure led in by "between" and followed by "and" a number is a
 * band too.
 */
function spansARange(tokens: readonly string[], from: number): boolean {
  const tail = tokens.slice(from);
  return tail.some((t, k) => RANGE.has(t) && numberish(tail[k + 1]));
}

/** A figure said as a numeral, with its magnitude suffix where it carried one. */
function fromNumeral(text: string): number | null {
  const m = /(?:^|\s)\$?\s*(\d[\d,]*(?:\.\d+)?)\s*([a-z]*)/.exec(text);
  if (!m) return null;
  const n = Number(m[1].replace(/,/g, ''));
  if (!Number.isFinite(n)) return null;
  /* `k` is a thousand; `kw` is a unit. Only an exact match multiplies. */
  if (m[2] in SUFFIX) return n * SUFFIX[m[2]];
  /* "4.5 million" is how recognition writes "four and a half million"; it read as 4.5. */
  if (m[2] in SCALE) return n * SCALE[m[2]];
  return n;
}

/**
 * A figure said as a negative: the word stands right in front of it.
 *
 * ADJACENT, NOT ANYWHERE. The first version tested the whole utterance for "minus" or
 * "negative" and applied the sign to whatever figure was then read, which kept the sign on
 * "minus one million" and put one on things that never had it:
 *
 *   "65, and the price escalation is minus 2"   -> gearing -65
 *   "a negative outlook, call it 60%"            -> gearing -60
 *   "2 - 3"                                      -> -2
 *
 * A sign belongs to the figure it is said against, so it is read from the token before the
 * one the figure starts on, and from nowhere else. `plain` has already spelt a typed "-2" as
 * "minus 2", so the symbol and the word arrive here the same way.
 */
const NEGATIVE: ReadonlySet<string> = new Set(['minus', 'negative']);
const signAt = (tokens: readonly string[], i: number): number =>
  i > 0 && NEGATIVE.has(tokens[i - 1]) ? -1 : 1;

/** The figure in an utterance, however it was said. */
export function spokenNumber(utterance: string): number | null {
  const text = plain(utterance);
  if (!text) return null;
  const tokens = text.split(' ');
  const numeral = fromNumeral(text);
  if (numeral !== null) {
    const at = tokens.findIndex((t) => t === '$' || /^\$?\d/.test(t));
    if (tokens[at - 1] === 'between' && tokens[at + 1] === 'and' && numberish(tokens[at + 2])) return null;
    if (spansARange(tokens, at + 1)) return null;
    /* "sixty five to 70": the numeral came second, and the words before it were the other end. */
    let w = 0;
    while (w < at && !startsAFigure(tokens, w)) w += 1;
    if (w < at && spansARange(tokens, w)) return null;
    return signAt(tokens, at) * numeral;
  }
  let i = 0;
  while (i < tokens.length && !startsAFigure(tokens, i)) i += 1;
  const words = fromWords(tokens);
  return words === null ? null : signAt(tokens, i) * words;
}

const SAID_MW = /(^|[^a-z])(mw|megawatts?)([^a-z]|$)/;
const SAID_KW = /(^|[^a-z])(kw|kilowatts?)([^a-z]|$)/;
const SAID_PCT = /%|(^|[^a-z])(per ?cents?|percentage)([^a-z]|$)/;
const SAID_YEARS = /(^|[^a-z])(years?|yrs?)([^a-z]|$)/;
const SAID_MONTHS = /(^|[^a-z])(months?|mos?)([^a-z]|$)/;
const SAID_CENTS = /(^|[^a-z])cents?([^a-z]|$)/;

/**
 * The spoken figure in the field's own unit.
 *
 * **The one inference.** A percentage field given a bare figure between nought and one is
 * read as a fraction: "point six five" is sixty-five per cent, because nobody runs a case at
 * two-thirds of one per cent gearing and everybody says it both ways. Stated here because it
 * is the only place this module guesses, and the read-back makes the guess audible.
 */
function toStored(unit: Unit, n: number, text: string): number {
  switch (unit) {
    case 'kw':
      return SAID_MW.test(text) ? n * 1_000 : n;
    case 'mw':
    case 'mw-or-kw':
      return SAID_KW.test(text) ? n / 1_000 : n;
    case 'percent':
      if (SAID_PCT.test(text)) return n;
      return n > 0 && n < 1 ? n * 100 : n;
    case 'years':
      return SAID_MONTHS.test(text) ? n / 12 : n;
    case 'months':
      return SAID_YEARS.test(text) ? n * 12 : n;
    case 'usd-per-kwh':
      return SAID_CENTS.test(text) ? n / 100 : n;
    default:
      return n;
  }
}

/** How a stored figure is read back, with the unit it is stored in. */
const UNIT_SAID: Readonly<Record<Unit, string>> = {
  kw: ' kW',
  mw: ' MW',
  'mw-or-kw': ' MW',
  percent: '%',
  years: ' years',
  months: ' months',
  usd: ' dollars',
  'usd-per-kwh': ' dollars per kWh',
  'usd-per-kw-month': ' dollars per kW-month',
  'usd-per-mw': ' dollars per MW',
  'usd-per-mw-year': ' dollars per MW-year',
  'usd-per-year': ' dollars a year',
  'usd-per-ton': ' dollars a tonne',
  'kg-per-kwh': ' kg per kWh',
  kpa: ' kPa',
  celsius: ' degrees',
  plain: '',
  option: '',
  boolean: '',
  text: '',
};

const figure = (n: number): string =>
  Number.isInteger(n) ? n.toLocaleString('en-US') : String(Number(n.toFixed(4)));

/**
 * The VALUE alone, without the field it belongs to.
 *
 * `readBack` names the field as well - "the share of the cost funded by debt to 65%" - which is
 * right in a read-back and wrong in any sentence that has already said which field it means. Put
 * one inside the other and you get "the gearing reads the gearing to 65%", which is what the first
 * version of the undo line actually said out loud.
 */
export function valueSaid(field: Field, value: Parsed['value']): string {
  if (value === null) return 'whatever the model derives';
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  if (typeof value === 'string') return field.optionLabel?.[value] ?? field.options?.[value]?.[0] ?? value;
  return `${figure(value)}${UNIT_SAID[field.unit]}`;
}

export function readBack(field: Field, value: Parsed['value']): string {
  if (value === null) return `${field.name}, left for the model to derive`;
  if (typeof value === 'boolean') return `${field.name}, ${value ? 'yes' : 'no'}`;
  if (typeof value === 'string') {
    const said = field.optionLabel?.[value] ?? field.options?.[value]?.[0] ?? value;
    return `${field.name}, ${said}`;
  }
  return `${field.name} to ${figure(value)}${UNIT_SAID[field.unit]}`;
}

/** Let the engine work it out: only honoured where the field is actually nullable. */
const DERIVE = /\b(you decide|your call|work it out|derive it|derived|the model decides|whatever the model|use the (default|benchmark)|i dont mind)\b/;

/** Not now. Bounded by the caller: a field skipped is a field asked. */
const PASS = /^(skip|pass|next|move on|dunno|dont know|do not know|no idea|not sure|later)\b/;

/** Done asking. */
const HALT = /^(stop|thats enough|enough|quit|finish|were done|that is enough|no more questions)\b/;

/**
 * Putting right the figure just given, rather than answering the question that followed it.
 *
 * THE MOST ORDINARY THING A PERSON DOES AFTER HEARING A NUMBER READ BACK, and before this the agent
 * got every form of it wrong. Measured on 30 Dec 2026, after "set the gearing to 65" was answered
 * with "Got it - 65%" and a question about the colocation price:
 *
 *   actually make that 55   -> wrote commercial.priceUsdPerKwMonth = 55, gearing left at 65
 *   change that to 55       -> the same
 *   make it 55 instead      -> the same
 *
 * The figure went to the standing question, which is right for a bare "55" and wrong for all three
 * of these. #138's guard could not help: it fires when somebody NAMES another field, and a
 * correction names none - it points backwards instead.
 *
 * WHERE THE LINE IS DRAWN, and why it is not drawn wider. A bare value answers the question; it
 * takes an explicit marker to make it point back. "make it 55" is an answer - "it" is as likely to
 * mean the price just asked about as the gearing just set - while "make it 55 instead" is not. So
 * the marker is required, and the ambiguous middle is left to the question, which is the reading
 * that was always correct for it.
 *
 * "no" is a marker only where the question is not a yes/no one: `DENY` above reads "no" as a
 * boolean ANSWER, and a correction must never swallow one.
 */
const MEANT_LAST = /(^|[^a-z])(actually|instead|rather|i meant|i mean|make that|change that|correction|sorry)([^a-z]|$)/;
const DENY_AS_MARKER = /^(no|nope|nah)\b/;

/*
 * "scratch that" and its relatives. These say the correction is a REMOVAL rather than a
 * replacement, and they are correction markers in their own right - an earlier version listed them
 * only as the removal test, so "scratch that" was not recognised as being about the last write at
 * all and fell through to "I didn't catch a number in that".
 */
const UNDO = /(^|[^a-z])(scratch|undo|forget|ignore|disregard|take that back|never ?mind)([^a-z]|$)/;

/**
 * Whether this utterance corrects the figure just written.
 *
 * `questionKind` is the kind of the question standing when it was said; pass it so a "no" answered
 * to a yes/no question is never mistaken for a correction.
 */
export const correctsLastWrite = (utterance: string, questionKind?: FieldKind): boolean => {
  const text = plain(utterance);
  if (MEANT_LAST.test(text) || UNDO.test(text)) return true;
  return questionKind !== 'boolean' && DENY_AS_MARKER.test(text);
};

/** Whether that correction is a removal - put the field back - rather than a new value. */
export const undoesLastWrite = (utterance: string): boolean => UNDO.test(plain(utterance));

/*
 * A QUESTION, WHICH MUST NEVER BE WRITTEN INTO THE CASE.
 *
 * Measured on 30 Dec 2026, with the colocation price standing: "does it clear fifteen per cent?"
 * wrote `commercial.priceUsdPerKwMonth = 15`. Somebody ASKING had a figure put into their case and
 * read back as though they had dictated it - the worst instance of the wrong-figure class yet,
 * because the other instances at least came from a sentence that was setting something.
 *
 * Keyed on how the utterance OPENS, not on the question mark. "65?" - a tentative answer - opens
 * with its value and is still an answer, which is the kindest reading and is self-correcting via
 * the read-back. "does it clear fifteen per cent?" opens with an auxiliary and is not an answer
 * under any reading. Speech-to-text also drops question marks, so a rule that needed one would
 * work on the keyboard and fail in the voice path it matters most for.
 */
const ASKS = /^(what|whats|what is|why|how|does|do|did|is|are|was|were|can|could|should|would|will|which|who|whose|where|when|have|has|am i|tell me|show me|remind me|explain|summarise|summarize)\b/;

export const asksAQuestion = (utterance: string): boolean => ASKS.test(plain(utterance));

/** Asking what the case still owes - answerable from the agenda, which already says it. */
const ASKS_OWED = /\b(whats left|what is left|what remains|whats outstanding|what else|whats owed|what is owed|how much is left|wheres it at|where are we|how are we doing|whats the state)\b/;

/** Asking what has been set so far - answerable from the writes already recorded. */
const ASKS_SET = /\b(what (do you )?have( so far)?|what have i (set|said|given|told you)|what did i (set|say|give)|show me the inputs|what are the inputs|recap|what have we got)\b/;

/** Asking why the standing question is being asked - answerable from what it was measured to move. */
const ASKS_WHY = /^(why|why does|why is|whats that for|what for|what is that for|how come|does that matter|why do you)\b/;

export const asksWhy = (utterance: string): boolean => ASKS_WHY.test(plain(utterance));

export const asksWhatIsOwed = (utterance: string): boolean => ASKS_OWED.test(plain(utterance));
export const asksWhatIsSet = (utterance: string): boolean => ASKS_SET.test(plain(utterance));

export const wantsDerived = (utterance: string): boolean => DERIVE.test(plain(utterance));
export const wantsSkipped = (utterance: string): boolean => PASS.test(plain(utterance));
export const wantsStopped = (utterance: string): boolean => HALT.test(plain(utterance));

const AFFIRM = /^(yes|yep|yeah|true|on|include|included|do|please do|correct)\b/;
const DENY = /^(no|nope|nah|false|off|exclude|excluded|leave it out|dont|do not)\b/;

/**
 * The answer to one question, or null where nothing in it could be read as one.
 *
 * Null is a real answer and the caller must treat it as one: re-state the question, do not
 * write a figure.
 */
export function parseAnswer(field: Field, utterance: string): Parsed | null {
  const text = plain(utterance);
  if (!text) return null;

  if (field.nullable && wantsDerived(utterance)) {
    return { value: null, spoken: readBack(field, null) };
  }

  if (field.kind === 'boolean') {
    if (AFFIRM.test(text)) return { value: true, spoken: readBack(field, true) };
    if (DENY.test(text)) return { value: false, spoken: readBack(field, false) };
    return null;
  }

  if (field.kind === 'option') {
    /* Longest phrase first: "all air" must not lose to a bare "air" on another option. */
    const candidates = Object.entries(field.options ?? {})
      .flatMap(([value, says]) => says.map((say) => ({ value, say: plain(say) })))
      .sort((a, b) => b.say.length - a.say.length);
    for (const { value, say } of candidates) {
      if (say && said(say).test(text)) return { value, spoken: readBack(field, value) };
    }
    return null;
  }

  if (field.kind === 'text') {
    const words = utterance.trim();
    return words ? { value: words, spoken: `${field.name}, ${words}` } : null;
  }

  const n = spokenNumber(utterance);
  if (n === null) return null;
  const stored = toStored(field.unit, n, text);
  if (!Number.isFinite(stored)) return null;
  return { value: stored, spoken: readBack(field, stored) };
}

/** A phrase as a whole word, with every regex character in it spelt out. */
const said = (phrase: string): RegExp =>
  new RegExp(`(^|[^a-z0-9])${phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`);

/**
 * A field named in the utterance itself: "set the gearing to sixty per cent".
 *
 * Searched over every field, thresholds included. The driver never PROPOSES moving a bar the
 * checks are judged against, but somebody who says "hold it to a 1.25 covenant" means it and
 * is entitled to be understood — the rule is about whose idea it was, not about what can be
 * said.
 *
 * Longest phrase wins, because "liquid cooled load" contains "load" and the shorter match
 * would set the wrong field with no sign that it had.
 */
/**
 * Every way a field can be named: its phrases, and the name the agent itself reads it back by.
 *
 * The read-back line is the agent's own sentence - "the share of the cost funded by debt to
 * 65%" - and a reader who repeats it, or repeats it with the figure changed, is naming the field
 * in the agent's words. Two fields were read back under names none of their phrases matched, so
 * the agent's own line, said back to it, named nothing: measured 31 Dec 2026 over every numeric
 * field's read-back, 94 fields, 2 unrecognised. Rather than copy each name into its phrase list,
 * where the two would drift apart, the name IS a phrase, article dropped, from one place.
 */
const saidNames = (field: Field): string[] => {
  const name = plain(field.name).replace(/^(the|a|an) /, '');
  const phrases = field.phrases.map((phrase) => plain(phrase));
  return phrases.includes(name) ? phrases : [...phrases, name];
};

/**
 * Option values that belong to exactly one field, so saying the value names the field.
 *
 * "Set the cooling to direct to chip" and a bare "immersion" both mean one thing, because
 * only the cooling field has those values. "High", "typical" and "custom" belong to three
 * pressure bands apiece and therefore name nothing — the uniqueness test is what makes this
 * safe, and it is measured over the map rather than asserted.
 */
const UNIQUE_VALUE: ReadonlyMap<string, { path: string; value: string }> = (() => {
  const seen = new Map<string, { path: string; value: string } | null>();
  for (const field of FIELDS) {
    for (const [value, says] of Object.entries(field.options ?? {})) {
      for (const say of says) {
        const key = plain(say);
        if (key.length < 3) continue;
        const already = seen.get(key);
        if (already === undefined) seen.set(key, { path: field.path, value });
        else if (already && already.path !== field.path) seen.set(key, null);
      }
    }
  }
  const out = new Map<string, { path: string; value: string }>();
  for (const [key, hit] of seen) if (hit) out.set(key, hit);
  return out;
})();

/**
 * The clause a phrase sits in, split either side of it.
 *
 * ENGLISH PUTS THE VALUE BEFORE THE NAME, AND THE OLD RULE READ ONLY AFTER IT.
 *
 * Reading from what follows the name is right for "the tenor is twelve years" and wrong for
 * "seventy per cent gearing", where what follows is the NEXT clause. Driving the most natural
 * opening sentence there is on 30 Dec -
 *
 *   "I need a twenty megawatt liquid cooled hall in Dubai, seventy per cent gearing, eight year
 *    tenor, and I want to see if it clears a fifteen per cent equity return"
 *
 * - the gearing read 8 and the tenor read 15: each field took the NEXT clause's number, one
 * clause out all the way down the sentence. Both are plausible figures for their field, so both
 * would have been read back as though they were right. A single-clause "sixty five per cent
 * gearing" survived only because nothing followed it, and the whole-utterance fallback caught it.
 *
 * So a value is looked for in the phrase's OWN clause, before the name first. Measured against
 * the five phrasings in the tests: gearing 8 -> 70 and tenor 15 -> 8 on the sentence above, tenor
 * 70 -> 10 on "gearing of seventy per cent and a ten year tenor", and the three that were already
 * right are untouched. The whole-utterance fallback stays last, so nothing that used to read now
 * fails to.
 *
 * "and" is a boundary as much as a comma, because "gearing of seventy per cent and a ten year
 * tenor" is two clauses with no punctuation - and that is the phrasing a person speaking, rather
 * than typing, is most likely to use.
 *
 * A COMMA BETWEEN DIGITS IS NOT A BOUNDARY, and the golden set is what said so. The first version
 * split on any comma, so "set the liquid cooled load to 40,000 kW" ended its clause inside the
 * number and read 40 kW instead of 40,000 - a thousandfold error, in the exact units case the set
 * carries for the purpose. All 2,972 unit tests passed; golden/load-said-in-kilowatts failed. That
 * is the division of labour between them, and the reason the set is not optional.
 */
function clauseAround(text: string, at: number, len: number): { before: string; after: string } {
  let start = 0;
  let end = text.length;
  for (const m of text.matchAll(/(?<!\d),(?!\d)|;|\band\b/g)) {
    const i = m.index ?? 0;
    const to = i + (m[0]?.length ?? 0);
    /*
     * "between 65 and 70" is one clause, and the "and" in it is the band's own. Cut there and
     * the name's clause ends at "65", which is then read as the answer - the one end the
     * speaker declined to pick. An "and" with a figure on both sides stays inside its clause.
     */
    if (m[0] === 'and') {
      const left = text.slice(0, i).trim().split(' ').pop();
      const right = text.slice(to).trim().split(' ')[0];
      if (numberish(left) && numberish(right)) continue;
    }
    if (to <= at) start = to;
    else if (i >= at + len) {
      end = i;
      break;
    }
  }
  return { before: text.slice(start, at), after: text.slice(at + len, end) };
}

export function parseNamedWrite(utterance: string): { field: Field; parsed: Parsed } | null {
  const text = plain(utterance);
  if (!text) return null;
  const hits = FIELDS
    .flatMap((field) => saidNames(field).map((phrase) => ({ field, phrase })))
    .filter(({ phrase }) => phrase.length >= 3 && said(phrase).test(text))
    .sort((a, b) => b.phrase.length - a.phrase.length);
  /*
   * A NAME THAT FAILED TO READ MUST NOT HAND THE VALUE TO A SHORTER NAME INSIDE IT.
   *
   * The hits are longest-first, and each one that cannot read the value falls through to the
   * next. That is right for genuinely different names and wrong for a name CONTAINED IN the one
   * just tried, because the containing name is the one the person said. "set the electrical
   * redundancy to 2" matched `electrical redundancy` first and correctly - 2 is simply not one of
   * N, N+1, 2N - and then fell through to `electrical`, which belongs to the electrical cost rate,
   * and wrote $2/MW against a $3.94M reference. Valid values were never affected: "n plus one",
   * "2n" and "n+1" have always landed on the redundancy.
   *
   * A cost rate wrong LOW is the direction that does not announce itself - returns improve and
   * nothing downstream objects - so a mis-write here is worth more than the fallthrough it costs.
   * Only containment is blocked: a phrase that merely shares a word is still tried.
   */
  const tried: string[] = [];
  for (const { field, phrase } of hits) {
    if (tried.some((t) => t.includes(phrase))) continue;
    tried.push(phrase);
    /* Read the value from what follows the name where anything does, so "the tenor is twelve
     * years" is not read as a figure the phrase itself carried. */
    const at = text.indexOf(phrase);
    const { before, after } = clauseAround(text, at, phrase.length);
    /* Before the name, then after it, then the whole utterance. Reasoning on `clauseAround`. */
    const parsed = parseAnswer(field, before) ?? parseAnswer(field, after) ?? parseAnswer(field, text);
    if (parsed) return { field, parsed };
  }

  /* Nothing named a field, so try the values: longest first, same reason. */
  for (const key of [...UNIQUE_VALUE.keys()].sort((a, b) => b.length - a.length)) {
    if (!said(key).test(text)) continue;
    const hit = UNIQUE_VALUE.get(key);
    const field = hit && FIELDS.find((f) => f.path === hit.path);
    if (!field || !hit) continue;
    return { field, parsed: { value: hit.value, spoken: readBack(field, hit.value) } };
  }
  return null;
}

/**
 * What an answer to this field would have to look like.
 *
 * The rubric this agent is built to calls tool and error text the highest-leverage prompt
 * surface there is, and the coverage audit marked this row F for a reason: an unreadable
 * reply got "I did not catch a figure in that" and nothing else, so a reader with the right
 * answer in the wrong shape had no way to find the right shape, and repeated themselves
 * until the agent moved on. The ledger's first real find was exactly that - "as high as the
 * bank will go", which is a sensible answer to a gearing question and unreadable here.
 *
 * It names the shape and gives one example in the field's OWN stored unit, because the unit
 * is where the reader is most likely to be wrong and it is the error that costs most: a
 * ten-megawatt hall entered as 10 rather than 10,000 is the hundredfold class of mistake
 * `UNIT_SUFFIX` already exists to prevent on the way in.
 */
export function whatWouldWork(field: Field): string {
  if (field.kind === 'option' && field.options) {
    const labels = Object.keys(field.options).map((v) => optionWord(field, v));
    return labels.length > 0 ? `one of ${labels.slice(0, 5).join(', ')}` : 'one of the options';
  }
  if (field.kind === 'boolean') return 'yes or no';
  if (field.kind === 'text') return 'a few words';

  switch (field.unit) {
    case 'mw-or-kw':
      return 'a load, in either unit — "forty megawatts" or "nine thousand kilowatts"';
    case 'mw':
      return 'a load in megawatts, like "forty"';
    case 'kw':
      return 'a load in kilowatts, like "nine thousand"';
    case 'percent':
      return 'a percentage, like "sixty five" or "65%"';
    case 'years':
      return 'a number of years, like "twenty"';
    case 'months':
      return 'a number of months, like "twenty four"';
    case 'usd':
    case 'usd-per-mw':
    case 'usd-per-mw-year':
    case 'usd-per-year':
    case 'usd-per-ton':
      return 'a figure in dollars, like "four and a half million"';
    case 'usd-per-kwh':
      return 'a price per kilowatt-hour, like "eight and a half cents"';
    case 'usd-per-kw-month':
      return 'a figure per kilowatt per month, like "nine dollars fifty"';
    case 'kg-per-kwh':
      return 'a figure in kilograms per kilowatt-hour, like "nought point four seven"';
    case 'kpa':
      return 'a pressure in kilopascals, like "one hundred and fifty"';
    case 'celsius':
      return 'a temperature in Celsius, like "forty three point six"';
    default:
      return 'a number';
  }
}

/**
 * The whole line said when a reply could not be read.
 *
 * The escape hatches are named here rather than left to be discovered. They already exist -
 * "skip" moves on, naming another field writes that one instead - and a reader who does not
 * know a figure is otherwise stuck repeating themselves at a question they cannot answer.
 */
export function missLine(field: Field): string {
  const derive = field.nullable ? `, or say "work it out" and I'll let the model derive it` : '';
  /*
   * What was missed, said for the KIND of thing it was. "I didn't catch a number in that" is
   * wrong when the question was which cooling topology to use, and a reader who is told the
   * wrong thing about their own answer stops trusting the next sentence too.
   */
  const missed =
    field.kind === 'option' ? "I'm not sure which of those you mean."
    : field.kind === 'boolean' ? "I couldn't tell if that's a yes or a no."
    : field.kind === 'text' ? "I didn't quite catch that."
    : "I didn't catch a number in that.";
  return `${missed} For ${field.name} I need ${whatWouldWork(field)}${derive}. Say "skip" if you'd rather leave it, or just name another input and I'll set that instead.`;
}

/**
 * The opening of a sentence that names this field, for an offer to invite.
 *
 * WHY THE PARSER OWNS THIS. The doubt's offer used to invite `say "use 24"`, and a bare "use 24"
 * is read as an answer to whatever question is standing. By the time it can be said the agent has
 * moved on, so the figure landed on the wrong field and was read back as though it were right.
 *
 * An offer must therefore name its field, and the only sentence worth inviting is one this module
 * can read. Taking the words from the same phrase list `parseNamedWrite` matches against is what
 * makes that true by construction rather than by diligence: the invited sentence is reparsed in a
 * test for every askable field, and the curated phrases sort first here for the same reason they
 * do there - they are what somebody actually says.
 */
export function inviteFor(field: Field): string {
  const phrase = field.phrases[0] ?? field.name;
  const bare = phrase.replace(/^the /, '');
  return `set the ${bare} to`;
}

/**
 * The field an utterance NAMES, whether or not the value could be read.
 *
 * `parseNamedWrite` returns null both when nothing named a field and when something named one it
 * could not read a value for, and those deserve different replies. Without this, "set the
 * electrical redundancy to 2" fell through to being read as an answer to whatever question was
 * standing - so a figure meant for one field was offered to another, which is the mis-write this
 * module exists to refuse.
 */
export function namedFieldFor(utterance: string): Field | null {
  const text = plain(utterance);
  if (!text) return null;
  const hits = FIELDS
    .flatMap((field) => saidNames(field).map((phrase) => ({ field, phrase })))
    .filter(({ phrase }) => phrase.length >= 3 && said(phrase).test(text))
    .sort((a, b) => b.phrase.length - a.phrase.length);
  return hits[0]?.field ?? null;
}

/**
 * Every field one utterance names, where the value sits in that field's own clause.
 *
 * WHY IT IS SEPARATE FROM `parseNamedWrite`, AND STRICTER.
 *
 * One sentence can name several fields - "seventy per cent gearing, eight year tenor", or the
 * split the guard itself teaches, "nine thousand on the liquid side and a thousand on the air
 * side" - and taking one of them was the behaviour that made somebody describe a whole case and
 * hear "That didn't shift anything".
 *
 * The restraint that makes it safe is the missing fallback. `parseNamedWrite` ends with
 * `parseAnswer(field, text)` over the WHOLE utterance, which is right when one field is named and
 * catastrophic when several are: every field in the sentence would read the first number in it.
 * Here a value counts only if it is in the phrase's own clause, so a field whose figure is not
 * beside its name is left for the question to ask rather than guessed at.
 *
 * Overlapping names resolve by length - `liquid cooled load` takes its span and `load` inside it
 * never runs - which is the same containment rule `parseNamedWrite` applies for the same reason.
 *
 * The caller uses this only when it finds TWO OR MORE. One field goes back through
 * `parseNamedWrite` with its whole-utterance fallback intact, so "the gearing, as discussed,
 * fifty" keeps reading as it did.
 */
export function parseNamedWrites(utterance: string): Array<{ field: Field; parsed: Parsed }> {
  const text = plain(utterance);
  if (!text) return [];
  const hits = FIELDS
    .flatMap((field) => saidNames(field).map((phrase) => ({ field, phrase })))
    .filter(({ phrase }) => phrase.length >= 3 && said(phrase).test(text))
    .map((h) => ({ ...h, at: text.indexOf(h.phrase) }))
    .sort((a, b) => b.phrase.length - a.phrase.length);

  const spans: Array<[number, number]> = [];
  const out: Array<{ field: Field; parsed: Parsed }> = [];
  for (const { field, phrase, at } of hits) {
    const span: [number, number] = [at, at + phrase.length];
    if (spans.some(([from, to]) => span[0] < to && from < span[1])) continue;
    if (out.some((o) => o.field.path === field.path)) continue;
    const { before, after } = clauseAround(text, at, phrase.length);
    const parsed = parseAnswer(field, before) ?? parseAnswer(field, after);
    if (!parsed) continue;
    spans.push(span);
    out.push({ field, parsed });
  }
  /* In the order they were said, not the order their names happened to sort in. */
  return out.sort((a, b) => text.indexOf(plain(a.field.phrases[0] ?? '')) - text.indexOf(plain(b.field.phrases[0] ?? '')));
}
