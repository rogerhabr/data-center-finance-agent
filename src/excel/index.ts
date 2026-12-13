/**
 * An index of the delivered workbook: every cell, with the row it sits on, the column it
 * sits under, the formula that computes it and the value the engine cached in it.
 *
 * This is what the agent answers a question about the workbook from, and what it explains a
 * figure's derivation from. It is read off the workbook the writer actually built, never
 * authored beside it, so it cannot describe a sheet the file does not carry or a formula
 * the file does not use. The formulae are the ones LibreOffice recalculates in the parity
 * harness (scripts/flex-parity), so a derivation read here is one a reviewer can open the
 * file and follow cell by cell.
 *
 * Pure over an ExcelJS workbook: no model, no network. The browser builds the same
 * workbook it downloads and indexes it; the agent's tool does the same on the server.
 */
import type ExcelJS from 'exceljs';
import { SHEET_DESCRIPTIONS, type SheetName } from './sheets.js';

/** The row the schedule sheets and the Monthly sheet head their columns on. */
const HEADER_ROW = 4;

export interface IndexedCell {
  sheet: string;
  /** A1 address without the sheet, e.g. `C12`. */
  address: string;
  row: number;
  col: number;
  /** The row's label, from column A, or null on an unlabelled row. */
  label: string | null;
  /** The row's unit as the sheet states it, or null. */
  unit: string | null;
  /** What the column is: a model year on a schedule, a column heading on Monthly, else null. */
  header: string | null;
  /** The sheet's note beside the row, when it wrote one. */
  note: string | null;
  formula: string | null;
  value: number | string | null;
  /** The cell's number format, so a fraction the sheet shows as a percent is read as one. */
  numFmt: string | null;
}

export interface WorkbookIndex {
  cells: IndexedCell[];
  /** `Sheet!A1` → cell, so a reference in a formula resolves in one lookup. */
  byRef: Map<string, IndexedCell>;
  sheets: Array<{ name: string; description: string; rows: number; formulas: number }>;
}

const refKey = (sheet: string, address: string) => `${sheet}!${address.replace(/\$/g, '')}`;

