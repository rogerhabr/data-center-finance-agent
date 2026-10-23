/**
 * The exit-year formula, recalculated by LibreOffice against the engine.
 *
 * `EXIT_MODEL_YEAR` (src/excel/cells.ts) is the spreadsheet twin of `exitModelYear`
 * (src/engine/exit.ts): the exit year on Inputs counts from the first phase going live,
 * and the sheets index model years from contract closing. The flex harness cannot prove
 * the formula follows construction length, because the workbook's spend profile does not
 * follow construction length at all and every probe moves with it. So the formula is
 * isolated here: three Inputs cells, one formula, every cached value stripped, LibreOffice
 * computes, and the answer is compared with the engine over a grid of builds, exits and
 * horizons — including holds, exits past the horizon and builds that end mid-year.
 *
 * SELFTEST=1 swaps in a formula that ignores construction (the old convention) and must
 * then report mismatches; a harness that cannot fail proves nothing.
 *
 *   npx tsx scripts/flex-parity/exit-formula-lo.ts
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ExcelJS from 'exceljs';
import { EXIT_MODEL_YEAR, IN } from '../../src/excel/cells.js';
import { exitModelYear } from '../../src/engine/exit.js';
import type { ModelInputs } from '../../src/engine/types.js';

const SELFTEST = process.env.SELFTEST === '1';
const formula = SELFTEST ? `MIN(${IN.horizonYears},MAX(0,${IN.exitYear}))` : EXIT_MODEL_YEAR;

const cases: Array<{ build: number; exit: number; horizon: number }> = [];
for (const build of [0, 1, 11, 12, 13, 22, 25, 36, 49]) {
  for (const exit of [0, 1, 7, 10, 15]) {
    for (const horizon of [10, 25]) cases.push({ build, exit, horizon });
  }
}

async function main(): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'exitlo-'));
  try {
    // One workbook, one row per case: each row carries its own three inputs and the
    // formula rewritten to point at them, so a single LibreOffice pass computes them all.
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Inputs');
    cases.forEach((c, i) => {
      const r = i + 1;
      ws.getCell(`A${r}`).value = c.build;
      ws.getCell(`B${r}`).value = c.horizon;
      ws.getCell(`C${r}`).value = c.exit;
      const f = formula
        .split(IN.constructionMonths).join(`$A$${r}`)
        .split(IN.horizonYears).join(`$B$${r}`)
        .split(IN.exitYear).join(`$C$${r}`);
      ws.getCell(`D${r}`).value = { formula: f } as ExcelJS.CellFormulaValue;
    });
    const file = join(dir, 'exit.xlsx');
    writeFileSync(file, Buffer.from((await wb.xlsx.writeBuffer()) as ArrayBuffer));
    execFileSync('soffice', ['--headless', '--calc', '--convert-to', 'csv', '--outdir', dir, file], { stdio: 'ignore', timeout: 300_000 });
    const rows = readFileSync(join(dir, 'exit.csv'), 'utf8').trim().split('\n').map((l) => l.split(','));

    let mismatches = 0;
    cases.forEach((c, i) => {
      const inputs = { technical: { constructionMonths: c.build, horizonYears: c.horizon }, finance: { exitYear: c.exit } } as unknown as ModelInputs;
      const expected = exitModelYear(inputs);
      const got = Number(rows[i]?.[3]);
      if (got !== expected) {
        mismatches += 1;
        if (mismatches <= 8) console.log(`  x build ${c.build}m exit ${c.exit} horizon ${c.horizon}: engine ${expected}, sheet ${got}`);
      }
    });
    console.log(`exit formula vs engine: ${cases.length - mismatches} of ${cases.length} cases agree`);
    if (SELFTEST) {
      console.log(`SELFTEST mismatches: ${mismatches}`);
      process.exit(mismatches > 0 ? 0 : 1);
    }
    process.exit(mismatches === 0 ? 0 : 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(2);
});
