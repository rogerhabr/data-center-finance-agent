/**
 * T3b — flex parity, step 1 of 2: engine side.
 *
 * T3 (scripts/parity-worker.ts) recalculates each generated workbook from
 * scratch and compares formulas to the engine *for the inputs it was generated
 * with*. That cannot see an output that is a typed value, or a formula that
 * ignores an input, because at the generation inputs both still agree. This tier
 * edits the inputs inside Excel and asks whether the workbook follows: it writes
 * each case's workbook plus a manifest of flexes — Inputs cells to overwrite and
 * the value every probed output must then take, from the engine re-run on the
 * flexed inputs. `recalc.py` makes Excel do the arithmetic and compares. Method
 * borrowed from pfreg (fin-plugin-eval): a model right only in its base case is
 * wrong.
 *
 *   npx tsx scripts/flex-parity/build.ts --cases <cases.json> --out <dir>
 *   cases.json: [{ "name": "...", "inputs": { ...saved ModelInputs... } }]
 *   omit --cases to run the built-in reference cases.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runChecks } from '../../src/engine/checks.js';
import { defaultInputs } from '../../src/engine/defaults.js';
import { runModel } from '../../src/engine/model.js';
import type { ModelInputs, ModelResults } from '../../src/engine/types.js';
import { IN } from '../../src/excel/cells.js';
import { buildWorkbook } from '../../src/excel/workbook.js';
import { hydrate } from '../../src/state.js';

type Kind = 'usd' | 'ratio';
interface Probe {
  sheet: string;
  label: string;
  /** Column letter; schedule rows are expanded year by year. */
  col: string;
  kind: Kind;
  expected: number | 'n/a';
}
interface Flex {
  name: string;
  /** Inputs-sheet cell (e.g. "Inputs!$B$53") -> raw value as written there. */
  overrides: Record<string, number>;
  probes: Probe[];
}

