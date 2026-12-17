// The agent may not emit a numeral.
//
// This is the load-bearing invariant of the whole agent layer, and it has no published
// authority behind it — no vendor, standard or engineering write-up found in the research
// states a guarantee of the form "this displayed figure was produced by code, not by the
// model". It is adopted here as a project invariant, and it is enforced as a type and a
// lint rather than asked for in a prompt, because a prompt is advisory and this cannot be.
//
// The agent writes prose as fragments. A fragment is either text, which may contain no
// digits at all, or a reference to a figure some recorded engine tool call produced. A
// renderer dereferences the references against the recorded results. The consequence worth
// having: a model that answers from its own weights instead of reaching for the engine
// produces a reference that resolves to nothing, and the statement fails closed. That is
// strictly better than rendering a plausible number and hoping somebody checks it.
//
// Compare the alternative — letting the model write "the equity IRR is 14.2%" and checking
// afterwards. There is no check. 14.2 is a well-formed number, it is in a plausible range,
// and nothing distinguishes it from the true figure except running the engine, which is
// what the reference does in the first place.
import { ELECTRICAL_REDUNDANCY, MECHANICAL_REDUNDANCY } from '../engine/reference.js';

/** How a resolved figure is written out. Presentation only; never a new number. */
export type RefFormat =
  | 'number'
  | 'integer'
  | 'percent'
  | 'usd'
  | 'ratio'
  | 'mw'
  | 'kw'
  | 'years'
  /**
   * A unit price, to four decimals.
   *
   * Added for the energy tariff, which `number` renders to two decimals — so a blended
   * cost of $0.1043/kWh was being said as "zero point one", losing four percent of the
   * figure. On a line that multiplies by hundreds of gigawatt hours, two decimals is not
   * enough precision to quote.
   */
  | 'usdPerUnit';

export interface ValueRef {
  /** The recorded tool call whose result holds the figure. */
  call: string;
  /** Dotted path into that result, e.g. "returns.equityIrrPct". */
  path: string;
  format?: RefFormat;
  /** Written after the figure. A unit is a label, so it is allowed to be text. */
  unit?: string;
}

/** Which way a figure falls against what it is measured against. */
export type Relation = 'above' | 'below' | 'at';

/**
 * A comparison the renderer works out, because a comparison asserted in prose is a claim
 * the reader cannot check.
 *
 * The digit rule stops the agent inventing a figure. It does not stop it being wrong about
 * one it cited correctly, and on 2026-10-23 a live run did exactly that: it cited a
 * debt-life average cover of 1.31x, correct to the last bit, and wrote that it "sits below"
 * a covenant of 1.30x. Every figure in that sentence was sourced. The sentence was false,
 * and it was false in the direction that matters — it failed a covenant the case clears.
 *
 * Note what else was wrong with it: the covenant was never cited at all. The prose said
 * "against the covenant" and the reader never saw 1.30x, so there was nothing on the page
 * to check the claim against. So both sides of a comparison are refs here. A threshold the
 * agent supplies as a number is as unfounded as any other invented figure, and a threshold
 * it does not show at all cannot be argued with.
 *
 * `claim` is what the agent believes. It is verified and then thrown away: the word the
 * reader sees is computed from the two resolved figures. Keeping the claim is the whole
 * mechanism — without it a model that believes "below" would write "below" in the
 * surrounding prose while the renderer printed "above", and the statement would contradict
 * itself quietly. With it, the belief is refused and the agent writes the sentence again.
 */
export interface Comparison {
  /** The figure being judged. */
  value: ValueRef;
  /** What it is judged against — a ref, so the threshold is sourced and on the page. */
  against: ValueRef;
  /** Which way the agent believes it falls. Checked, never printed. */
  claim: Relation;
  /** What the threshold is called, e.g. "the covenant". Prose, so it is linted. */
  label?: string;
}

export type Fragment = { text: string } | { ref: ValueRef } | { compare: Comparison };

/**
 * Digit-bearing tokens that are identifiers rather than measurements.
 *
 * Derived from the redundancy tables rather than typed out here, so adding a topology
 * cannot leave the lint rejecting a term the product itself uses. "N+1" is the name of an
 * arrangement; "4N/3" is not four-thirds of anything a reader would act on.
 *
 * Tier labels need no entry: they are written in roman numerals, which carry no digits.
 */
