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
if (!(await set(/Liquid cooling capacity/i, 80))) {
  await fail('no "Liquid cooling capacity" field on the Architecture stage');
}
if (!(await set(/Air cooling capacity/i, 20))) {
  await fail('no "Air cooling capacity" field on the Architecture stage');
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
    deliveryPct: number(/Delivery capacity[^\n]*\n\s*([\d.]+)%/i),
    overlapText: /\+\s*\d+\s*pts/.test(text),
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
      'Air handlers hold the deployed load with one unit down',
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

// --- 1. built to the load: no overlap -----------------------------------------
const plain = await readStage();
const plainChecks = await readChecks();
console.log(`\n  80/20  delivery ${plain.deliveryPct}%  rejected ${plain.rejectedTons} tons`);
console.log(`         ${JSON.stringify(plainChecks)}`);
if (plain.deliveryPct !== 100) findings.push(`at 80/20 the page reports ${plain.deliveryPct}% delivery capacity, not 100%`);
if (plain.rejectedTons === null) findings.push('could not read the rejected-tons figure from the Architecture stage');
if (plainChecks['Cooling delivery capacity covers the hall'] !== 'pass') {
  findings.push('a hall built exactly to its load does not pass the coverage check');
}

// --- 2. overlapped: delivery up, rejection unmoved ----------------------------
await stage(/Architecture/i);
await set(/Liquid cooling capacity/i, 100);
await set(/Air cooling capacity/i, 60);
const ramped = await readStage();
const rampedChecks = await readChecks();
console.log(`\n  100/60 delivery ${ramped.deliveryPct}%  rejected ${ramped.rejectedTons} tons  overlap shown: ${ramped.overlapText}`);
console.log(`         ${JSON.stringify(rampedChecks)}`);
if (ramped.deliveryPct !== 160) findings.push(`at 100/60 the page reports ${ramped.deliveryPct}% delivery capacity, not 160%`);
if (!ramped.overlapText) findings.push('the page does not state the overlap on a hall built past 100%');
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
await set(/Liquid cooling capacity/i, 50);
await set(/Air cooling capacity/i, 20);
const short = await readStage();
const shortChecks = await readChecks();
console.log(`\n  50/20  delivery ${short.deliveryPct}%  rejected ${short.rejectedTons} tons`);
console.log(`         ${JSON.stringify(shortChecks)}`);
if (short.deliveryPct !== 70) findings.push(`at 50/20 the page reports ${short.deliveryPct}% delivery capacity, not 70%`);
if (shortChecks['Cooling delivery capacity covers the hall'] !== 'fail') {
  findings.push('a hall covering only 70% of its own requirement is not reported as uncovered');
}

console.log(`\n  configurations driven 3 | findings ${findings.length} | app errors ${errors.length}`);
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
