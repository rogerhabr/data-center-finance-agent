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
import { ELECTRICAL_REDUNDANCY, MECHANICAL_REDUNDANCY } from '../engine/reference';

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
 * Every digit in a text fragment is a finding.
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
    const digits = stripped.match(/\d+(?:[.,]\d+)*/g);
    if (digits) {
      findings.push({ index, text: fragment.text, offending: digits.join(', ') });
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
  usd: (v) => `$${Math.round(v).toLocaleString('en-US')}`,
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
export function resolveRef(ref: ValueRef, calls: readonly RecordedCall[]): Resolution {
  const call = calls.find((c) => c.id === ref.call);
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
