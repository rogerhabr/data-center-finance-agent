/**
 * Which check verdicts can the model actually reach?
 *
 * A check that cannot fail is not a check. It prints a pass beside a label that reads
 * like a test, and a reviewer takes it for one — which is worse than the check not being
 * there, because the reassurance is unfalsifiable.
 *
 * `audit:resolutions` already counts which failing values carry guidance, and it reports
 * the ids that never failed as "not the priority: an unreachable failure needs no remedy".
 * That is sound only if the failure really is unreachable rather than merely unsampled,
 * and nothing was measuring which. This measures it: it drives every check through a
 * battery of deliberate pushes and reports each verdict a check declares in its source
 * but never reaches.
 *
 *   npm run audit:dead-branches
 *   npm run audit:dead-branches -- --list     every check, with the verdicts reached
 *
 * It is deliberately not part of the engine fingerprint: it lives in `scripts/`, which the
 * fuzz fingerprint does not hash, so running or editing it cannot invalidate a campaign in
 * flight.
 *
 * Found on the first run: `air-handler-redundancy`, whose fail branch is unreachable by
 * construction. The sizing installs `ceil(loadPerSide / unit) + 1` handlers a side, so the
 * capacity with one down is `ceil(loadPerSide / unit) * unit`, which is `>= loadPerSide`
 * for every positive load — and both sides are zero when the load is. The check restates
 * the sizing rule that put the spare there rather than testing anything.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Verdicts that are known-unreachable and already reported, so the audit fails on a NEW
 * one rather than on the backlog. The list is meant to shrink; each entry says why it is
 * here and what would remove it.
 *
 * Basis: `derived` — measured by this audit, not a figure anybody chose.
 */
const KNOWN = new Map([
  [
    'air-handler-redundancy:fail',
    'Unreachable by construction: installed = required + 1, so capacity one-down is ' +
      'ceil(load/unit)*unit >= load for every positive load. Removing it means making the ' +
      'check test something falsifiable, or reporting the configuration as derived rather ' +
      'than as a verdict.',
  ],
]);

const wantList = process.argv.includes('--list');

/*
 * Which verdicts each check's own object declares.
 *
 * Bounded by brace depth from the `id:` literal rather than by a fixed window. A window
 * was tried first and was wrong: at 1,400 characters it swept up the next check's branches
 * and reported ten checks as carrying a fail branch when only three did.
 */
const source = readFileSync('src/engine/checks.ts', 'utf8');
const declared = new Map();
for (const m of source.matchAll(/id:\s*'([a-z0-9-]+)'/g)) {
  const id = m[1];
  const open = source.lastIndexOf('{', m.index);
  let depth = 0;
  let end = open;
  for (let n = open; n < source.length; n += 1) {
    if (source[n] === '{') depth += 1;
    else if (source[n] === '}') {
      depth -= 1;
      if (depth === 0) {
        end = n;
        break;
      }
    }
  }
  const block = source.slice(open, end + 1);
  const verdicts = new Set();
  for (const v of ['pass', 'warn', 'fail']) {
    if (block.includes(`'${v}'`)) verdicts.add(v);
  }
  declared.set(id, verdicts);
}

const dir = mkdtempSync(join(tmpdir(), 'dead-branches-'));
const entry = join(dir, 'run.ts');
const cwd = process.cwd();

