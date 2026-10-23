/**
 * Evaluate an Excel formula against the indexed workbook.
 *
 * This is the one place Rodge computes a figure the engine did not: the owner's decision
 * (2026-10-18) that the workbook may be interrogated in any way required, including
 * arithmetic across cells. What keeps it auditable is that nothing here is free-floating:
 * every cell a formula reads comes from the index of the built workbook, is returned with
 * the result, and the formula itself is returned with it — so a figure Rodge computes is
 * "this formula over these cells", checkable in the file by a reviewer.
 *
 * The evaluator is fast-formula-parser (MIT). It ships without the finance functions
 * this model is made of, so IRR, NPV, XIRR, XNPV, PMT, PV and FV are defined below from
 * their definitions, each with the formula in a comment. A cell the workbook does not
 * cache reads as blank and is listed as such; a function it does not know is an error,
 * never a guess.
 */
import FormulaParser from 'fast-formula-parser';
import { colNumber, type IndexedCell, type WorkbookIndex } from './index.js';

/*
 * The package's real shape, resolved when first used rather than when this module loads.
 *
 * It is CommonJS, so under native ESM only its default export is statically known and both
 * the constructor and the error sentinels have to be read off that export rather than
 * imported by name. How a runtime presents `module.exports` to a default import varies:
 * the export itself, or an object with the export under `default`. Either is handled here.
 *
 * It is resolved lazily because reading it eagerly is what took `/api/agent/*` down for two
 * days. The old line did this property access at module scope; in the serverless runtime
 * the access threw while the module was being evaluated, so the function died before a
 * handler existed to report anything and every request returned a 500 with nothing behind
 * it. Bisected to this line on 2026-10-23, over nine deployments, after ruling out both
 * packages loaded bare and both loaded together.
 *
 * Deferring the read does not make a wrong shape right. It moves the failure inside a
 * function call, where it is one formula returning an error — which is what this file
 * already promises a caller — instead of a route that cannot start.
 */
interface ParserShape {
  default?: unknown;
  FormulaError?: { VALUE?: unknown; NUM?: unknown };
}
const shape = (): ParserShape => {
  const m = FormulaParser as unknown as ParserShape;
  return (m?.default ?? m) as ParserShape;
};

/** The constructor, however the runtime chose to present it. */
const parserCtor = (): typeof FormulaParser => shape() as unknown as typeof FormulaParser;

/*
 * The sentinels the parser recognises as Excel errors, behind getters so the read happens
 * at the throw site. The fallback is a plain Error rather than a guessed value: an absent
 * sentinel is a packaging problem a reader needs to see named, not one to paper over.
 */
const FormulaError = {
  get VALUE(): unknown {
    return shape().FormulaError?.VALUE ?? new Error('fast-formula-parser did not expose FormulaError.VALUE');
  },
  get NUM(): unknown {
    return shape().FormulaError?.NUM ?? new Error('fast-formula-parser did not expose FormulaError.NUM');
  },
};

export interface ReadCell {
  ref: string;
  label: string | null;
  header: string | null;
  value: number | string | null;
}

export interface Evaluation {
  formula: string;
  /** The result, or null on an error. A string is a text or an Excel error code. */
  value: number | string | boolean | null;
  error: string | null;
  /** Every cell the formula read, in order, so the result can be checked by hand. */
  read: ReadCell[];
  /** Cells read that carry no cached value. A result that read one is not to be trusted. */
  uncached: string[];
}

const colLetter = (n: number) => {
  let s = '';
  while (n > 0) {
    s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
};

const num = (v: unknown): number => {
  // The parser hands a custom function {value, isArray, isRangeRef, isCellRef}; a 1×1 range is [[x]].
  if (v && typeof v === 'object' && 'value' in (v as object)) return num((v as { value: unknown }).value);
  if (Array.isArray(v)) return v.length === 1 && Array.isArray(v[0]) && v[0].length === 1 ? num(v[0][0]) : (() => { throw FormulaError.VALUE; })();
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v === null || v === undefined || v === '') return 0;
  const n = Number(v);
  if (!Number.isFinite(n)) throw FormulaError.VALUE;
  return n;
};

const flat = (args: unknown[]): number[] => {
  const out: number[] = [];
  const walk = (a: unknown) => {
    if (Array.isArray(a)) a.forEach(walk);
    else if (a && typeof a === 'object' && 'value' in (a as object)) walk((a as { value: unknown }).value);
    else if (typeof a === 'number') out.push(a);
    else if (typeof a === 'string' && a.trim() !== '' && Number.isFinite(Number(a))) out.push(Number(a));
  };
  args.forEach(walk);
  return out;
};

