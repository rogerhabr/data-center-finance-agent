/**
 * T3b flex parity, step 2 of 2 — the LibreOffice route, for CI.
 *
 * Same contract as recalc.py (Excel/COM, Windows): for every case and flex in
 * manifest.json, write the flexed Inputs cells, make the spreadsheet compute,
 * read every probe by its row label, compare with the engine, and list probed
 * outputs that hold a value instead of a formula.
 *
 * Recalculation is forced the way T3 forces it (scripts/parity-worker.ts): every
 * cached result is stripped, so the formula is the only route to a value and
 * LibreOffice's on-load recalculation policy does not matter.
 *
 *   npx tsx scripts/flex-parity/recalc-lo.ts <out-dir> [case-substring]
 *   -> <out-dir>/parity.json; exit 0 pass, 1 mismatch, 2 setup error
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ExcelJS from 'exceljs';

interface Probe { sheet: string; label: string; col: string; kind: 'usd' | 'ratio'; expected: number | 'n/a' }
interface Flex { name: string; overrides: Record<string, number>; probes: Probe[] }
interface Case { name: string; file: string; flexes: Flex[] }

const USD_ABS = 0.5;
const USD_REL = 1e-7;
const RATIO_ABS = 1e-4;

function within(kind: Probe['kind'], got: number | 'n/a' | string, exp: number | 'n/a'): boolean {
  if (exp === 'n/a' || got === 'n/a') return got === exp;
  if (typeof got !== 'number') return false;
  const tol = kind === 'usd' ? Math.max(USD_ABS, USD_REL * Math.abs(exp)) : RATIO_ABS;
  return Math.abs(got - exp) <= tol;
}

/** One CSV line, honouring LibreOffice's quoting. */
function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i += 1; }
      else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { out.push(cur); cur = ''; }
    else cur += ch;
  }
  out.push(cur.replace(/\r$/, ''));
  return out;
}

const colIndex = (letters: string) => [...letters].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);

function parse(raw: string | undefined): number | 'n/a' | string {
  const t = (raw ?? '').trim();
  if (t.toLowerCase() === 'n/a') return 'n/a';
  if (t === '' || /^#|Err:/.test(t)) return t || '(blank)';
  const n = Number(t.replace(/[^0-9.eE+-]/g, ''));
  return Number.isFinite(n) ? n : t;
}

async function main() {
  const out = process.argv[2];
  const only = process.argv[3];
  if (!out) {
    console.error('usage: recalc-lo.ts <out-dir> [case-substring]');
    process.exit(2);
  }
  let manifest: Case[] = JSON.parse(readFileSync(join(out, 'manifest.json'), 'utf8'));
  if (only) manifest = manifest.filter((c) => c.name.includes(only));
  const report = [];
  let failed = false;

  for (const c of manifest) {
    const flexes = [];
    for (const flex of c.flexes) {
      const dir = mkdtempSync(join(tmpdir(), 'flexlo-'));
      try {
        const wb = new ExcelJS.Workbook();
        await wb.xlsx.readFile(join(out, c.file));
        for (const [ref, val] of Object.entries(flex.overrides)) {
          const [sheet, addr] = ref.split('!');
          wb.getWorksheet(sheet)!.getCell(addr.replace(/\$/g, '')).value = val;
        }
        // Which probed cells are formulas — read before the cache is stripped.
        const labelRow = new Map<string, number>();
        for (const ws of wb.worksheets) {
          ws.eachRow((row, r) => {
            const v = row.getCell(1).value;
            if (typeof v === 'string' && !labelRow.has(`${ws.name}|${v}`)) labelRow.set(`${ws.name}|${v}`, r);
            row.eachCell((cell) => {
              const fv = cell.value as ExcelJS.CellFormulaValue | null;
              if (fv && typeof fv === 'object' && 'formula' in fv) {
                cell.value = { formula: fv.formula, result: undefined } as ExcelJS.CellFormulaValue;
              }
            });
          });
        }
        const isFormula = (sheet: string, address: string) => {
          const v = wb.getWorksheet(sheet)!.getCell(address).value;
          return !!v && typeof v === 'object' && 'formula' in v;
        };
        const file = join(dir, 'case.xlsx');
        writeFileSync(file, Buffer.from((await wb.xlsx.writeBuffer()) as ArrayBuffer));
        execFileSync(
          'soffice',
          ['--headless', '--calc',
           '--convert-to', 'csv:Text - txt - csv (StarCalc):44,34,76,1,,0,false,true,false,false,false,-1',
           '--outdir', dir, file],
          { stdio: 'ignore', timeout: 300_000 },
        );
        const grids = new Map<string, string[][]>();
        for (const f of readdirSync(dir)) {
          if (!f.endsWith('.csv')) continue;
          grids.set(f.replace(/^case-/, '').replace(/\.csv$/, ''), readFileSync(join(dir, f), 'utf8').split('\n').map(splitCsvLine));
        }

        const fails = [];
        const hard = new Set<string>();
        for (const p of flex.probes) {
          const r = labelRow.get(`${p.sheet}|${p.label}`);
          if (!r) { fails.push({ ...p, got: 'label not found' }); continue; }
          const address = `${p.col}${r}`;
          if (!isFormula(p.sheet, address)) hard.add(`${p.sheet}!${address} ${p.label}`);
          const got = parse(grids.get(p.sheet)?.[r - 1]?.[colIndex(p.col) - 1]);
          if (!within(p.kind, got, p.expected)) {
            fails.push({ sheet: p.sheet, label: p.label, cell: address, expected: p.expected, got });
          }
        }
        const ok = fails.length === 0;
        failed ||= !ok;
        flexes.push({ name: flex.name, pass: ok, probes: flex.probes.length, fails, hardcoded: [...hard].sort() });
        console.log(`[${ok ? 'PASS' : 'FAIL'}] ${c.name.padEnd(32)} ${flex.name.padEnd(12)} ${flex.probes.length - fails.length}/${flex.probes.length}`);
        for (const f of fails.slice(0, 6)) console.log(`    x ${f.sheet}!${'cell' in f ? f.cell : '?'} ${f.label}  exp ${f.expected}  got ${f.got}`);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
    report.push({ name: c.name, file: c.file, flexes });
  }
  writeFileSync(join(out, 'parity.json'), JSON.stringify(report, null, 1));
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error('SETUP ERROR:', e instanceof Error ? e.message : e);
  process.exit(2);
});
