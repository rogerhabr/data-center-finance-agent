/**
 * The agent on the workbook: where a figure sits, what computes it, and what that reads.
 *
 * Answered from the index of the workbook the app would download (src/excel/index.ts),
 * never from a model. Every sentence here is composed from a row label, a unit, a cached
 * value and a formula the file carries, so the answer to "how is the equity IRR worked
 * out" is the formula a reviewer would find in the cell, read out with the rows it
 * references named — and the same formula LibreOffice recalculates in the parity harness.
 * A figure that is not in the workbook is said to be not in it; nothing is derived here.
 *
 * Pure. The caller builds the index; this only reads it.
 */
import { derive, findRows, formulaInWords, referencesOf, tokens, type Derivation, type IndexedCell, type RowHit, type WorkbookIndex } from '../excel/index.js';
import type { ModelInputs } from '../engine/types.js';

/** The sentence is about the workbook, a formula, or how a figure is arrived at. */
export const ASKS_WORKBOOK =
  /\b(workbook|spreadsheet|excel|sheets?|cells?|rows?|formulae?|formulas|derivation|derived?|computed?|calculat(?:ed|ion|e)|worked out|built up|feeds into|depends on|made up of|come from|comes from)\b/i;

/** Which sheets there are, and what each holds. */
const ASKS_SHEETS = /\b(which|what|list|how many)\b[^.]*\bsheets\b|\bdescribe the (workbook|spreadsheet)\b|\bwhat('s| is) in the (workbook|spreadsheet)\b/i;

/** Where a figure sits. */
const ASKS_WHERE = /\b(where|which (sheet|cell|row)|what (sheet|cell|row))\b/i;

/** How a figure is arrived at. */
const ASKS_HOW = /\b(how|why|formulae?|formulas|derivation|derived?|computed?|calculat(?:ed|ion|e)|worked out|built up|feeds into|depends on|made up of|comes? from)\b/i;

/** A question for a figure: "what is the CFADS in year six", "how much is the IDC". Tried on the workbook before any model. */
export function asksValue(said: string): boolean {
  return /^\s*(what(?:'s| is| are| was| were)|how (?:much|many|big|high|low)|give me|show me|tell me)\b/i.test(said) && !/\?.*\?/.test(said);
}

export function asksWorkbook(said: string): boolean {
  return ASKS_WORKBOOK.test(said) || /\b(how|why) (is|are|does|do|was|were) .+ (computed|calculated|derived|worked out|built|arrived at|obtained)\b/i.test(said);
}

/* ------------------------------------------------------------------ rendering */

function fmt(value: number | string | null, unit: string | null, numFmt: string | null = null): string {
  if (value === null) return 'not cached in the file, it recalculates when the workbook opens';
  if (typeof value === 'string') return value;
  const u = (unit ?? '').toLowerCase();
  // Excel's own percent format (a bare %) multiplies by a hundred on display, so the
  // stored figure is a fraction. The writer's '0.00"%"' is a literal sign on a figure
  // already in points, and is left alone.
  if (numFmt && /%/.test(numFmt.replace(/"[^"]*"/g, ''))) return `${(value * 100).toFixed(2)}%`;
  if (u === 'fraction') return value.toFixed(4);
  if (u === 'usd' || u.startsWith('usd') && !u.includes('/')) return `${value < 0 ? '-' : ''}$${Math.abs(Math.round(value)).toLocaleString('en-US')}`;
  if (u.startsWith('usd/')) return `$${value.toFixed(u.includes('kwh') ? 4 : 2)} ${unit}`;
  if (u === '%' || u.endsWith('%') || u.startsWith('%')) return `${value.toFixed(2)}%`;
  if (u === 'x') return `${value.toFixed(2)}×`;
  if (u === 'mw' || u === 'kw') return `${value.toLocaleString('en-US', { maximumFractionDigits: 2 })} ${unit}`;
  if (u === 'mwh' || u === 'kwh' || u === 'm3') return `${Math.round(value).toLocaleString('en-US')} ${unit}`;
  if (Number.isInteger(value)) return `${value.toLocaleString('en-US')}${unit ? ` ${unit}` : ''}`;
  return `${value.toLocaleString('en-US', { maximumFractionDigits: 4 })}${unit ? ` ${unit}` : ''}`;
}

/** A nested IRR/IFERROR chain is one idea; say the idea rather than the chain. */
function compact(words: string | null, formula: string | null): string | null {
  if (!words) return null;
  if (words.length <= 260) return words;
  const fn = formula?.match(/^([A-Z]+)\(/)?.[1];
  const reads = [...new Set([...words.matchAll(/\[([^\]]+)\]/g)].map((m) => m[1]))];
  const over = reads.length ? ` over ${reads.map((r) => `[${r}]`).join(', ')}` : '';
  const irr = /\bIRR\(/.test(words) ? 'IRR' : fn ?? 'a formula';
  return `${irr}${over}, with the long form in the cell`;
}

function where(cell: IndexedCell): string {
  return `${cell.sheet} sheet, cell ${cell.address}`;
}

function labelOf(cell: IndexedCell): string {
  return cell.label ?? `${cell.sheet} ${cell.address}`;
}

/**
 * The cell a quoting cell quotes. The Cover and Scenarios sheets restate figures with a
 * one-reference formula (`=Returns!C34`); the derivation a person wants is the quoted
 * cell's, so the lookup follows the reference when that is all the formula is.
 */
export function through(index: WorkbookIndex, cell: IndexedCell): IndexedCell {
  let c = cell;
  for (let hop = 0; hop < 3 && c.formula; hop += 1) {
    const refs = referencesOf(c.formula, c.sheet);
    const lone = refs.length === 1 && !refs[0].toCol && /^(?:'[^']+'|[A-Za-z]+)?!?\$?[A-Z]{1,3}\$?\d+$/.test(c.formula.trim());
    if (!lone) break;
    const next = index.byRef.get(`${refs[0].sheet}!${String.fromCharCode(64 + refs[0].col)}${refs[0].row}`);
    if (!next || next === c) break;
    c = next;
  }
  return c;
}

/** The column a question names: "year 5", "in year three" is not read; digits only. */
export function yearIn(said: string): number | null {
  const m = said.match(/\byear (\d{1,2})\b/i);
  return m ? Number(m[1]) : null;
}

/** The cell on a row that a question is about: the named year, else the default year, else the scalar. */
export function cellFor(hit: RowHit, year: number | null, defaultYear: number): IndexedCell {
  const series = hit.cells.filter((c) => c.header?.startsWith('year '));
  if (series.length === 0) return hit.cells[0];
  const want = year ?? defaultYear;
  return series.find((c) => c.header === `year ${want}`) ?? series[series.length - 1];
}

/** How an input on the case came to hold its value, from the case's own ledger. */
function basisOf(inputs: ModelInputs | undefined, cell: IndexedCell): string | null {
  if (!inputs || cell.sheet !== 'Inputs') return null;
  const entries = inputs.ledger?.entries ?? {};
  // The ledger is keyed by dotted path; the Inputs sheet carries labels. Match on the
  // value: the one input whose stored figure is this cell's and whose label words agree.
  const lt = tokens(cell.label ?? '');
  for (const [path, entry] of Object.entries(entries)) {
    const [section, key] = path.split('.');
    const v = (inputs as unknown as Record<string, Record<string, unknown>>)[section]?.[key];
    if (typeof v !== 'number' || v !== cell.value) continue;
    const kt = tokens(key.replace(/([A-Z])/g, ' $1'));
    if (kt.some((w) => lt.includes(w))) return `${entry.basis}: ${entry.source}`;
  }
  return null;
}

function line(d: Derivation, inputs: ModelInputs | undefined, depth: number): string[] {
  const c = d.cell;
  const out: string[] = [];
  const value = fmt(c.value, c.unit, c.numFmt);
  const head = c.header ? ` in ${c.header}` : '';
  if (!c.formula) {
    const basis = basisOf(inputs, c);
    out.push(`${labelOf(c)}${head} is ${value}, an input on the ${where(c)}${basis ? ` (${basis})` : c.sheet === 'Inputs' ? ' (no basis recorded on this case)' : ', written as a value'}.`);
    return out;
  }
  out.push(`${labelOf(c)}${head} is ${value}, on the ${where(c)}. It is computed as ${compact(d.inWords, c.formula)}.`);
  if (depth > 0 && d.reads.length) {
    for (const r of d.reads.slice(0, 6)) out.push(...line(r, inputs, depth - 1).map((s) => `  ${s}`));
    if (d.reads.length > 6) out.push(`  and ${d.reads.length - 6} more rows it reads.`);
  }
  return out;
}

export interface WorkbookAnswer {
  text: string;
  /** What the answer is about, for a test or a log. */
  kind: 'sheets' | 'where' | 'derive' | 'value' | 'none';
  hit: RowHit | null;
}

/**
 * The answer to a workbook question, from the index alone.
 *
 * `defaultYear` is the column read when the question names none: the caller passes the
 * first stabilised year, which is the year a reader quotes.
 */
export function answerWorkbook(index: WorkbookIndex, said: string, opts: { inputs?: ModelInputs; defaultYear: number; depth?: number }): WorkbookAnswer {
  const depth = opts.depth ?? 1;
  if (ASKS_SHEETS.test(said)) {
    const text = `The workbook has ${index.sheets.length} sheets: ${index.sheets.map((s) => `${s.name}, ${s.description.toLowerCase()}`).join('; ')}.`;
    return { text, kind: 'sheets', hit: null };
  }
  const year = yearIn(said);
  const hits = findRows(index, said, 5);
  const hit = hits[0];
  if (!hit) {
    return { text: 'I could not find a row in the workbook with those words in its label. Name it as the sheet does, or ask which sheets there are.', kind: 'none', hit: null };
  }
  const cell = through(index, cellFor(hit, year, opts.defaultYear));
  if (ASKS_WHERE.test(said) && !ASKS_HOW.test(said)) {
    // The row that computes it is where it is; the sheets that quote it are where it is repeated.
    const home = index.cells.filter((c) => c.sheet === cell.sheet && c.row === cell.row);
    const others = hits.filter((h) => !(h.sheet === cell.sheet && h.row === cell.row) && tokens(h.label).join(' ') === tokens(cell.label ?? '').join(' ')).slice(0, 3);
    const also = others.length ? ` It is repeated on ${others.map((o) => `${o.sheet} row ${o.row}`).join(' and ')}.` : '';
    const span = home.filter((c) => c.header?.startsWith('year ')).length;
    const cols = span ? `, one column per model year from ${home[0].address}` : `, cell ${cell.address}`;
    return { text: `${labelOf(cell)} is on the ${cell.sheet} sheet, row ${cell.row}${cols}${cell.unit ? `, in ${cell.unit}` : ''}.${also}`, kind: 'where', hit };
  }
  if (ASKS_HOW.test(said)) {
    const d = derive(index, cell, depth);
    return { text: line(d, opts.inputs, depth).join('\n'), kind: 'derive', hit };
  }
  const head = cell.header ? ` in ${cell.header}` : '';
  return { text: `${hit.label}${head} is ${fmt(cell.value, cell.unit, cell.numFmt)}, on the ${where(cell)}.`, kind: 'value', hit };
}

export { formulaInWords };