/** NPV(rate, v1..vn) = Σ v_t / (1+rate)^t, t from 1 — Excel's convention, first flow discounted one period. */
function npv(rate: number, flows: number[]): number {
  return flows.reduce((acc, v, t) => acc + v / Math.pow(1 + rate, t + 1), 0);
}

/**
 * IRR: the rate r with Σ v_t / (1+r)^t = 0, t from 0. Newton from the guess, bisection
 * when Newton leaves (-1, ∞) or stalls — the same two-stage search a spreadsheet uses.
 */
function irr(flows: number[], guess = 0.1): number {
  const f = (r: number) => flows.reduce((acc, v, t) => acc + v / Math.pow(1 + r, t), 0);
  const df = (r: number) => flows.reduce((acc, v, t) => acc - (t * v) / Math.pow(1 + r, t + 1), 0);
  let r = guess;
  for (let i = 0; i < 50; i += 1) {
    const y = f(r);
    const d = df(r);
    if (!Number.isFinite(d) || d === 0) break;
    const next = r - y / d;
    if (next <= -1 || !Number.isFinite(next)) break;
    if (Math.abs(next - r) < 1e-10) return next;
    r = next;
  }
  let lo = -0.9999;
  let hi = 10;
  if (f(lo) * f(hi) > 0) throw FormulaError.NUM;
  for (let i = 0; i < 200; i += 1) {
    const mid = (lo + hi) / 2;
    if (f(lo) * f(mid) <= 0) hi = mid;
    else lo = mid;
    if (hi - lo < 1e-12) break;
  }
  return (lo + hi) / 2;
}

const DAY = 86_400_000;
/** Excel serial day → ms since epoch; serial 25569 is 1970-01-01. */
const fromSerial = (serial: number) => (serial - 25569) * DAY;

/** XNPV(rate, values, dates) = Σ v_i / (1+rate)^((d_i − d_0)/365). */
function xnpv(rate: number, values: number[], dates: number[]): number {
  if (values.length !== dates.length || values.length === 0) throw FormulaError.NUM;
  const d0 = fromSerial(dates[0]);
  return values.reduce((acc, v, i) => acc + v / Math.pow(1 + rate, (fromSerial(dates[i]) - d0) / DAY / 365), 0);
}

function xirr(values: number[], dates: number[], guess = 0.1): number {
  const f = (r: number) => xnpv(r, values, dates);
  let lo = -0.9999;
  let hi = 10;
  let r = guess;
  for (let i = 0; i < 50; i += 1) {
    const y = f(r);
    const h = 1e-6;
    const d = (f(r + h) - y) / h;
    if (!Number.isFinite(d) || d === 0) break;
    const next = r - y / d;
    if (next <= -1 || !Number.isFinite(next)) break;
    if (Math.abs(next - r) < 1e-10) return next;
    r = next;
  }
  if (f(lo) * f(hi) > 0) throw FormulaError.NUM;
  for (let i = 0; i < 200; i += 1) {
    const mid = (lo + hi) / 2;
    if (f(lo) * f(mid) <= 0) hi = mid;
    else lo = mid;
    if (hi - lo < 1e-12) break;
  }
  return (lo + hi) / 2;
}

/** PV of an annuity: pv = −(fv + pmt·(1+rate·type)·((1+rate)^n − 1)/rate) / (1+rate)^n; rate 0 → −(fv + pmt·n). */
function pv(rate: number, n: number, pmt: number, fv = 0, type = 0): number {
  if (rate === 0) return -(fv + pmt * n);
  const g = Math.pow(1 + rate, n);
  return -(fv + (pmt * (1 + rate * type) * (g - 1)) / rate) / g;
}

/** FV: fv = −(pv·(1+rate)^n + pmt·(1+rate·type)·((1+rate)^n − 1)/rate). */
function fv(rate: number, n: number, pmt: number, pvAmount = 0, type = 0): number {
  if (rate === 0) return -(pvAmount + pmt * n);
  const g = Math.pow(1 + rate, n);
  return -(pvAmount * g + (pmt * (1 + rate * type) * (g - 1)) / rate);
}

/** PMT: pmt = −(pv·(1+rate)^n + fv) · rate / ((1+rate·type)·((1+rate)^n − 1)). */
function pmt(rate: number, n: number, pvAmount: number, fvAmount = 0, type = 0): number {
  if (rate === 0) return -(pvAmount + fvAmount) / n;
  const g = Math.pow(1 + rate, n);
  return (-(pvAmount * g + fvAmount) * rate) / ((1 + rate * type) * (g - 1));
}

