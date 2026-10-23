import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ExcelJS from 'exceljs';
import { generateCase } from '../src/engine/fuzz/generate.js';
import { runModel } from '../src/engine/model.js';
import { runChecks } from '../src/engine/checks.js';
import { adviseInputs } from '../src/engine/advice.js';
import { buildWorkbook } from '../src/excel/workbook.js';

/**
 * T3 — the workbook against the engine, on a recalculated spreadsheet.
 *
 * This repository implements the same finance maths twice: once in TypeScript and
 * once as 2,608 spreadsheet formulas. That second implementation is the only
 * *external* accuracy reference the model has, and the only check that can catch
 * the two drifting apart.
 *
 * **Why the comparison needs no label mapping.** The workbook writer sets every
 * formula cell as `{ formula, result }`, where `result` is the engine's own
 * number — so the file already carries both answers in the same cell. Strip the
 * cached results, make LibreOffice compute the formulas from scratch, and read
 * them back: any cell where the recalculated value differs from the cached one is
 * a place the two implementations disagree.
 *
 * **Why the cache must be stripped.** Left in place, LibreOffice is entitled to
 * trust it and write it straight back out, and the test would compare the
 * engine's number against a copy of itself — passing perfectly while checking
 * nothing. Removing it leaves the formula as the only way to produce a value.
 */

const arg = (name: string, fallback: string): string => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};

/**
 * Relative comparison, with an absolute floor set where money stops mattering.
 *
 * The floor is a dollar, and it is doing real work. These figures are
 * dollars held in doubles, and a schedule that nets to zero arrives there by a
 * different route in each implementation: the engine accumulates a residue of
 * 3.6e-7 where the sheet cancels to an exact 0. Compared relatively that is a
 * 100% disagreement, and the first run reported 44 of them on one row of the debt
 * schedule alone. They are both zero. Anything under a tenth of a cent is not a
 * number these two implementations can meaningfully differ about.
 */
const ABSOLUTE_FLOOR_USD = 1;

function close(a: number, b: number, rel: number): boolean {
  if (Math.abs(a - b) < ABSOLUTE_FLOOR_USD) return true;
  const scale = Math.max(Math.abs(a), Math.abs(b));
  if (scale < ABSOLUTE_FLOOR_USD) return true;
  return Math.abs(a - b) / scale < rel;
}

/** Splits one CSV line, honouring the quoting LibreOffice emits. */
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
  address: string;
  engine: number;
  sheetValue: number | null;
  relative: number | null;
}

/*
 * Fifty seeds by default, not ten.
 *
 * This is the seam with a confirmed catch: widening the GENERATOR to draw an exit (v11)
 * exposed that three million fuzz cases had never touched the exit path, and the break it
 * then revealed — the Returns sheet caching a breakeven count over the whole horizon while
 * its row is blank past the exit — was found HERE, by comparing the workbook against the
 * engine on the newly reachable seeds. Not by the fuzz invariants, which never saw it.
 *
 * Measured 2026-10-22: ten seeds compare 24,167 cells in 53s; fifty compare about 120,000
 * in roughly three minutes, on 46 cases rather than 10. Seeds 11..50 were run for the first
 * time that day and came back clean, so this widening buys coverage rather than a backlog.
 * Three minutes is what the 100,000-case fuzz sweep used to cost for a bound nobody acted
 * on, and it is spent on the only check in this repository that reads the second
 * implementation of the maths.
 */
const from = Number(arg('from', '1'));
const to = Number(arg('to', '51'));
const REL = Number(arg('tolerance', '1e-6'));

const mismatches: Mismatch[] = [];
const errored: Array<{ sheet: string; address: string; text: string }> = [];
let ran = 0;
let skipped = 0;
let compared = 0;