export const ALLOWED_TOKENS: readonly string[] = Object.freeze(
  [
    ...Object.keys(ELECTRICAL_REDUNDANCY),
    ...Object.keys(MECHANICAL_REDUNDANCY),
  ]
    .filter((key) => /\d/.test(key))
    .filter((key, i, all) => all.indexOf(key) === i)
    // Longest first, so "2(N+1)" is consumed before "2N" can match part of it.
    .sort((a, b) => b.length - a.length),
);

/** Strips the allowed identifiers, leaving only digits that claim to be quantities. */
function withoutAllowedTokens(text: string): string {
  let rest = text;
  for (const token of ALLOWED_TOKENS) {
    rest = rest.split(token).join(' ');
  }
  return rest;
}

export interface LintFinding {
  index: number;
  text: string;
  offending: string;
  /**
   * What sort of unfounded claim this is: a quantity written out, or a relation asserted.
   *
   * Carried so the message handed back can say which rule was broken. Four call sites word
   * the refusal as "carries the figure", and a relation finding reported through those would
   * have told the agent its covenant comparison was a number.
   */
  kind: 'figure' | 'relation';
}

/**
 * Nouns a threshold goes by. A relation stated against one of these is a claim about
 * whether the case passes something, which is the claim worth checking.
 */
const THRESHOLD_NOUN = '(?:covenant|hurdle|threshold|minimum|maximum|floor|ceiling|target|limit|bar|requirement)';

/**
 * Prose that asserts a relation, which must be a `compare` fragment instead.
 *
 * Phrases, not words, and deliberately so. The digit rule can be absolute because a digit
 * is never anything but a quantity; a preposition is not like that. "The average over the
 * debt life" is not a comparison, and a rule that banned "over" would refuse the sentence
 * the engine actually needs to write. So each pattern needs either a threshold noun beside
 * the direction, or a verb that cannot mean anything but a comparison.
 *
 * `pass` and `fail` are deliberately absent: the prompt requires the agent to say what a
 * failing design check means for its answer, and a rule that forbade the word would set the
 * two instructions against each other.
 *
 * This is a push onto the checked path, not a seal. A determined paraphrase still gets a
 * relation into prose, and nothing short of a judge would catch that — see the limits noted
 * in docs/harness.md.
 */
export const RELATION_PHRASES: readonly RegExp[] = Object.freeze([
  // A direction stated against a named threshold.
  new RegExp(`\\b(?:above|below|under|over|within|beneath|beyond|outside|inside)\\s+(?:the\\s+|its\\s+|a\\s+|this\\s+)?${THRESHOLD_NOUN}\\b`, 'gi'),
  // Meeting or missing a named threshold.
  new RegExp(`\\b(?:meets?|met|meeting|clears?|cleared|clearing|misses?|missed|missing|hits?|hit)\\s+(?:the\\s+|its\\s+|this\\s+)?${THRESHOLD_NOUN}\\b`, 'gi'),
  // A verb of position plus a direction, with the threshold left to a pronoun. This is the
  // exact shape that shipped: "which also sits below it".
  /\b(?:sits?|sat|sitting|falls?|fell|falling|lands?|landed|comes?|came|runs?|ran)\s+(?:just\s+|well\s+|a little\s+)?(?:above|below|under|over)\b/gi,
  // Inherently comparative, whatever the object.
  /\bexceed(?:s|ed|ing)?\b/gi,
  /\bbreach(?:es|ed|ing)?\b/gi,
  /\bfalls?\s+short\b/gi,
  /\bshort\s+of\b/gi,
  /\b(?:higher|lower|greater|less|more|fewer)\s+than\b/gi,
  /\bat\s+(?:least|most)\b/gi,
  /*
   * Proximity, which is a relation with the direction left out.
   *
   * Added 2026-10-23 after reading what the model actually writes. A live run produced "It
   * looks close to the test, but the covenant applies to the minimum" — a claim about the
   * distance between two figures, made in prose, where the engine can compute it exactly.
   * "Roughly" and "about" are on this list for the reason CLAUDE.md already gives for
   * refusing them in a basis: they are not a quantity, and the quantity is available.
   *
   * VERDICTS ARE DELIBERATELY NOT HERE. "Thin", "comfortable", "adequate", "not bankable"
   * all imply a relation too, and all of them are opinions the agent is asked for. A word
   * ban on those would stop it answering the question it exists to answer, and the control
   * for an opinion is the failing-check list that travels with the conclusion, not a regex.
   * The distinction drawn here is between a claim about two numbers, which is checkable,
   * and a judgement about a case, which is not.
   */
  /\bclose\s+to\b/gi,
  /\bin\s+line\s+with\b/gi,
  /\bon\s+a\s+par\s+with\b/gi,
  /\babout\s+the\s+same\b/gi,
  /\b(?:comparable|similar)\s+to\b/gi,
  /\broughly\b/gi,
  /\bapproximately\b/gi,
]);

