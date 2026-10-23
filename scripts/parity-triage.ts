import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateCase } from '../src/engine/fuzz/generate.js';
import { runModel } from '../src/engine/model.js';
import { runChecks } from '../src/engine/checks.js';
import { adviseInputs } from '../src/engine/advice.js';
import { buildWorkbook } from '../src/excel/workbook.js';

/**
 * Where the workbook and the engine still disagree, grouped by row.
 *
 * `parity-worker.ts` answers "how many cells differ". This answers "which rows",
 * which is the question that actually leads anywhere: 563 disagreeing cells
 * turned out to be five root causes, and none of them were findable from a list
 * of cell addresses. Grouping by row label is what made the pattern visible —
 * the energy defect showed up as a set of rows whose ratio to the engine was
 * exactly effectivePue/technical.pue, and that ratio was the whole diagnosis.
 *
 *   npm run parity:triage                over the default six cases
 *   npm run parity:triage -- --to 13     over twelve
 *   npm run parity:triage -- --row LLCR  only rows whose label matches
 *
 * Cached formula results are stripped before the workbook is recalculated, so
 * LibreOffice has to compute every formula rather than echoing the engine's own
 * answer back. Filter token 9 is `SaveCellContentsAsShown` and must stay false,
 * or the export rounds to the displayed precision and every cell looks wrong.
 */

const arg = (name: string, fallback: string): string => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};

function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"') {
        if (line[i + 1] === '"') { cur += '"'; i += 1; } else quoted = false;
      } else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { out.push(cur); cur = ''; }
    else cur += ch;
  }
  out.push(cur);
  return out;
}

interface Mismatch {
  seed: string;
  sheet: string;
  label: string;
  addr: string;
  engine: number;
  sheet_: number;
  rel: number;
}

const from = Number(arg('from', '1'));
const to = Number(arg('to', '7'));
const rowFilter = arg('row', '');

/**
 * One dollar, which is the materiality this codebase already uses for money.
 *
 * `MATERIAL_DEBT_USD` in the engine treats a sub-dollar debt balance as repaid,
 * for the same reason: below a dollar a figure denominated in hundreds of
 * millions is not a modelling difference, it is the order the additions happened
 * in. The sheet reaches a reserve opening balance through twenty-three chained
 * self-referencing cells where the engine accumulates it in a loop, and the two
 * landed 20 cents apart on 1.54M — 1.3e-7, and not something either side can be
 * said to have got wrong.
 *
 * Set here rather than raised until the report went green: it is the same
 * threshold, for the same reason, as the one the engine applies to a balance.
 */
const ABSOLUTE_FLOOR = 1;
const RELATIVE = 1e-6;

const mismatches: Mismatch[] = [];
let compared = 0;
let errored = 0;
let cases = 0;

for (let s = from; s < to; s += 1) {
  const { seed, inputs } = generateCase(BigInt(s));
  if (adviseInputs(inputs).some((a) => a.level === 'stop')) continue;

  const dir = mkdtempSync(join(tmpdir(), 'ptri-'));
  try {
    const results = runModel(inputs);
    const wb = buildWorkbook(inputs, results, runChecks(inputs, results));

    const expected = new Map<string, { value: number; label: string }>();
    for (const ws of wb.worksheets) {
      ws.eachRow((row) => {
        const label = String(row.getCell(1).value ?? '').slice(0, 46);
        row.eachCell((cell) => {
          const v = cell.value as { formula?: string; result?: unknown } | null;
          if (v && typeof v === 'object' && 'formula' in v) {
            if (typeof v.result === 'number' && Number.isFinite(v.result)) {
              expected.set(`${ws.name}!${cell.address}`, { value: v.result, label });
            }
            cell.value = { formula: v.formula!, result: undefined } as never;
          }
        });
      });
    }

    const file = join(dir, 'case.xlsx');
    writeFileSync(file, Buffer.from((await wb.xlsx.writeBuffer()) as ArrayBuffer));
    execFileSync(
      'soffice',
      ['--headless', '--calc', '--convert-to',
       'csv:Text - txt - csv (StarCalc):44,34,76,1,,0,false,true,false,false,false,-1',
       '--outdir', dir, file],
      { stdio: 'ignore', timeout: 300_000 },
    );

    const grids = new Map<string, string[][]>();
    for (const f of readdirSync(dir)) {
      if (!f.endsWith('.csv')) continue;
      grids.set(
        f.replace(/^case-/, '').replace(/\.csv$/, ''),
        readFileSync(join(dir, f), 'utf8').split('\n').map(splitCsvLine),
      );
    }

    for (const [key, { value: engine, label }] of expected) {
      if (rowFilter && !label.toLowerCase().includes(rowFilter.toLowerCase())) continue;
      const [sheetName, addr] = key.split('!');
      const grid = grids.get(sheetName);
      if (!grid) continue;
      const m = /^([A-Z]+)(\d+)$/.exec(addr);
      if (!m) continue;
      let col = 0;
      for (const ch of m[1]) col = col * 26 + (ch.charCodeAt(0) - 64);
      const raw = grid[Number(m[2]) - 1]?.[col - 1];
      if (raw === undefined || raw.trim() === '') continue;
      if (/^#|Err:/.test(raw.trim())) { errored += 1; continue; }
      const cleaned = raw.replace(/[^0-9.eE+-]/g, '');
      if (cleaned === '' || !Number.isFinite(Number(cleaned))) { errored += 1; continue; }

      const sheetValue = Number(cleaned);
      compared += 1;
      const scale = Math.max(Math.abs(engine), Math.abs(sheetValue));
      if (Math.abs(engine - sheetValue) < ABSOLUTE_FLOOR || scale < ABSOLUTE_FLOOR) continue;
      const rel = Math.abs(engine - sheetValue) / scale;
      if (rel < RELATIVE) continue;
      mismatches.push({ seed, sheet: sheetName, label, addr, engine, sheet_: sheetValue, rel });
    }
    cases += 1;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

console.log(`\ncases ${cases}  cells compared ${compared}  not evaluated ${errored}  mismatches ${mismatches.length}\n`);

const byRow = new Map<string, Mismatch[]>();
for (const mm of mismatches) {
  const k = `${mm.sheet} | ${mm.label}`;
  if (!byRow.has(k)) byRow.set(k, []);
  byRow.get(k)!.push(mm);
}

for (const [k, list] of [...byRow].sort((a, b) => b[1].length - a[1].length)) {
  const worst = list.reduce((a, b) => (a.rel > b.rel ? a : b));
  console.log(`  ${String(list.length).padStart(4)}x  rel<=${worst.rel.toExponential(2)}  ${k}`);
  console.log(`         ${worst.seed} ${worst.addr}  engine ${worst.engine.toPrecision(9)}  sheet ${worst.sheet_.toPrecision(9)}`);
}

if (mismatches.length === 0) {
  console.log('  parity clean over this sample\n');
}
process.exit(mismatches.length > 0 ? 1 : 0);