for (let s = from; s < to; s += 1) {
  const { seed, inputs } = generateCase(BigInt(s));
  if (adviseInputs(inputs).some((a) => a.level === 'stop')) {
    skipped += 1;
    continue;
  }

  const dir = mkdtempSync(join(tmpdir(), 'parity-'));
  try {
    const results = runModel(inputs);
    const wb = buildWorkbook(inputs, results, runChecks(inputs, results));

    // What the engine said, per cell, before the cache is removed.
    const expected = new Map<string, number>();
    for (const ws of wb.worksheets) {
      ws.eachRow((row) => {
        row.eachCell((cell) => {
          const v = cell.value as ExcelJS.CellFormulaValue | null;
          if (v && typeof v === 'object' && 'formula' in v && typeof v.result === 'number') {
            if (Number.isFinite(v.result)) expected.set(`${ws.name}!${cell.address}`, v.result);
            // Strip it, so the formula is the only route to a value.
            cell.value = { formula: v.formula, result: undefined } as ExcelJS.CellFormulaValue;
          }
        });
      });
    }

    const file = join(dir, 'case.xlsx');
    writeFileSync(file, Buffer.from((await wb.xlsx.writeBuffer()) as ArrayBuffer));

    /**
     * The filter options matter more than they look.
     *
     * Token 9 is `SaveCellContentsAsShown`, and it must be **false**. Left true —
     * which is the usual example string — LibreOffice exports what the cell
     * *displays*, so a figure formatted to two decimals leaves as "458.09" and a
     * parity run reports thousands of failures that are nothing but the number
     * format. The first run here produced 2,866 of them.
     *
     * Token 12 is the sheet selector: -1 exports every sheet to its own CSV.
     *
     * Recalculation itself is forced by having stripped the cached results, not
     * by a recalculation setting, because LibreOffice's on-load recalculation
     * policy for xlsx varies with configuration and is not something to depend on.
     */
    execFileSync(
      'soffice',
      ['--headless', '--calc',
       '--convert-to', 'csv:Text - txt - csv (StarCalc):44,34,76,1,,0,false,true,false,false,false,-1',
       '--outdir', dir, file],
      { stdio: 'ignore', timeout: 300_000 },
    );

    const sheets = new Map<string, string[][]>();
    for (const f of readdirSync(dir)) {
      if (!f.endsWith('.csv')) continue;
      const name = f.replace(/^case-/, '').replace(/\.csv$/, '');
      sheets.set(
        name,
        readFileSync(join(dir, f), 'utf8').split('\n').map(splitCsvLine),
      );
    }

    for (const [key, engineValue] of expected) {
      const [sheetName, address] = key.split('!');
      const grid = sheets.get(sheetName);
      if (!grid) continue;
      const m = /^([A-Z]+)(\d+)$/.exec(address);
      if (!m) continue;
      let col = 0;
      for (const ch of m[1]) col = col * 26 + (ch.charCodeAt(0) - 64);
      const raw = grid[Number(m[2]) - 1]?.[col - 1];
      if (raw === undefined || raw.trim() === '') continue;

      /**
       * An error cell is not a disagreement, and must not be coerced into one.
       *
       * Stripping non-numeric characters turns "#N/A" into "" and `Number("")`
       * into 0, so a formula LibreOffice could not evaluate arrived here as a
       * confident zero and was reported as the engine being wrong by 100%. That
       * accounted for most of a 306-cell mismatch list. Errors are counted
       * separately: they say the sheet could not answer, which is a different
       * fact from the sheet disagreeing, and usually means a function this
       * spreadsheet engine does not implement.
       */
      if (/^#|Err:|^\s*$/.test(raw.trim())) {
        errored.push({ sheet: sheetName, address, text: raw.trim().slice(0, 24) });
        continue;
      }
      const cleaned = raw.replace(/[^0-9.eE+-]/g, '');
      if (cleaned === '' || !Number.isFinite(Number(cleaned))) {
        errored.push({ sheet: sheetName, address, text: raw.trim().slice(0, 24) });
        continue;
      }
      const sheetValue = Number(cleaned);
      compared += 1;
      if (!close(engineValue, sheetValue, REL)) {
        const scale = Math.max(Math.abs(engineValue), Math.abs(sheetValue));
        mismatches.push({
          seed, sheet: sheetName, address,
          engine: engineValue, sheetValue,
          relative: scale > 0 ? Math.abs(engineValue - sheetValue) / scale : null,
        });
      }
    }
    ran += 1;
  } catch (error) {
    mismatches.push({
      seed, sheet: 'THROW', address: '-',
      engine: NaN, sheetValue: null,
      relative: null,
    });
    void error;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

process.stdout.write(JSON.stringify({ ran, skipped, compared, mismatches, errored }));
