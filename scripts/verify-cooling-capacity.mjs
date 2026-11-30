/**
 * Drive the cooling capacity overlap in a real browser and check what it reports.
 *
 *   node scripts/verify-cooling-capacity.mjs      against a preview on PORT
 *
 * The engine tests prove the overlap arithmetic. They cannot prove any of this: that the
 * two capacity fields exist on the Architecture stage and accept a number, that typing
 * one reaches the engine, that the overlap is reported on screen, or that the figures the
 * user reads beside them move the way the model says. That seam is where the lease-term
 * defect lived — a quantity computed correctly, reported correctly, and never reaching
 * the thing it was supposed to drive — so it is checked here rather than assumed.
 *
 * What it asserts, in the browser, on one case taken through three configurations:
 *
 *   - both capacity fields are present and writable;
 *   - raising them past 100% is accepted and the overlap is stated;
 *   - heat rejection does not move when the overlap does, which is the invariant the
 *     whole feature rests on and the one a reviewer will go looking for;
 *   - delivery plant does move, so the overlap is visibly buying something;
 *   - a hall built below its requirement is reported as uncovered rather than cheaper.
 */
import { launchChromium } from './lib/browser.mjs';

const PORT = process.env.PORT ?? 4202;

const browser = await launchChromium();
const page = await browser.newPage({ viewport: { width: 1600, height: 1400 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text());
});

const fail = async (why) => {
  console.error(`\nverify-cooling-capacity could not run: ${why}\n`);
  await browser.close();
  process.exit(2);
};

await page.goto(`http://localhost:${PORT}/`, { waitUntil: 'networkidle' });
await page.locator('.loginChoice').first().click();
await page.waitForTimeout(500);

/** Click a stage in the left rail by name. */
const stage = async (re) => {
  for (const t of await page.locator('.railStage').all()) {
    if (re.test((await t.textContent()) ?? '')) {
      await t.click();
      await page.waitForTimeout(400);
      return true;
    }
  }
  return false;
};

/** Set a numeric field by its label text. Returns false when the field is absent. */
const set = async (re, value) => {
  const field = page.locator('label').filter({ hasText: re }).first();
  if ((await field.count()) === 0) return false;
  const input = field.locator('input').first();
  if ((await input.count()) === 0) return false;
  await input.fill(String(value));
  await input.dispatchEvent('change');
  await input.blur();
  await page.waitForTimeout(220);
  return true;
};

// A populated case, so the capacities have a real load to be a share of.
await stage(/New project/i);
await set(/Project name/i, 'Cooling capacity verification');
await set(/IT load/i, 40);
await set(/Liquid cooled/i, 80);
const selects = await page.locator('select').all();
if (selects[0]) await selects[0].selectOption({ index: 1 });
if (selects[1]) await selects[1].selectOption({ index: 3 });
await page.waitForTimeout(300);

const populate = page.locator('button', { hasText: /Populate the case/i }).first();
await populate.waitFor({ state: 'attached' });
for (let n = 0; n < 40 && (await populate.isDisabled()); n += 1) await page.waitForTimeout(250);
if (await populate.isDisabled()) await fail('the populate button never enabled');
await populate.click();
await page.waitForTimeout(3000);

await stage(/Architecture/i);
await page.waitForTimeout(500);

// The fields have to exist before anything else is worth checking.
if (!(await set(/^Liquid cooling/i, 80))) {
  // Matched on the prefix, not the whole label: the field has been "Liquid cooling
  // capacity" and is now "Liquid cooling — built for", and an exact match on either is a
  // check that stops checking the day somebody renames a box. That is what happened.
  await fail('no "Liquid cooling …" field on the Architecture stage');
}
if (!(await set(/^Air cooling/i, 20))) {
  await fail('no "Air cooling …" field on the Architecture stage');
}

/**
 * Read the figures this check reasons about straight off the rendered page.
 *
 * Taken from the Architecture stage's own text rather than from the engine, because the
 * whole point is to check what a reader sees. Rejection is read from the installed
 * cooling plant figure, which is the one on screen that must not move.
 */