writeFileSync(
  entry,
  `import { defaultInputs } from '${cwd}/src/engine/defaults';
   import { runModel } from '${cwd}/src/engine/model';
   import { runChecks } from '${cwd}/src/engine/checks';
   import { generateCase } from '${cwd}/src/engine/fuzz/generate';
   import { REGIONS } from '${cwd}/src/engine/reference';

   const reached = new Map<string, Set<string>>();
   const sweep = (inputs: any) => {
     let results;
     try { results = runModel(inputs); } catch { return; }
     let checks;
     try { checks = runChecks(inputs, results); } catch { return; }
     for (const c of checks) {
       if (!reached.has(c.id)) reached.set(c.id, new Set());
       reached.get(c.id)!.add(c.status);
     }
   };

   /*
    * Deliberate pushes, each aimed at a threshold rather than drawn from a distribution.
    * The loop temperatures are named exactly as the inputs name them: an earlier probe of
    * mine set dlcSupplyTempC and dlcReturnTempC, which do not exist, so two of its pushes
    * were silent no-ops and the sweep was weaker than it reported.
    */
   const pushes: Array<[string, (i: any) => void]> = [
     ['tcs backwards', (i) => void (i.technical.tcsReturnTempC = i.technical.tcsSupplyTempC - 5)],
     ['tcs equal', (i) => void (i.technical.tcsReturnTempC = i.technical.tcsSupplyTempC)],
     ['tcs narrow', (i) => void (i.technical.tcsReturnTempC = i.technical.tcsSupplyTempC + 1)],
     ['tcs wide', (i) => void (i.technical.tcsReturnTempC = i.technical.tcsSupplyTempC + 40)],
     ['fws air backwards', (i) => { i.technical.airLoadKw = Math.max(i.technical.airLoadKw, 1000); i.technical.fwsAirReturnTempC = i.technical.fwsAirSupplyTempC - 3; }],
     ['fws air equal', (i) => { i.technical.airLoadKw = Math.max(i.technical.airLoadKw, 1000); i.technical.fwsAirReturnTempC = i.technical.fwsAirSupplyTempC; }],
     ['fws air narrow', (i) => { i.technical.airLoadKw = Math.max(i.technical.airLoadKw, 1000); i.technical.fwsAirReturnTempC = i.technical.fwsAirSupplyTempC + 2; }],
     ['fws liquid backwards', (i) => void (i.technical.fwsLiquidReturnTempC = i.technical.fwsLiquidSupplyTempC - 3)],
     ['pue floor', (i) => void (i.technical.designPue = 1.01)],
     ['pue absurd', (i) => void (i.technical.designPue = 4)],
     ['redundancy N', (i) => { i.technical.electricalRedundancy = 'N'; i.technical.mechanicalRedundancy = 'N'; }],
     ['redundancy 2N', (i) => { i.technical.electricalRedundancy = '2N'; i.technical.mechanicalRedundancy = '2N'; }],
     ['redundancy split', (i) => { i.technical.electricalRedundancy = 'N'; i.technical.mechanicalRedundancy = '2N'; }],
     ['all air', (i) => { i.technical.airLoadKw = i.technical.dlcLoadKw + i.technical.airLoadKw; i.technical.dlcLoadKw = 0; }],
     ['all liquid', (i) => { i.technical.dlcLoadKw = i.technical.dlcLoadKw + i.technical.airLoadKw; i.technical.airLoadKw = 0; }],
     ['tiny load', (i) => { i.technical.dlcLoadKw = 20; i.technical.airLoadKw = 5; }],
     ['huge load', (i) => { i.technical.dlcLoadKw = 2_000_000; i.technical.airLoadKw = 500_000; }],
     ['ambient 55', (i) => void (i.technical.siteAmbientC = 55)],
     ['ambient -30', (i) => void (i.technical.siteAmbientC = -30)],
     ['gearing 0', (i) => void (i.finance.gearingPct = 0)],
     ['gearing 95', (i) => void (i.finance.gearingPct = 95)],
     ['interest 25', (i) => void (i.finance.interestRatePct = 25)],
     ['tenor 1', (i) => void (i.finance.tenorYears = 1)],
     ['tenor 40', (i) => void (i.finance.tenorYears = 40)],
     ['horizon 1', (i) => void (i.technical.horizonYears = 1)],
     ['horizon 50', (i) => void (i.technical.horizonYears = 50)],
     ['price 0', (i) => void (i.commercial.priceUsdPerKwMonth = 0)],
     ['price 5000', (i) => void (i.commercial.priceUsdPerKwMonth = 5000)],
     ['occupancy 0', (i) => void (i.commercial.targetOccupancyPct = 0)],
     ['no capex', (i) => { i.cost.shellUsdPerMw = 0; i.cost.electricalUsdPerMw = 0; i.cost.mechanicalUsdPerMw = 0; }],
     ['capex huge', (i) => { i.cost.shellUsdPerMw = 60e6; i.cost.electricalUsdPerMw = 60e6; i.cost.mechanicalUsdPerMw = 60e6; }],
     ['indirects huge', (i) => { i.cost.softCostPct = 400; i.cost.contingencyPct = 400; }],
     ['exit 1', (i) => void (i.finance.exitYear = 1)],
     ['no exit', (i) => void (i.finance.exitYear = 0)],
     ['lease 1', (i) => void (i.commercial.leaseTermYears = 1)],
     ['lease 40', (i) => void (i.commercial.leaseTermYears = 40)],
     ['rolling', (i) => void (i.commercial.leaseTermYears = 0)],
     ['phases 8', (i) => { i.technical.phases = 8; i.technical.phaseSpacingMonths = 24; }],
     ['construction 72', (i) => void (i.technical.constructionMonths = 72)],
     ['tier 4', (i) => void (i.technical.targetTierLevel = 4)],
     /*
      * Basis switches, not magnitudes. Several checks are emitted only on one side of a
      * basis flag, and a probe that varies only numbers never reaches them: the first run
      * of this audit reported discount-vs-wacc as declaring two verdicts it could not
      * reach, when in fact it is emitted only when the discount rate is entered rather
      * than taken from the WACC — a field the probe was not varying at all. That was a
      * defect in the audit, not in the check, and it is exactly the failure mode this
      * script exists to catch, so it is worth naming here.
      */
     ['discount entered', (i) => { i.finance.discountRateBasis = 'entered'; i.finance.discountRatePct = 18; }],
     ['discount entered low', (i) => { i.finance.discountRateBasis = 'entered'; i.finance.discountRatePct = 2; }],
     ['discount on wacc', (i) => void (i.finance.discountRateBasis = 'wacc')],
     ['tv entered', (i) => { i.finance.terminalValueBasis = 'entered'; i.finance.terminalValueUsd = 500e6; }],
     ['tv entered zero', (i) => { i.finance.terminalValueBasis = 'entered'; i.finance.terminalValueUsd = 0; }],
     ['pricing on yield', (i) => { i.commercial.pricingMode = 'yield'; i.commercial.targetYieldOnCostPct = 11; }],
   ];

   const bases = Object.keys(REGIONS).map((k) => defaultInputs(k as any));
   for (const b of bases) {
     sweep(b);
     for (const [, edit] of pushes) {
       const i = structuredClone(b);
       try { edit(i); } catch { continue; }
       sweep(i);
     }
   }
   // Generated cases too, and each through every push, so a verdict needing an odd
   // combination is not missed for want of a base to push from.
   for (let s = 1n; s <= ${Number(process.env.CASES ?? 200)}n; s += 1n) {
     const c = generateCase(s);
     sweep(c.inputs);
     for (const [, edit] of pushes) {
       const i = structuredClone(c.inputs);
       try { edit(i); } catch { continue; }
       sweep(i);
     }
   }

   console.log(JSON.stringify([...reached].map(([id, s]) => [id, [...s].sort()])));`,
);