const arg = (flag: string) => {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const out = arg('--out') ?? 'parity-out';
const casesPath = arg('--cases');

const yearCol = (y: number) => {
  let n = 3 + y - 1;
  let s = '';
  while (n > 0) {
    s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
};

const SCHEDULE: Array<[string, string, (r: ModelResults, y: number) => number]> = [
  ['Revenue', 'Total delivered capacity', (r, y) => r.periods[y - 1].onlineMw],
  ['Revenue', 'Total contracted capacity', (r, y) => r.periods[y - 1].contractedMw],
  ['Revenue', 'Total revenue', (r, y) => r.periods[y - 1].revenue],
  ['Energy', 'Facility energy consumed', (r, y) => r.periods[y - 1].energyMwh],
  ['Energy', 'Energy cost', (r, y) => r.periods[y - 1].energyCostGross],
  ['OPEX', 'Total operating cost', (r, y) => r.periods[y - 1].opexTotal],
  ['CAPEX', 'Total capex drawn', (r, y) => r.periods[y - 1].capex],
  ['Debt', 'Closing balance', (r, y) => r.periods[y - 1].debtBalance],
  ['Debt', 'Total debt service', (r, y) => r.periods[y - 1].debtService],
  ['Cashflow', 'EBITDA', (r, y) => r.periods[y - 1].ebitda],
  ['Cashflow', 'Cash tax', (r, y) => r.periods[y - 1].tax],
  ['Cashflow', 'CFADS', (r, y) => r.periods[y - 1].cfads],
  ['Cashflow', 'Equity cash flow', (r, y) => r.periods[y - 1].equityCashFlow],
  ['Cashflow', 'Project cash flow', (r, y) => r.periods[y - 1].projectCashFlow],
];

const na = (v: number | null): number | 'n/a' => (v === null || !Number.isFinite(v) ? 'n/a' : v);

/** Headline outputs. Cover lines are what a reader quotes, so they are probed too. */
const SCALARS: Array<[string, string, string, Kind, (r: ModelResults) => number | 'n/a']> = [
  ['CAPEX', 'Debt funded', 'C', 'usd', (r) => r.debtFunded],
  ['CAPEX', 'Equity funded', 'C', 'usd', (r) => r.equityFunded],
  ['Returns', 'Unlevered IRR (without TV)', 'C', 'ratio', (r) => na(r.projectIrrNoTvPct)],
  ['Returns', 'Unlevered IRR (with TV)', 'C', 'ratio', (r) => na(r.projectIrrWithTvPct)],
  ['Returns', 'Levered IRR (without TV)', 'C', 'ratio', (r) => na(r.equityIrrNoTvPct)],
  ['Returns', 'Levered IRR (with TV)', 'C', 'ratio', (r) => na(r.equityIrrWithTvPct)],
  ['Returns', 'Levered XIRR (with TV, dated monthly)', 'C', 'ratio', (r) => na(r.equityReturnTiming.xirrPct)],
  ['Returns', 'Project NPV at the discount rate', 'C', 'usd', (r) => na(r.projectNpv)],
  ['Returns', 'Minimum DSCR', 'C', 'ratio', (r) => na(r.minDscr)],
  ['Returns', 'Equity multiple on invested capital', 'C', 'ratio', (r) => na(r.equityMoic)],
  ['Returns', 'Development yield', 'C', 'ratio', (r) => r.developmentYieldPct],
  ['Returns', 'Build multiple', 'C', 'ratio', (r) => na(r.buildMultiple)],
  ['Returns', 'Levelised capacity cost', 'C', 'ratio', (r) => r.levelisedCostUsdPerKwMonth],
  ['Returns', 'Tax on exit proceeds', 'C', 'usd', (r) => r.exitTaxPaid],
  ['Cover', 'Total funded cost', 'B', 'usd', (r) => r.capex.total],
  ['Cover', 'Project IRR', 'B', 'ratio', (r) => na(r.projectIrrWithTvPct)],
  ['Cover', 'Equity IRR', 'B', 'ratio', (r) => na(r.equityIrrWithTvPct)],
  ['Cover', 'Project NPV at the discount rate', 'B', 'usd', (r) => na(r.projectNpv)],
  ['Cover', 'Equity multiple', 'B', 'ratio', (r) => na(r.equityMoic)],
  ['Cover', 'Minimum DSCR', 'B', 'ratio', (r) => na(r.minDscr)],
  ['Cover', 'Levelised capacity cost', 'B', 'ratio', (r) => r.levelisedCostUsdPerKwMonth],
  ['Cover', 'Exit equity value', 'B', 'usd', (r) => r.exitEquityValue],
];

function probes(r: ModelResults): Probe[] {
  const list: Probe[] = [];
  for (const [sheet, label, f] of SCHEDULE) {
    for (let y = 1; y <= r.periods.length; y += 1) {
      list.push({ sheet, label, col: yearCol(y), kind: 'usd', expected: f(r, y) });
    }
  }
  for (const [sheet, label, col, kind, f] of SCALARS) list.push({ sheet, label, col, kind, expected: f(r) });
  return list;
}

type Section = keyof ModelInputs;
interface FlexSpec {
  name: string;
  section: Section;
  key: string;
  cell: keyof typeof IN;
  value: (i: ModelInputs) => number;
  applies?: (i: ModelInputs) => boolean;
}

/**
 * Each flex moves one input a lender or IC would actually move, and several flip
 * a branch: no debt at all, a fee that changes the funded-cost solve, a tax
 * holiday. Price is flexed only in price mode — in yield mode the engine solves
 * the rate and the workbook carries it as a value, which is a separate finding.
 */
const FLEXES: FlexSpec[] = [
  { name: 'gearing0', section: 'finance', key: 'gearingPct', cell: 'gearingPct', value: () => 0 },
  /*
   * The exit year counts from first go-live and the sheets place it in model years with
   * EXIT_MODEL_YEAR (src/excel/cells.ts). Moving the exit, and moving construction under a
   * fixed exit, are the two flexes that prove the formula follows both of its inputs: the
   * base case agrees with the engine even if the formula ignored either one.
   */
  {
    name: 'exit+3',
    section: 'finance',
    key: 'exitYear',
    cell: 'exitYear',
    value: (i) => i.finance.exitYear + 3,
    applies: (i) => i.finance.exitYear > 0,
  },

  { name: 'gearing80', section: 'finance', key: 'gearingPct', cell: 'gearingPct', value: () => 80 },
  { name: 'rate+200bp', section: 'finance', key: 'interestRatePct', cell: 'interestRatePct', value: (i) => i.finance.interestRatePct + 2 },
  { name: 'fee+1pt', section: 'finance', key: 'arrangementFeePct', cell: 'arrangementFeePct', value: (i) => i.finance.arrangementFeePct + 1 },
  { name: 'tax0', section: 'finance', key: 'taxRatePct', cell: 'taxRatePct', value: () => 0 },
  { name: 'tariff+20%', section: 'energy', key: 'tariffUsdPerKwh', cell: 'tariffUsdPerKwh', value: (i) => +(((i.energy.tariffUsdPerKwh ?? 0) || 0) * 1.2).toFixed(6) },
  {
    name: 'exitx-4',
    section: 'finance',
    key: 'exitEbitdaMultiple',
    cell: 'exitEbitdaMultiple',
    value: (i) => Math.max(1, i.finance.exitEbitdaMultiple - 4),
    applies: (i) => i.finance.exitYear > 0,
  },
  {
    name: 'price-10%',
    section: 'commercial',
    key: 'priceUsdPerKwMonth',
    cell: 'priceUsdPerKwMonth',
    value: (i) => +((i.commercial.priceUsdPerKwMonth ?? 0) * 0.9).toFixed(4),
    applies: (i) => i.commercial.pricingMode === 'price',
  },
];

function flexed(i: ModelInputs, f: FlexSpec): ModelInputs {
  const next = structuredClone(i);
  (next[f.section] as unknown as Record<string, number>)[f.key] = f.value(i);
  return next;
}

/** One case per engine branch the workbook has to reproduce. */
function referenceCases(): Array<{ name: string; inputs: ModelInputs }> {
  const base = defaultInputs('dubai');
  const variant = (name: string, edit: (i: ModelInputs) => void) => {
    const i = structuredClone(base);
    edit(i);
    return { name, inputs: i };
  };
  return [
    { name: 'reference-dubai', inputs: base },
    variant('yield-on-cost', (i) => (i.commercial.pricingMode = 'yield')),
    variant('even-absorption', (i) => {
      i.technical.capexCurve = 'even';
      i.commercial.leaseUpMode = 'absorption';
    }),
    variant('lease-10y-absorption', (i) => {
      i.commercial.leaseTermYears = 10;
      i.commercial.leaseUpMode = 'absorption';
    }),
    variant('lease-10y-rentfree-hold', (i) => {
      i.commercial.leaseTermYears = 10;
      i.finance.exitYear = 0;
    }),
    variant('multi-phase-refi', (i) => {
      i.technical.phases = 3;
      i.technical.phaseSpacingMonths = 9;
      i.finance.refinancingTenorYears = 5;
      i.finance.refinancingFeePct = 1;
    }),
    variant('capex-includes-financing', (i) => (i.cost.capexIncludesFinancingCosts = true)),
    variant('unlevered', (i) => (i.finance.gearingPct = 0)),
    // Cover pushed below the 1.20x lock-up so the trap actually bites, and the
    // same case with the trap off, so both branches of the lock-up are tested.
    variant('lockup-bites', (i) => {
      i.finance.interestRatePct += 3;
    }),
    variant('lockup-reported-only', (i) => {
      i.finance.interestRatePct += 3;
      i.finance.distributionLockup = false;
    }),
    variant('net-recharge-wacc', (i) => {
      i.commercial.energyRecharge = 'net';
      i.finance.discountRateBasis = 'wacc';
    }),
  ];
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

async function main() {
  const cases = casesPath
    ? (JSON.parse(readFileSync(casesPath, 'utf8')) as Array<{ name: string; inputs: Partial<ModelInputs> }>).map(
        (c) => ({ name: c.name, inputs: hydrate(c.inputs) }),
      )
    : referenceCases();
  mkdirSync(out, { recursive: true });
  const manifest = [];
  for (const c of cases) {
    const results = runModel(c.inputs);
    const checks = runChecks(c.inputs, results);
    const file = `${slug(c.name)}.xlsx`;
    const wb = buildWorkbook(c.inputs, results, checks, {
      generatedAt: new Date(),
      appVersion: 'parity',
    });
    writeFileSync(join(out, file), Buffer.from(await wb.xlsx.writeBuffer()));

    const flexes: Flex[] = [{ name: 'base', overrides: {}, probes: probes(results) }];
    for (const f of FLEXES) {
      if (f.applies && !f.applies(c.inputs)) continue;
      const fi = flexed(c.inputs, f);
      const fr = runModel(fi);
      // A flex that changes the number of periods would shift every column;
      // the workbook layout is fixed at generation, so such a flex is not comparable.
      if (fr.periods.length !== results.periods.length || fr.stabilisedYear !== results.stabilisedYear) continue;
      flexes.push({ name: f.name, overrides: { [IN[f.cell]]: f.value(c.inputs) }, probes: probes(fr) });
    }
    manifest.push({ name: c.name, file, flexes });
    console.log(`built ${file}  (${flexes.length} cases, ${flexes[0].probes.length} probes each)`);
  }
  writeFileSync(join(out, 'manifest.json'), JSON.stringify(manifest, null, 1));
}

main().catch((e) => {
  console.error(e);
  process.exit(2);
});