/** Relation-asserting phrases in a piece of prose. */
function relationsIn(text: string): string[] {
  const found: string[] = [];
  for (const pattern of RELATION_PHRASES) {
    found.push(...(text.match(pattern) ?? []));
  }
  return found;
}

/**
 * Numbers written as words, which the first live run showed the model reaching for the
 * moment the digit lint refused it: "120" was rejected at one step and "year-ten exit"
 * accepted three steps later. A quantity is a quantity however it is spelt.
 *
 * Left out on purpose, and the reason for each: "one" (a pronoun far more often than a
 * count), "first" and "second" (idiom: a second look, the first stabilised year), and the
 * fractions "half" and "quarter" (the same idiom problem, and they name a share rather than
 * a figure). Everything from two upward, and every ordinal from third upward, is a figure
 * the engine can supply as a reference.
 */
export const NUMBER_WORDS: readonly string[] = Object.freeze([
  'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen',
  'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety',
  'hundred', 'thousand', 'million', 'billion', 'dozen', 'double', 'triple',
  'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth',
  'eleventh', 'twelfth', 'twentieth', 'thirtieth', 'fortieth', 'fiftieth', 'hundredth',
]);

/*
 * The optional `s` matters: `\bdouble\b` does not match "doubles", because the trailing
 * letter is a word character and the boundary is not there. So "that doubles the plant"
 * passed a gate written to stop exactly that sentence, in conclusions as well as here.
 * Found by a test of the intake turn, 2026-10-22.
 */
const NUMBER_WORD = new RegExp(`\\b(${NUMBER_WORDS.join('|')})s?\\b`, 'gi');

/**
 * Every digit in a text fragment is a finding, and so is every number written as a word.
 *
 * There is no allowance for years, counts, or "about 20" — all of those are quantities a
 * reader may act on, and all of them are available from the engine as references. A rule
 * with exceptions for the convenient cases is the rule this is meant to replace.
 */
export function lintFragments(fragments: readonly Fragment[]): LintFinding[] {
  const findings: LintFinding[] = [];
  fragments.forEach((fragment, index) => {
    /*
     * A comparison's label is prose and is linted as prose. It is the one place inside a
     * checked comparison where the agent still chooses words, so it is also the obvious
     * place to smuggle a figure or a second relation into.
     */
    const text = 'text' in fragment ? fragment.text : 'compare' in fragment ? (fragment.compare.label ?? '') : null;
    if (text === null || text === '') return;
    const stripped = withoutAllowedTokens(text);
    const figures = [
      ...(stripped.match(/\d+(?:[.,]\d+)*/g) ?? []),
      ...(stripped.match(NUMBER_WORD) ?? []),
    ];
    if (figures.length) {
      findings.push({ index, text, offending: figures.join(', '), kind: 'figure' });
    }
    const relations = relationsIn(text);
    if (relations.length) {
      findings.push({ index, text, offending: relations.join(', '), kind: 'relation' });
    }
  });
  return findings;
}

/**
 * What a lint finding should be told to whoever wrote it.
 *
 * One wording, because four call sites used to phrase this themselves and all four said
 * "figure". A relation finding reported through those would have told the agent its
 * covenant comparison was a number, which is the sort of message that sends a model round
 * the same loop until the step budget runs out.
 */
