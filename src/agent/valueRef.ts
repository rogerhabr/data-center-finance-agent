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

export type Fragment = { text: string } | { ref: ValueRef };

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
    if (!('text' in fragment)) return;
    const stripped = withoutAllowedTokens(fragment.text);
    const offending = [
      ...(stripped.match(/\d+(?:[.,]\d+)*/g) ?? []),
      ...(stripped.match(NUMBER_WORD) ?? []),
    ];
    if (offending.length) {
      findings.push({ index, text: fragment.text, offending: offending.join(', ') });
    }
  });
  return findings;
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

const FORMATTERS: Record<RefFormat, (v: number) => string> = {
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

export type RenderResult =
  | { ok: true; text: string }
  | { ok: false; lint: LintFinding[]; unresolved: Array<{ ref: ValueRef; detail: string }> };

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
  const parts: string[] = [];

  for (const fragment of fragments) {
    if ('text' in fragment) {
      parts.push(fragment.text);
      continue;
    }
    const resolution = resolveRef(fragment.ref, calls);
    if (!resolution.ok) {
      unresolved.push({ ref: fragment.ref, detail: resolution.detail });
      continue;
    }
    parts.push(resolution.rendered);
  }

  if (lint.length || unresolved.length) return { ok: false, lint, unresolved };
  return { ok: true, text: parts.join('') };
}