function colLetter(n: number): string {
  let s = '';
  while (n > 0) {
    s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

export function colNumber(letters: string): number {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}

function asText(v: unknown): string | null {
  if (typeof v === 'string') return v.trim() || null;
  if (v && typeof v === 'object' && 'richText' in v) {
    return (v as { richText: Array<{ text: string }> }).richText.map((r) => r.text).join('').trim() || null;
  }
  return null;
}

function asValue(v: unknown): number | string | null {
  if (typeof v === 'number' || typeof v === 'string') return v;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (v && typeof v === 'object') {
    const o = v as { result?: unknown; formula?: unknown; error?: unknown };
    if ('result' in o) return asValue(o.result);
    if ('error' in o) return String(o.error);
  }
  return null;
}

function formulaOf(cell: ExcelJS.Cell): string | null {
  const v = cell.value as { formula?: unknown; sharedFormula?: unknown } | null;
  if (v && typeof v === 'object' && typeof v.formula === 'string') return v.formula;
  if (typeof cell.formula === 'string' && cell.formula) return cell.formula;
  return null;
}

/**
 * Where a sheet keeps its labels, units and notes. The Inputs and Cover sheets hold the
 * value in column B; the schedules hold a unit in B and values from C. Read from the
 * sheets as built rather than declared twice, by looking at what the row carries.
 */
function rowParts(sheet: string, row: ExcelJS.Row): { label: string | null; unit: string | null; note: string | null; valueCols: Set<number> } {
  const a = asText(row.getCell(1).value);
  const b = row.getCell(2);
  const c = row.getCell(3);
  const d = asText(row.getCell(4).value);
  if (sheet === 'Inputs') return { label: a, unit: asText(c.value), note: d, valueCols: new Set([2]) };
  if (sheet === 'Cover') return { label: a, unit: null, note: d, valueCols: new Set([2]) };
  const unit = asText(b.value);
  const note = sheet === 'Monthly' ? null : d && !formulaOf(row.getCell(4)) && typeof row.getCell(4).value === 'string' ? d : null;
  return { label: a, unit, note, valueCols: new Set() };
}

export function indexWorkbook(wb: ExcelJS.Workbook): WorkbookIndex {
  const cells: IndexedCell[] = [];
  const byRef = new Map<string, IndexedCell>();
  const sheets: WorkbookIndex['sheets'] = [];
  wb.eachSheet((ws) => {
    const sheet = ws.name;
    const headerRow = ws.getRow(HEADER_ROW);
    const headers = new Map<number, string>();
    const yearHeaded = asText(headerRow.getCell(1).value) === 'MODEL YEAR';
    headerRow.eachCell((cell, col) => {
      const v = cell.value;
      if (yearHeaded && typeof v === 'number' && col >= 3) headers.set(col, `year ${v}`);
      else if (sheet === 'Monthly') {
        const t = asText(v);
        if (t) headers.set(col, t);
      }
    });
    let rows = 0;
    let formulas = 0;
    ws.eachRow((row, rowNumber) => {
      rows += 1;
      const parts = rowParts(sheet, row);
      // A scalar on a year-headed sheet sits in column C alone; it is not "year 1".
      let valued = 0;
      row.eachCell((cell, col) => {
        if (col >= 3 && (formulaOf(cell) || typeof cell.value === 'number')) valued += 1;
      });
      const scalarRow = yearHeaded && valued === 1 && !(row.getCell(4).value !== null && row.getCell(4).value !== undefined && typeof row.getCell(4).value === 'number');
      row.eachCell((cell, col) => {
        const formula = formulaOf(cell);
        // `cell.value` drops a falsy cached result (ExcelJS copies only truthy keys), so a
        // cached zero or "" read as uncached: 3,132 cells on the reference case. `cell.result`
        // carries it; undefined there is the genuinely uncached cell.
        const value = formula ? asValue(cell.result) : asValue(cell.value);
        if (formula === null && value === null) return;
        // Labels, units and notes are the row's description, not figures on it.
        if (typeof value === 'string' && formula === null && (col === 1 || (col === 2 && parts.unit === value && sheet !== 'Inputs' && sheet !== 'Cover') || (col === 3 && sheet === 'Inputs') || (col === 4 && parts.note === value))) return;
        if (rowNumber === HEADER_ROW && (yearHeaded || sheet === 'Monthly')) return;
        if (formula) formulas += 1;
        const entry: IndexedCell = {
          sheet,
          address: `${colLetter(col)}${rowNumber}`,
          row: rowNumber,
          col,
          label: parts.label,
          unit: parts.unit,
          header: scalarRow ? null : (headers.get(col) ?? null),
          note: parts.note,
          formula,
          value,
          numFmt: typeof cell.numFmt === 'string' ? cell.numFmt : null,
        };
        cells.push(entry);
        byRef.set(refKey(sheet, entry.address), entry);
      });
    });
    sheets.push({ name: sheet, description: SHEET_DESCRIPTIONS[sheet as SheetName] ?? '', rows, formulas });
  });
  return { cells, byRef, sheets };
}

/* ------------------------------------------------------------------ references */

export interface CellRef {
  sheet: string;
  col: number;
  row: number;
  /** Set on a range. */
  toCol?: number;
  toRow?: number;
}

const REF = /(?:'([^']+)'|([A-Za-z][A-Za-z0-9_]*))?!?\$?([A-Z]{1,3})\$?(\d+)(?::\$?([A-Z]{1,3})\$?(\d+))?/g;

/**
 * Every cell or range a formula reads, in order of appearance. A reference with no sheet
 * is on the formula's own sheet. Function names are not references: `SUM(` carries no
 * row, and the regex requires a row number.
 */
export function referencesOf(formula: string, ownSheet: string): CellRef[] {
  const out: CellRef[] = [];
  // Strip string literals so a label inside quotes cannot read as a reference.
  const bare = formula.replace(/"[^"]*"/g, '""');
  for (const m of bare.matchAll(REF)) {
    const hasBang = bare[m.index! + m[0].length - 1] !== undefined && m[0].includes('!');
    const sheet = hasBang ? (m[1] ?? m[2] ?? ownSheet) : ownSheet;
    if (!hasBang && (m[1] || m[2])) continue; // a name followed by a cell-looking token, e.g. LOG10 — not a reference
    const ref: CellRef = { sheet, col: colNumber(m[3]), row: Number(m[4]) };
    if (m[5] && m[6]) {
      ref.toCol = colNumber(m[5]);
      ref.toRow = Number(m[6]);
    }
    out.push(ref);
  }
  return out;
}

/** The indexed cells a reference covers, capped so a 300-month range does not explode. */
export function cellsOf(index: WorkbookIndex, ref: CellRef, cap = 400): IndexedCell[] {
  const out: IndexedCell[] = [];
  const toCol = ref.toCol ?? ref.col;
  const toRow = ref.toRow ?? ref.row;
  for (let r = ref.row; r <= toRow; r += 1) {
    for (let c = ref.col; c <= toCol; c += 1) {
      const hit = index.byRef.get(`${ref.sheet}!${colLetter(c)}${r}`);
      if (hit) out.push(hit);
      if (out.length >= cap) return out;
    }
  }
  return out;
}

/* ---------------------------------------------------------------- in words */

function describeRef(index: WorkbookIndex, ref: CellRef, ownSheet: string): string {
  const covered = cellsOf(index, ref);
  const where = ref.sheet === ownSheet ? '' : ` on ${ref.sheet}`;
  if (covered.length === 0) return `${ref.sheet}!${colLetter(ref.col)}${ref.row}${ref.toCol ? `:${colLetter(ref.toCol)}${ref.toRow}` : ''}`;
  const first = covered[0];
  const last = covered[covered.length - 1];
  const name = (c: IndexedCell) => c.label ?? `${c.sheet} ${c.address}`;
  if (covered.length === 1) {
    const h = first.header ? `, ${first.header}` : '';
    return `[${name(first)}${h}${where}]`;
  }
  if (first.row === last.row) {
    // One row across years or months.
    const span = first.header && last.header ? `, ${first.header} to ${last.header}` : ` across ${covered.length} columns`;
    return `[${name(first)}${span}${where}]`;
  }
  if (first.col === last.col) {
    const h = first.header ? `, ${first.header}` : '';
    return `[rows ${name(first)} to ${name(last)}${h}${where}]`;
  }
  return `[${covered.length} cells from ${name(first)} to ${name(last)}${where}]`;
}

/**
 * The formula with every reference replaced by the label of the row it reads, so
 * `=Cashflow!C40*Inputs!$B$53/100` reads as `[EBITDA, year 1 on Cashflow] × [Gearing] ÷ 100`.
 * Operators are spelt as symbols a person reads aloud; function names stay as written,
 * because SUM, IRR and NPV are the words a reviewer uses.
 */
export function formulaInWords(index: WorkbookIndex, cell: IndexedCell): string | null {
  if (!cell.formula) return null;
  const refs = referencesOf(cell.formula, cell.sheet);
  let out = '';
  let i = 0;
  const bare = cell.formula.replace(/"[^"]*"/g, (s) => s);
  let k = 0;
  for (const m of bare.matchAll(REF)) {
    if (!m[0].includes('!') && (m[1] || m[2])) continue;
    const ref = refs[k];
    k += 1;
    if (!ref) break;
    out += bare.slice(i, m.index) + describeRef(index, ref, cell.sheet);
    i = m.index! + m[0].length;
  }
  out += bare.slice(i);
  // Operators as a person reads them, outside string literals, so "n/a" stays "n/a".
  const spoken = out
    .split(/("[^"]*")/)
    .map((part, n) => (n % 2 === 1 ? part : part.replace(/\*/g, ' × ').replace(/\//g, ' ÷ ')))
    .join('');
  return spoken.replace(/\s+/g, ' ').trim();
}

/* ------------------------------------------------------------------ lookup */

const STOP = new Set(['the', 'a', 'an', 'of', 'in', 'on', 'at', 'to', 'for', 'and', 'or', 'is', 'what', 'how', 'which', 'where', 'does', 'do', 'cell', 'row', 'sheet', 'workbook', 'excel', 'formula', 'computed', 'calculated', 'derived', 'value', 'figure', 'number', 'why', 'me', 'show', 'tell', 'explain', 'this', 'that', 'it', 'with', 'from', 'year', 'per', 'built', 'up', 'worked', 'out', 'arrived', 'obtained', 'come', 'comes', 'feeds', 'into', 'depends', 'made', 'give', 'gives', 'sits', 'sit', 'live', 'lives', 'find', 'get', 'has', 'have', 'are']);

/** Acronyms as people say them, expanded to the words the row labels use. */
const ALIASES: ReadonlyArray<[RegExp, string]> = [
  [/\bidc\b/g, 'interest during construction'],
  [/\btv\b/g, 'terminal value'],
  [/\bcapex\b/g, 'capex'],
  [/\bopex\b/g, 'operating cost'],
  [/\bdscr\b/g, 'dscr'],
  [/\bpue\b/g, 'pue'],
  [/\bltc\b/g, 'gearing'],
  [/\bcfads\b/g, 'cfads'],
  [/\bmoic\b/g, 'equity multiple on invested capital'],
  [/\bxirr\b/g, 'xirr'],
  [/\bdsra\b/g, 'debt service reserve'],
];

export function tokens(text: string): string[] {
  let t = text.toLowerCase();
  for (const [re, words] of ALIASES) t = t.replace(re, words);
  return t
    .replace(/[^a-z0-9%+/ ]+/g, ' ')
    .split(/\s+/)
    // A bare number is a year or a count being asked for, not part of a label.
    .filter((w) => w && !STOP.has(w) && !/^\d+$/.test(w))
    .map((w) => (w.length > 4 && w.endsWith('s') ? w.slice(0, -1) : w));
}

export interface RowHit {
  sheet: string;
  row: number;
  label: string;
  unit: string | null;
  score: number;
  /** The cells on the row that carry a value or formula, in column order. */
  cells: IndexedCell[];
}

/** Rows whose label the words match, best first. Equal scores keep sheet order. */
export function findRows(index: WorkbookIndex, query: string, limit = 5): RowHit[] {
  const q = tokens(query);
  if (q.length === 0) return [];
  const rows = new Map<string, RowHit>();
  for (const c of index.cells) {
    if (!c.label) continue;
    const key = `${c.sheet}!${c.row}`;
    let hit = rows.get(key);
    if (!hit) {
      const lt = tokens(c.label);
      const matched = q.filter((w) => lt.includes(w)).length;
      // More than half the words, or the row is about something else that shares a word.
      if (matched === 0 || matched / q.length <= 0.5) continue;
      const phrase = tokens(c.label).join(' ').includes(q.join(' ')) ? 1 : 0;
      // A check row restates other rows; the row it checks is the one asked about.
      const check = /^check\b/i.test(c.label) ? 0.5 : 0;
      hit = { sheet: c.sheet, row: c.row, label: c.label, unit: c.unit, score: matched / q.length + phrase - check - lt.length / 100, cells: [] };
      rows.set(key, hit);
    }
    hit.cells.push(c);
  }
  return [...rows.values()].sort((a, b) => b.score - a.score).slice(0, limit);
}

/* ------------------------------------------------------------- derivation */

export interface Derivation {
  cell: IndexedCell;
  inWords: string | null;
  /** What the formula reads, one level down, each with its own derivation to the depth asked. */
  reads: Derivation[];
}

/**
 * A figure's derivation: the cell, its formula in words, and the cells it reads, each
 * expanded the same way down to `depth`. A row read across many years is expanded once,
 * on the first cell, because the formula is the same in every year.
 */
export function derive(index: WorkbookIndex, cell: IndexedCell, depth = 2, seen = new Set<string>()): Derivation {
  const key = refKey(cell.sheet, cell.address);
  seen.add(key);
  const reads: Derivation[] = [];
  if (depth > 0 && cell.formula) {
    const rowsSeen = new Set<string>();
    for (const ref of referencesOf(cell.formula, cell.sheet)) {
      for (const c of cellsOf(index, ref, 400)) {
        const rowKey = `${c.sheet}!${c.row}`;
        const k = refKey(c.sheet, c.address);
        if (seen.has(k) || rowsSeen.has(rowKey)) continue;
        rowsSeen.add(rowKey);
        reads.push(derive(index, c, depth - 1, seen));
        if (reads.length >= 12) break;
      }
    }
  }
  return { cell, inWords: formulaInWords(index, cell), reads };
}