export function lintReason(f: LintFinding): string {
  return f.kind === 'figure'
    ? `fragment ${f.index} carries the figure ${f.offending} in prose; every figure must be a ref to a tool result`
    : `fragment ${f.index} asserts a relation in prose (${f.offending}); a comparison must be a compare fragment, so the renderer works out which way it falls`;
}

/** A recorded tool call: what the agent asked for, and what the engine returned. */
export interface RecordedCall {
  id: string;
  tool: string;
  result: unknown;
}

export type Resolution =
  | { ok: true; value: number | null; rendered: string }
  | { ok: false; reason: ResolutionFailure; detail: string };

export type ResolutionFailure =
  | 'unknown_call'
  | 'missing_path'
  | 'not_a_number';

function walk(root: unknown, path: string): { found: boolean; value: unknown } {
  let node: unknown = root;
  for (const key of path.split('.')) {
    if (node === null || typeof node !== 'object' || !(key in (node as object))) {
      return { found: false, value: undefined };
    }
    node = (node as Record<string, unknown>)[key];
  }
  return { found: true, value: node };
}

/**
 * How a figure of each format is written, and the only place it is decided.
 *
 * Exported because the approval gate shows a figure too — what a parked change would do to
 * the headlines — and a second table rendering the same union would be the copy that drifts.
 * A reader comparing a diff against a conclusion has to see one number written one way.
 */
export const FORMATTERS: Record<RefFormat, (v: number) => string> = {
  number: (v) => v.toLocaleString('en-US', { maximumFractionDigits: 2 }),
  integer: (v) => Math.round(v).toLocaleString('en-US'),
  percent: (v) => `${v.toFixed(2)}%`,
  /*
   * Whole dollars, except below a dollar, where whole dollars is a lie. The live run of
   * 2026-10-18 cited the blended energy cost with this format and said "$0 per kWh" for
   * $0.0985: a non-zero figure rounded to nothing is the absent-input-as-zero defect by
   * another route. A unit price belongs under `usdPerUnit`; when the model picks `usd`
   * anyway, the four decimals are kept rather than the figure being rounded away.
   */
  usd: (v) => (v !== 0 && Math.abs(v) < 1 ? `$${v.toFixed(4)}` : `$${Math.round(v).toLocaleString('en-US')}`),
  ratio: (v) => `${v.toFixed(2)}×`,
  mw: (v) => `${v.toFixed(1)} MW`,
  kw: (v) => `${Math.round(v).toLocaleString('en-US')} kW`,
  years: (v) => `${v.toFixed(1)} years`,
  usdPerUnit: (v) => `$${v.toFixed(4)}`,
};

/**
 * Dereference one figure.
 *
 * A path that resolves to null is not a failure: null is the engine's answer for a
 * quantity it cannot work out, and it must reach the reader as "unknown" rather than as
 * zero or as a broken reference. A path that resolves to nothing at all is a failure,
 * because that means the agent referred to a figure that was never computed.
 */
/**
 * The recorded call a reference names.
 *
 * By id first. Then by tool name, meaning that tool's most recent result, and "latest" for
 * the most recent call of any tool. The second and third forms exist because of what the
 * first live run showed: in three of five runs the model wrote `run_model`, `latest` and a
 * step number as the call, said plainly that it could not read the tool-use ids, and
 * finished without the one figure it had been asked for. An id is a token the model has
 * to copy out of its own earlier turn; a tool name is something it knows it called. Both
 * resolve to a result the engine actually produced, which is the only property the gate
 * needs.
 */
export function findCall(name: string, calls: readonly RecordedCall[]): RecordedCall | undefined {
  const byId = calls.find((c) => c.id === name);
  if (byId) return byId;
  if (name === 'latest') return calls[calls.length - 1];
  for (let i = calls.length - 1; i >= 0; i -= 1) {
    if (calls[i].tool === name) return calls[i];
  }
  return undefined;
}