const readStage = async () => {
  await stage(/Architecture/i);
  await page.waitForTimeout(350);
  const text = await page.evaluate(() => document.body.innerText);
  const number = (re) => {
    const m = text.match(re);
    return m ? Number(m[1].replace(/,/g, '')) : null;
  };
  return {
    /*
     * What the page states about delivery, in the words it actually uses.
     *
     * It does not headline a delivery-capacity percentage, and that is deliberate: the
     * comment on the figure in ArchitectureStage.tsx says so — "The IT load is the
     * figure, never the sum of the two capacities… Headlining the sum (140%) read as a
     * facility declared at 140% of its load." So the reader asks for what is there:
     *
     *   over-built   "The 60 points of overlap are extra delivery plant…" + "24,000 kW spare"
     *   exact        "Built exactly to the requirement, so neither path has ramp headroom."
     *   under-built  "Below 100%: 30 points of the hall has nothing to cool it."
     *                and the advice: "delivery capacity total 70% of the hall's…"
     *
     * This is the SECOND time this reader has asked the page for words it does not say —
     * see the note on `rejectedTons` below for the first. Both times the symptom was
     * identical: null every time, and four findings that were all the check's own. A
     * reader that cannot find its figure must be suspected before the product is.
     */
    overlapPts: number(/([\d.]+)\s*points of overlap/i),
    spareKw: number(/([\d,]+)\s*kW spare/i),
    shortfallPts: number(/Below 100%:\s*([\d.]+)\s*points/i),
    shortfallDeliveryPct: number(/delivery capacity total\s*([\d.]+)%/i),
    builtExactly: /Built exactly to the requirement/i.test(text),
    // "11,373 tons rejected · 14,217 tons installed". The rejected figure is the duty
    // before redundancy, which is the one pinned to the IT load and so the one the
    // invariant is about. A first draft of this matched "Installed cooling", which the
    // page does not say, and read null three times out of three — the check reported
    // four findings that were all its own.
    rejectedTons: number(/([\d,]+)\s*tons rejected/i),
    installedTons: number(/([\d,]+)\s*tons installed/i),
    text,
  };
};

const readChecks = async () => {
  await stage(/Review/i);
  await page.waitForTimeout(700);
  return page.evaluate(() => {
    /*
     * A check renders as:
     *   <div><span>LABEL</span><b>PASS<em>value</em></b><small>detail</small></div>
     *
     * So the verdict is the leading token of the <b>, and it has to be read from the
     * row that *is* the check rather than from any ancestor containing the label. Taking
     * the first `div` whose text includes the label matches the outermost container on
     * the page, whose text includes the word "fail" from some other check entirely — so
     * every verdict read as a failure and this script reported findings against a
     * feature that was working. Matching the deepest element carrying the label, then
     * its own row, is what makes the reading mean anything.
     */
    const out = {};
    for (const key of [
      'Cooling delivery capacity covers the hall',
      'Each path carries the load already deployed on it',
      'Heat rejection struck on the total IT load',
      'Fan walls hold the deployed hall load with one unit down',
      'Electrical room CRAHs cover the UPS and switchgear losses',
    ]) {
      const carrying = [...document.querySelectorAll('span, td, th, b, em, small, div')].filter(
        (e) => (e.textContent ?? '').trim() === key,
      );
      const label = carrying[carrying.length - 1];
      if (!label) {
        out[key] = 'absent';
        continue;
      }
      const row = label.closest('tr') ?? label.parentElement;
      const verdict = row?.querySelector('b')?.textContent ?? '';
      const m = verdict.match(/^\s*(PASS|FAIL|WARN|NOTE|STOP)/i);
      out[key] = m ? m[1].toLowerCase() : 'unknown';
    }
    return out;
  });
};

const findings = [];

/*
 * What the two driven shares imply, so the expectation is derived from the configuration
 * rather than written beside it. Hardcoding "60" next to a 100/60 case means editing the
 * case silently stops testing anything; these cannot drift from the shares above them.
 */
const overlapPtsOf = (liquid, air) => Math.max(0, liquid + air - 100);
const shortfallPtsOf = (liquid, air) => Math.max(0, 100 - (liquid + air));

