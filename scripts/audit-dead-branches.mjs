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
import { CWD, runTs } from './run-ts.mjs';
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
  /*
   * Empty, and it stayed that way by fixing both entries rather than by describing them.
   *
   * `air-handler-redundancy:fail` was unreachable while the handler count was derived
   * from the load it served: installed = required + 1 meant one-down capacity was
   * ceil(load/unit)*unit, at least the load for every positive load. It became reachable
   * when cooling delivery capacity became an input the user enters, because a hall can
   * now be specified with less air capacity than its deployed racks need.
   *
   * `heat-rejection-at-total-it:fail` was unreachable for about an hour: the check
   * compared a `heatRejectionKw` field against the IT load the same function had assigned
   * it from. It now compares the rejection duty the architecture sized against the IT
   * requirement the delivery solver derived, which are computed independently and
   * disagree exactly when the overlap leaks into rejection.
   */
]);

/**
 * Verdicts no *input* can reach because they assert an invariant of the engine, each
 * paired with the source mutation that must make them fire.
 *
 * This category exists because the first two findings of this audit were different in
 * kind and the audit could not tell them apart. A tautology — a check comparing one
 * copy of a value with another — cannot fail even when the engine is wrong, and is
 * worthless. An invariant check cannot fail while the engine is right, and is the most
 * valuable check there is, because it is the one that catches the engine going wrong.
 * Both look identical from the outside: a verdict declared and never reached.
 *
 * So an entry here is not an excuse, it is an obligation. The audit applies the named
 * mutation to the source, re-runs, and requires the verdict to appear. A check whose
 * mutation does not make it fire is a tautology wearing an invariant's clothes, and the
 * audit says so. That is the difference between asserting a thing is tested and
 * measuring that it is.
 */