/**
 * Evaluate one formula. `sheet` is the sheet an unqualified reference is read on;
 * default Returns, where the headline figures live.
 */
export function evaluateFormula(index: WorkbookIndex, formula: string, sheet = 'Returns'): Evaluation {
  const text = formula.trim().replace(/^=/, '');
  const read: ReadCell[] = [];
  const uncached: string[] = [];
  const seen = new Set<string>();
  const look = (s: string, row: number, col: number): number | string | null => {
    const ref = `${s}!${colLetter(col)}${row}`;
    const cell: IndexedCell | undefined = index.byRef.get(ref);
    const value = cell ? cell.value : null;
    if (!seen.has(ref)) {
      seen.add(ref);
      if (read.length < 400) read.push({ ref, label: cell?.label ?? null, header: cell?.header ?? null, value });
      if (cell && cell.formula && cell.value === null) uncached.push(ref);
    }
    return value;
  };
  const Parser = parserCtor();
  const parser = new Parser({
    functions: {
      // The parser declares these but does not implement them.
      MAX: (...a: unknown[]) => { const v = flat(a); return v.length ? Math.max(...v) : 0; },
      MIN: (...a: unknown[]) => { const v = flat(a); return v.length ? Math.min(...v) : 0; },
      LARGE: (a: unknown, k: unknown) => { const v = flat([a]).sort((x, y) => y - x); const i = num(k) - 1; if (i < 0 || i >= v.length) throw FormulaError.NUM; return v[i]; },
      SMALL: (a: unknown, k: unknown) => { const v = flat([a]).sort((x, y) => x - y); const i = num(k) - 1; if (i < 0 || i >= v.length) throw FormulaError.NUM; return v[i]; },
      NPV: (rate: unknown, ...rest: unknown[]) => npv(num(rate), flat(rest)),
      IRR: (values: unknown, guess?: unknown) => irr(flat([values]), guess === undefined ? 0.1 : num(guess)),
      XNPV: (rate: unknown, values: unknown, dates: unknown) => xnpv(num(rate), flat([values]), flat([dates])),
      XIRR: (values: unknown, dates: unknown, guess?: unknown) => xirr(flat([values]), flat([dates]), guess === undefined ? 0.1 : num(guess)),
      PV: (rate: unknown, n: unknown, p: unknown, f?: unknown, t?: unknown) => pv(num(rate), num(n), num(p), f === undefined ? 0 : num(f), t === undefined ? 0 : num(t)),
      FV: (rate: unknown, n: unknown, p: unknown, v?: unknown, t?: unknown) => fv(num(rate), num(n), num(p), v === undefined ? 0 : num(v), t === undefined ? 0 : num(t)),
      PMT: (rate: unknown, n: unknown, v: unknown, f?: unknown, t?: unknown) => pmt(num(rate), num(n), num(v), f === undefined ? 0 : num(f), t === undefined ? 0 : num(t)),
    },
    onCell: ({ sheet: s, row, col }: { sheet: string; row: number; col: number }) => look(s, row, col),
    onRange: ({ sheet: s, from, to }: { sheet: string; from: { row: number; col: number }; to: { row: number; col: number } }) => {
      const out: Array<Array<number | string | null>> = [];
      const rows = Math.min(to.row, from.row + 2000);
      const cols = Math.min(to.col, from.col + 200);
      for (let r = from.row; r <= rows; r += 1) {
        const line: Array<number | string | null> = [];
        for (let c = from.col; c <= cols; c += 1) line.push(look(s, r, c));
        out.push(line);
      }
      return out;
    },
  });
  try {
    const value = parser.parse(text, { sheet, row: 1, col: 1 }) as unknown;
    if (value && typeof value === 'object' && '_error' in (value as object)) {
      return { formula: text, value: null, error: String((value as { _error: string })._error), read, uncached };
    }
    if (typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean') return { formula: text, value, error: null, read, uncached };
    if (Array.isArray(value)) return { formula: text, value: null, error: 'The formula returns a range, not one value. Wrap it in SUM, AVERAGE, INDEX or similar.', read, uncached };
    return { formula: text, value: null, error: 'The formula returned nothing.', read, uncached };
  } catch (e) {
    const err = e as { _error?: string; message?: string };
    return { formula: text, value: null, error: err._error ?? err.message ?? String(e), read, uncached };
  }
}

/** `colNumber` re-exported for callers that build references from letters. */
export { colNumber };