// --- 1. built to the load: no overlap -----------------------------------------
const plain = await readStage();
const plainChecks = await readChecks();
console.log(`\n  80/20  exact: ${plain.builtExactly}  spare: ${plain.spareKw} kW  rejected ${plain.rejectedTons} tons`);
console.log(`         ${JSON.stringify(plainChecks)}`);
// 80 + 20 = 100: built exactly to the requirement, so the page says so and offers no spare.
if (!plain.builtExactly) {
  findings.push('at 80/20 the page does not say the hall is built exactly to its requirement');
}
if (plain.spareKw !== null) {
  findings.push(`at 80/20 the page reports ${plain.spareKw} kW spare on a hall with no overlap`);
}
if (plain.rejectedTons === null) findings.push('could not read the rejected-tons figure from the Architecture stage');
if (plainChecks['Cooling delivery capacity covers the hall'] !== 'pass') {
  findings.push('a hall built exactly to its load does not pass the coverage check');
}

// --- 2. overlapped: delivery up, rejection unmoved ----------------------------
await stage(/Architecture/i);
await set(/^Liquid cooling/i, 100);
await set(/^Air cooling/i, 60);
const ramped = await readStage();
const rampedChecks = await readChecks();
console.log(`\n  100/60 overlap ${ramped.overlapPts} pts  spare ${ramped.spareKw} kW  rejected ${ramped.rejectedTons} tons`);
console.log(`         ${JSON.stringify(rampedChecks)}`);
// 100 + 60 = 160: sixty points of overlap, stated in points and bought in kW of plant.
if (ramped.overlapPts !== overlapPtsOf(100, 60)) {
  findings.push(
    `at 100/60 the page states ${ramped.overlapPts} points of overlap, not ${overlapPtsOf(100, 60)}`,
  );
}
if (ramped.spareKw === null) {
  findings.push('the page does not state the spare delivery plant on a hall built past 100%');
}
if (rampedChecks['Cooling delivery capacity covers the hall'] !== 'pass') {
  findings.push('an overlapped hall is not reported as covering itself');
}
if (rampedChecks['Heat rejection struck on the total IT load'] !== 'pass') {
  findings.push('the heat-rejection invariant does not pass on an overlapped hall');
}
// The invariant, measured on screen: rejection must not follow the overlap.
if (plain.rejectedTons !== null && ramped.rejectedTons !== null) {
  if (ramped.rejectedTons !== plain.rejectedTons) {
    findings.push(
      `rejected duty moved from ${plain.rejectedTons} to ${ramped.rejectedTons} tons when only the ` +
        'delivery overlap changed — rejection is following the overlap, which buys plant for heat that does not exist',
    );
  }
}

// --- 3. undercovered: reported, and not cheaper -------------------------------
await stage(/Architecture/i);
await set(/^Liquid cooling/i, 50);
await set(/^Air cooling/i, 20);
const short = await readStage();
const shortChecks = await readChecks();
console.log(`\n  50/20  short ${short.shortfallPts} pts  of ${short.shortfallDeliveryPct}% delivered  rejected ${short.rejectedTons} tons`);
console.log(`         ${JSON.stringify(shortChecks)}`);
// 50 + 20 = 70: thirty points uncovered, and the advice states the 70% it did deliver.
// This is the one configuration where the page does put a delivery percentage on screen,
// so it is the one place that figure can honestly be asserted.
if (short.shortfallPts !== shortfallPtsOf(50, 20)) {
  findings.push(
    `at 50/20 the page reports ${short.shortfallPts} points uncovered, not ${shortfallPtsOf(50, 20)}`,
  );
}
if (short.shortfallDeliveryPct !== 50 + 20) {
  findings.push(
    `at 50/20 the advice states delivery capacity totalling ${short.shortfallDeliveryPct}%, not ${50 + 20}%`,
  );
}
if (shortChecks['Cooling delivery capacity covers the hall'] !== 'fail') {
  findings.push('a hall covering only 70% of its own requirement is not reported as uncovered');
}