const INVARIANTS = new Map([
  [
    'heat-rejection-at-total-it:fail',
    {
      why:
        'Heat rejection is struck on the total IT load and never on the delivery ' +
        'capacity. No input can break that; scaling the rejection duty by the delivery ' +
        'overlap can, and is exactly the mistake the check exists to catch.',
      file: 'src/engine/architecture.ts',
      // Re-pointed twice now: once when the rejection duty stopped being the IT load
      // alone and became the IT load plus the electrical room heat, and again when the
      // duty became nullable because an unset UPS efficiency makes it unknown rather than
      // zero. Both times the audit caught its own stale anchor and refused to call the
      // invariant proven, which is the behaviour it was built for — a mutation that no
      // longer applies would otherwise report a passing invariant it never tested.
      //
      // Reported stale a third time, and that one was the audit's own fault rather
      // than this anchor's: the comparison was byte-exact against a CRLF checkout, so
      // the terminators missed and the text below never matched. It is correct as
      // written and was never re-pointed. If this is ever reported stale again, diff
      // the anchor against the file before touching it — the field may well still be
      // exactly where this entry says it is.
      from:
        '    coolingLoadTons:\n' +
        '      airCooling.centralRejectionKw === null ? null : airCooling.centralRejectionKw / KW_PER_TON,',
      to:
        '    coolingLoadTons:\n' +
        '      airCooling.centralRejectionKw === null ? null : (airCooling.centralRejectionKw / KW_PER_TON) * ' +
        '(coolingDelivery.deliveryCapacityPct / 100),',
    },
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
  `import { defaultInputs } from '${CWD}/src/engine/defaults';
   import { runModel } from '${CWD}/src/engine/model';
   import { runChecks } from '${CWD}/src/engine/checks';
   import { generateCase } from '${CWD}/src/engine/fuzz/generate';
   import { REGIONS } from '${CWD}/src/engine/reference';
   import { BOQ_TEMPLATE } from '${CWD}/src/boq/taxonomy';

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
     /*
      * Cooling delivery capacity, which is what the overlap feature turns on. Without
      * these the engine only ever sees capacity equal to the deployed split, the overlap
      * factor is always 1, and a mutation that scales anything by the overlap has no
      * effect to detect — which is how the first run of the invariant pass failed to
      * prove a check that was in fact working.
      */
     ['capacity 100/60 overlap', (i) => { i.technical.liquidCapacityPct = 100; i.technical.airCapacityPct = 60; }],
     ['capacity 120/80 overlap', (i) => { i.technical.liquidCapacityPct = 120; i.technical.airCapacityPct = 80; }],
     ['capacity 50/20 short', (i) => { i.technical.liquidCapacityPct = 50; i.technical.airCapacityPct = 20; }],
     ['capacity liquid starved', (i) => { i.technical.liquidCapacityPct = 5; i.technical.airCapacityPct = 100; }],
     ['capacity air starved', (i) => { i.technical.liquidCapacityPct = 100; i.technical.airCapacityPct = 2; }],
     ['capacity both zero', (i) => { i.technical.liquidCapacityPct = 0; i.technical.airCapacityPct = 0; }],
     /*
      * The air side. Without these the fan wall and electrical room banks are only ever
      * seen at their default duties, and the verdicts that turn on an unsized bank or a
      * starved one are unreachable — which this audit would then report as dead code.
      */
     ['no fan wall duty', (i) => void (i.technical.fanWallUnitKw = 0)],
     ['tiny fan wall units', (i) => void (i.technical.fanWallUnitKw = 25)],
     ['huge fan wall units', (i) => void (i.technical.fanWallUnitKw = 1200)],
     ['no electrical room crah', (i) => void (i.technical.electricalRoomCrahKw = 0)],
     ['poor ups', (i) => void (i.technical.upsEfficiencyPct = 88)],
     ['perfect ups', (i) => void (i.technical.upsEfficiencyPct = 100)],
     ['heavy switchgear loss', (i) => void (i.technical.switchgearLossPct = 5)],
     ['electrical rooms on dx', (i) => void (i.technical.electricalRoomsOnCentralPlant = false)],
     /*
      * The cost basis, both ways. Without these the bill is never the chosen instrument
      * in any case the audit builds, so neither verdict of the check that guards the
      * choice is reachable — and the audit would report a working check as dead code.
      */
     ['cost basis boq unpriced', (i) => void (i.cost.costBasis = 'boq')],
     /*
      * Two priced bills, because the provenance checks need both verdicts: one fully
      * declared, evidenced and dated, and one priced with nothing declared. With only
      * the second, 'pass' is unreachable and the audit reports a working check as dead.
      *
      * The date is computed rather than written, or the audit would start failing on the
      * day the hardcoded one aged past the staleness window — a test with an expiry date
      * on it.
      */
     ['cost basis boq priced and attested', (i) => {
       i.cost.costBasis = 'boq';
       const today = new Date().toISOString().slice(0, 10);
       i.boq = { entries: BOQ_TEMPLATE.map((l: any) => ({
         id: l.id,
         rate: 1000,
         manualQuantity: l.quantityFrom === 'manual' ? 1 : null,
         quantityOverride: null,
         basis: 'quoted',
         source: 'audit vendor',
         pricedOn: today,
         note: '',
       })) };
     }],
     ['boq priced but undeclared', (i) => {
       i.boq = { entries: BOQ_TEMPLATE.map((l: any) => ({
         id: l.id,
         rate: 1000,
         manualQuantity: l.quantityFrom === 'manual' ? 1 : null,
         quantityOverride: null,
         basis: null,
         source: '',
         pricedOn: '',
         note: '',
       })) };
     }],
     ['all air', (i) => { i.technical.airLoadKw = i.technical.dlcLoadKw + i.technical.airLoadKw; i.technical.dlcLoadKw = 0; i.technical.liquidCapacityPct = 0; i.technical.airCapacityPct = 100; }],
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

const sweepNow = () => {
  const raw = runTs(entry, { cwd, maxBuffer: 64 * 1024 * 1024 });
  return new Map(JSON.parse(raw.trim().split('\n').pop()));
};
const reached = sweepNow();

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

/*
 * Prove each invariant verdict fires under its own mutation.
 *
 * The source is edited, the sweep re-run, and the file restored in a finally block so
 * an interrupted audit cannot leave the engine broken on disk. A mutation that does not
 * make the verdict appear means the check is a tautology rather than an invariant, and
 * that is reported as a failure — it is the whole reason this pass exists.
 */
const invariantProven = new Map();
for (const [key, spec] of INVARIANTS) {
  if (!unreachable.includes(key)) continue;
  const [id, verdict] = key.split(':');
  const file = join(cwd, spec.file);
  const original = readFileSync(file, 'utf8');
  /*
   * The anchors are written with \n, and a checkout can hold \r\n — this repository has no
   * .gitattributes, so on Windows every source file does. A raw includes() then misses an
   * anchor that is byte-for-byte correct apart from its terminators, and the audit reports
   * a stale mutation for a check still anchored exactly where its entry says. That is a
   * false negative in the one pass whose whole job is to tell a real invariant from a
   * tautology, so the comparison is made on a copy with the terminators normalised. The
   * mutated file is written normalised too; the finally block restores the original bytes,
   * terminators included, whichever way the mutation went.
   */
  const normalised = original.replace(/\r\n/g, '\n');
  if (!normalised.includes(spec.from)) {
    invariantProven.set(key, `anchor not found in ${spec.file} — the mutation is stale`);
    continue;
  }
  try {
    writeFileSync(file, normalised.replace(spec.from, spec.to));
    const mutated = sweepNow();
    const got = new Set(mutated.get(id) ?? []);
    invariantProven.set(
      key,
      got.has(verdict) ? null : `the mutation did not make ${id} report '${verdict}'`,
    );
  } catch (error) {
    invariantProven.set(key, `the mutated engine could not be swept: ${error.message}`);
  } finally {
    writeFileSync(file, original);
  }
}

const unproven = [...invariantProven].filter(([, why]) => why !== null);
if (unproven.length) {
  console.log('\nINVARIANTS THAT COULD NOT BE PROVEN\n');
  for (const [key, why] of unproven) console.log(`  ${key}: ${why}`);
  console.log(
    '\naudit:dead-branches failed — a verdict recorded as an invariant must fire when ' +
      'its invariant is broken. One that does not is a tautology, and asserting it is ' +
      'tested is not measuring that it is.\n',
  );
  process.exit(1);
}
if (invariantProven.size) {
  console.log('\nINVARIANTS PROVEN BY MUTATION\n');
  for (const key of invariantProven.keys()) {
    console.log(`  ${key} fires when ${INVARIANTS.get(key).file} is broken as recorded.`);
  }
}

// Invariants are accounted for, so they are not unreachable in the sense that matters.
const now = new Set(unreachable.filter((k) => !INVARIANTS.has(k)));
const fresh = [...now].filter((k) => !KNOWN.has(k));
const fixed = [...KNOWN.keys()].filter((k) => !now.has(k));
const staleInvariants = [...INVARIANTS.keys()].filter((k) => !unreachable.includes(k));
if (staleInvariants.length) {
  console.log('\nINVARIANTS THAT ARE NOW REACHABLE BY INPUT\n');
  for (const k of staleInvariants) {
    console.log(`  ${k} is reachable without a mutation — move it out of INVARIANTS.`);
  }
  console.log('\naudit:dead-branches failed — the invariant list must only shrink.\n');
  process.exit(1);
}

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