const raw = execFileSync('npx', ['tsx', entry], {
  encoding: 'utf8',
  cwd,
  maxBuffer: 64 * 1024 * 1024,
});
const reached = new Map(JSON.parse(raw.trim().split('\n').pop()));

const unreachable = [];
const rows = [];
for (const [id, verdicts] of declared) {
  const got = new Set(reached.get(id) ?? []);
  const missing = [...verdicts].filter((v) => !got.has(v)).sort();
  rows.push({ id, declared: [...verdicts].sort(), reached: [...got].sort(), missing });
  for (const v of missing) unreachable.push(`${id}:${v}`);
}

console.log('\nCHECK VERDICT REACHABILITY\n');
console.log(`  checks in src/engine/checks.ts   ${declared.size}`);
console.log(`  checks exercised                 ${rows.filter((r) => r.reached.length > 0).length}`);
console.log(`  declared verdicts never reached  ${unreachable.length}`);

if (wantList) {
  console.log('\n  every check, declared -> reached:\n');
  for (const r of rows.sort((a, b) => a.id.localeCompare(b.id))) {
    const flag = r.missing.length ? ` MISSING ${r.missing.join(',')}` : '';
    console.log(`  ${r.id.padEnd(34)} ${r.declared.join('/').padEnd(16)} -> ${r.reached.join('/').padEnd(16)}${flag}`);
  }
}

const now = new Set(unreachable);
const fresh = [...now].filter((k) => !KNOWN.has(k));
const fixed = [...KNOWN.keys()].filter((k) => !now.has(k));

if (fresh.length) {
  console.log('\nNEW UNREACHABLE VERDICTS\n');
  for (const k of fresh) {
    const [id, v] = k.split(':');
    console.log(`  ${id} declares '${v}' and no case reaches it.`);
  }
  console.log(
    '\naudit:dead-branches failed — a check that cannot reach a verdict it declares is ' +
      'either dead code or a test that cannot fail. Make it falsifiable, report the value ' +
      'as derived rather than as a verdict, or record it in KNOWN with the reason.\n',
  );
  process.exit(1);
}

if (fixed.length) {
  console.log('\nNO LONGER UNREACHABLE\n');
  for (const k of fixed) console.log(`  ${k} is now reachable — remove it from KNOWN.`);
  console.log('\naudit:dead-branches failed — the known list is stale and must only shrink.\n');
  process.exit(1);
}

console.log('\nKNOWN UNREACHABLE, UNCHANGED\n');
for (const [k, why] of KNOWN) console.log(`  ${k}\n    ${why}\n`);
console.log('audit:dead-branches passed — no new unreachable verdict.\n');