export function resolveRef(ref: ValueRef, calls: readonly RecordedCall[]): Resolution {
  const call = findCall(ref.call, calls);
  if (!call) {
    return { ok: false, reason: 'unknown_call', detail: `No recorded call ${ref.call}.` };
  }
  const { found, value } = walk(call.result, ref.path);
  if (!found) {
    return {
      ok: false,
      reason: 'missing_path',
      detail: `Call ${ref.call} (${call.tool}) has no ${ref.path}.`,
    };
  }
  if (value === null) {
    return { ok: true, value: null, rendered: 'unknown' };
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return {
      ok: false,
      reason: 'not_a_number',
      detail: `${ref.path} on call ${ref.call} is ${typeof value}, not a finite number.`,
    };
  }
  const rendered = FORMATTERS[ref.format ?? 'number'](value);
  return { ok: true, value, rendered: ref.unit ? `${rendered} ${ref.unit}` : rendered };
}

/** A comparison whose claimed direction is not the one the figures are in. */
export interface WrongVerdict {
  index: number;
  claimed: Relation;
  detail: string;
}

export type RenderResult =
  | { ok: true; text: string }
  | {
      ok: false;
      lint: LintFinding[];
      unresolved: Array<{ ref: ValueRef; detail: string }>;
      wrong: WrongVerdict[];
    };

/**
 * How close counts as level.
 *
 * Relative, and the same 1e-9 the harness grader uses for a cited figure, for the same
 * reason: it absorbs a JSON round-trip through the run store and nothing else. It is not a
 * modelling tolerance, and a cover ratio a hair under its covenant is under it — rounding
 * that to "level with" would be the renderer taking a view.
 */
const LEVEL_WITHIN = 1e-9;

function relationOf(value: number, against: number): Relation {
  const scale = Math.max(Math.abs(value), Math.abs(against), 1);
  if (Math.abs(value - against) <= LEVEL_WITHIN * scale) return 'at';
  return value > against ? 'above' : 'below';
}

/** The word the reader sees. Computed from the figures; never supplied by the agent. */
const RELATION_WORD: Record<Relation, string> = {
  above: 'above',
  below: 'below',
  at: 'level with',
};

/**
 * Render a statement, or refuse to.
 *
 * Fails closed on both counts: a text fragment carrying a digit, and a reference that does
 * not resolve. Neither is rendered partially, because a statement that is nine-tenths
 * sourced reads exactly like one that is entirely sourced.
 */
export function renderStatement(
  fragments: readonly Fragment[],
  calls: readonly RecordedCall[],
): RenderResult {
  const lint = lintFragments(fragments);
  const unresolved: Array<{ ref: ValueRef; detail: string }> = [];
  const wrong: WrongVerdict[] = [];
  const parts: string[] = [];

  fragments.forEach((fragment, index) => {
    if ('text' in fragment) {
      parts.push(fragment.text);
      return;
    }
    if ('ref' in fragment) {
      const resolution = resolveRef(fragment.ref, calls);
      if (!resolution.ok) {
        unresolved.push({ ref: fragment.ref, detail: resolution.detail });
        return;
      }
      parts.push(resolution.rendered);
      return;
    }

    const { value, against, claim, label } = fragment.compare;
    const left = resolveRef(value, calls);
    const right = resolveRef(against, calls);
    if (!left.ok) unresolved.push({ ref: value, detail: left.detail });
    if (!right.ok) unresolved.push({ ref: against, detail: right.detail });
    if (!left.ok || !right.ok) return;
    /*
     * An unknown is not a zero and cannot be on either side of a comparison. A figure the
     * engine returned as null means the quantity was not measured, and "not measured" is
     * above nothing and below nothing.
     */
    if (left.value === null || right.value === null) {
      wrong.push({
        index,
        claimed: claim,
        detail: `${left.value === null ? value.path : against.path} is unknown, so nothing can be said about which side of it the other figure falls.`,
      });
      return;
    }
    const truth = relationOf(left.value, right.value);
    if (truth !== claim) {
      wrong.push({
        index,
        claimed: claim,
        detail: `${value.path} (${left.rendered}) is ${truth} ${against.path} (${right.rendered}), not ${claim}.`,
      });
      return;
    }
    const of = label ? `${RELATION_WORD[truth]} ${label} of ` : `${RELATION_WORD[truth]} `;
    parts.push(`${left.rendered}, ${of}${right.rendered}`);
  });

  if (lint.length || unresolved.length || wrong.length) return { ok: false, lint, unresolved, wrong };
  return { ok: true, text: parts.join('') };
}