/*
 * --- 4. the air cooling rubric ------------------------------------------------
 *
 * Its own section because it is the one part of the cooling model whose load is not IT
 * load: the UPS and switchgear rooms reject conversion and distribution losses, and the
 * engine carried no electrical room cooling at all until the rubric existed. Driven in
 * the browser because the fields have to exist, accept a figure and reach the engine —
 * which no engine test can show.
 */
await stage(/Architecture/i);
await set(/^Liquid cooling/i, 80);
await set(/^Air cooling/i, 20);

const airFields = [
  /Fan wall unit/i,
  /UPS efficiency/i,
  /Switchgear and distribution loss/i,
  /Electrical room CRAH/i,
];
for (const re of airFields) {
  const present = (await page.locator('label').filter({ hasText: re }).count()) > 0;
  if (!present) findings.push(`the Air cooling rubric has no field matching ${re}`);
}

/** The electrical room heat the rubric reports, kW. */
const electricalHeat = async () => {
  await stage(/Architecture/i);
  await page.waitForTimeout(350);
  const text = await page.evaluate(() => document.body.innerText);
  const m = text.match(/([\d,]+)\s*kW of UPS and switchgear loss/i);
  return m ? Number(m[1].replace(/,/g, '')) : null;
};

await set(/UPS efficiency/i, 97);
const good = await electricalHeat();
await set(/UPS efficiency/i, 91);
const poor = await electricalHeat();
console.log(`\n  electrical room heat: ${good} kW at 97% UPS, ${poor} kW at 91%`);
if (good === null || poor === null) {
  findings.push('the Air cooling rubric does not report the electrical room heat');
} else if (!(poor > good)) {
  findings.push(
    `a worse UPS did not raise the electrical room heat (${good} -> ${poor} kW), so the ` +
      'efficiency is not reaching the loss calculation',
  );
}

// An all-air hall: the case the rubric exists for, where the liquid fields describe a
// path that is not there.
await set(/UPS efficiency/i, 96);
await set(/DLC racks/i, 0);
await set(/^Air cooling/i, 100);
await set(/^Liquid cooling/i, 0);
await stage(/Architecture/i);
await page.waitForTimeout(400);
const allAirText = await page.evaluate(() => document.body.innerText);
if (!/all-air hall/i.test(allAirText)) {
  findings.push('a hall with no liquid load is not reported as an all-air hall');
}
const allAirChecks = await readChecks();
console.log(`  all-air: ${JSON.stringify(allAirChecks)}`);
if (allAirChecks['Cooling delivery capacity covers the hall'] !== 'pass') {
  findings.push('an all-air hall at 100% air capacity does not pass the coverage check');
}
if (allAirChecks['Heat rejection struck on the total IT load'] !== 'pass') {
  findings.push('the rejection invariant does not hold on an all-air hall');
}

/*
 * A check this script names but cannot find is a finding, not a blank.
 *
 * The fan wall verdict was read by its old label after the check was renamed, so it came
 * back "absent" on every configuration and nothing complained — the verification had
 * quietly stopped covering it. A detector that has stopped matching reports nothing
 * exactly like a clean page.
 */
for (const [label, verdicts] of [
  ['plain 80/20', plainChecks],
  ['overlapped 100/60', rampedChecks],
  ['undercovered 50/20', shortChecks],
  ['all-air', allAirChecks],
]) {
  for (const [key, status] of Object.entries(verdicts)) {
    if (status === 'absent') {
      findings.push(`on ${label} the check "${key}" was not on the page at all — renamed or removed?`);
    }
  }
}

console.log(`\n  configurations driven 4 | findings ${findings.length} | app errors ${errors.length}`);
for (const f of findings) console.log('    !', f);
for (const e of errors.slice(0, 3)) console.log('    ! app error:', e.slice(0, 160));

await browser.close();

if (findings.length || errors.length) {
  console.log(
    '\nverify-cooling-capacity failed — the capacity overlap does not behave on screen the ' +
      'way the engine says it does, or the page raised an error driving it.\n',
  );
  process.exit(1);
}
console.log('\nverify-cooling-capacity passed — overlap reported, rejection unmoved, shortfall caught.\n');
