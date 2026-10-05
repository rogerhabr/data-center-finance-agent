/**
 * Read the sensitivity grid out of a real browser and check it responds to lease term.
 *
 * The engine tests prove the valuation moves with the unexpired term. They do not prove
 * the grid on screen shows it: the axis has to be selectable, the request has to reach
 * the engine, and the numbers have to make it into the table. That seam is exactly where
 * this defect lived — the figure was computed and reported and never reached the
 * valuation — so checking it anywhere but the rendered page would be checking the half
 * that was already working.
 *
 *   node scripts/verify-sensitivity.mjs            against a preview on PORT
 *
 * It fails when any two rows of the grid are identical across every column, which is the
 * shape the defect had: lease terms past the exit year all printing the same number.
 */
import { chromium } from 'playwright';

const PORT = process.env.PORT ?? 4202;

const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
const page = await browser.newPage({ viewport: { width: 1600, height: 1200 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

await page.goto(`http://localhost:${PORT}/`, { waitUntil: 'networkidle' });
await page.locator('.loginChoice').first().click();
await page.waitForTimeout(500);

/** Click a stage in the left rail by name. */
const stage = async (re) => {
  for (const t of await page.locator('.railStage').all()) {
    if (re.test(((await t.textContent()) ?? ''))) { await t.click(); await page.waitForTimeout(400); return true; }
  }
  return false;
};

/** Fill a field by its label text. */
const set = async (re, v) => {
  const f = page.locator('label').filter({ hasText: re }).first();
  if (await f.count() === 0) return false;
  const i = f.locator('input').first();
  if (await i.count() === 0) return false;
  await i.fill(String(v)); await i.dispatchEvent('change'); await i.blur();
  await page.waitForTimeout(140);
  return true;
};

/*
 * Answer the brief and let the populate agent write the case.
 *
 * Seeding the architecture alone is not enough: without commercial terms every cell reads
 * n/a, and a grid of n/a satisfies "every row identical" for a reason that has nothing to
 * do with the lease. The first run of this check failed exactly that way, which is worth
 * saying — the harness was wrong, not the engine.
 */
await stage(/New project/i);
await set(/Project name/i, 'Sensitivity verification');
await set(/IT load/i, 10);
await set(/Liquid cooled/i, 80);
const selects = await page.locator('select').all();
if (selects[0]) await selects[0].selectOption({ index: 1 });
if (selects[1]) await selects[1].selectOption({ index: 3 });
await page.waitForTimeout(300);

const populate = page.locator('button', { hasText: /Populate the case/i }).first();
await populate.waitFor({ state: 'attached' });
for (let n = 0; n < 40 && (await populate.isDisabled()); n += 1) await page.waitForTimeout(250);
if (await populate.isDisabled()) {
  console.error('\nthe populate button never enabled — the brief is incomplete\n');
  await browser.close();
  process.exit(2);
}
await populate.click();
await page.waitForTimeout(3000);

// A fixed lease term, because a rolling book has no expiry to price.
await stage(/Assumptions/i);
await set(/lease term/i, 15);
await page.waitForTimeout(500);

await stage(/Sensitivity/i);
await page.waitForTimeout(600);

/** Choose an axis by the visible text of its option. */
const chooseAxis = async (which, label) => {
  const selects = await page.locator('select').all();
  for (const s of selects) {
    const opts = await s.locator('option').allTextContents();
    if (!opts.some((o) => new RegExp(label, 'i').test(o))) continue;
    const name = ((await s.getAttribute('name')) ?? '') + ((await s.getAttribute('id')) ?? '');
    if (which === 'row' && !/row/i.test(name) && selects.indexOf(s) !== 0) continue;
    const value = opts.find((o) => new RegExp(label, 'i').test(o));
    await s.selectOption({ label: value });
    await page.waitForTimeout(500);
    return true;
  }
  return false;
};

await chooseAxis('row', 'lease term');
await page.waitForTimeout(800);

/** The grid, as rendered: header columns and one array of cells per row. */
const grid = await page.evaluate(() => {
  const tables = [...document.querySelectorAll('table')];
  const t = tables.find((x) => /lease term/i.test(x.textContent ?? ''));
  if (!t) return null;
  const rows = [...t.querySelectorAll('tr')].map((tr) =>
    [...tr.querySelectorAll('th,td')].map((c) => (c.textContent ?? '').trim()),
  );
  return rows;
});

if (!grid || grid.length < 3) {
  console.error('\nno sensitivity grid found on the page — cannot verify\n');
  await browser.close();
  process.exit(2);
}

const header = grid[0];
const body = grid.slice(1).filter((r) => r.length === header.length && r.length > 2);
console.log('\nSENSITIVITY GRID, AS RENDERED\n');
console.log('  ' + header.join(' | '));
for (const r of body) console.log('  ' + r.join(' | '));

// Two rows identical across every column is the defect's signature.
const duplicates = [];
for (let a = 0; a < body.length; a += 1) {
  for (let b = a + 1; b < body.length; b += 1) {
    const cellsA = body[a].slice(1);
    const cellsB = body[b].slice(1);
    if (cellsA.length > 0 && cellsA.every((v, n) => v === cellsB[n])) {
      duplicates.push(`${body[a][0]} and ${body[b][0]}`);
    }
  }
}

console.log(`\n  rows ${body.length} | identical row pairs ${duplicates.length}`);
for (const d of duplicates) console.log('    identical:', d);
console.log(`  app errors ${errors.length}`);
for (const e of errors.slice(0, 3)) console.log('    !', e.slice(0, 160));

/*
 * Three of the six metrics are flat against lease term for reasons that are correct:
 * the two "without TV" IRRs exclude the sale, which is the only thing a lease longer
 * than the hold period changes, and development yield carries no exit at all. For
 * those, a distinct row is the wrong thing to demand — what the page owes the user is
 * the reason. This was reported as a bug twice precisely because the page showed a
 * constant column and said nothing, so the explanation is checked here rather than
 * trusted to exist.
 */
const chooseMetric = async (label) => {
  for (const s of await page.locator('select').all()) {
    const opts = await s.locator('option').allTextContents();
    const match = opts.find((o) => new RegExp(label, 'i').test(o));
    if (!match) continue;
    await s.selectOption({ label: match });
    await page.waitForTimeout(600);
    return true;
  }
  return false;
};

const notesOnPage = () =>
  page.evaluate(() =>
    [...document.querySelectorAll('.gridNote')].map((n) => (n.textContent ?? '').trim()),
  );

const unexplained = [];
for (const [metric, expect] of [
  ['without TV', /excludes the sale/i],
  ['Development yield', /no exit and no financing assumption/i],
]) {
  if (!(await chooseMetric(metric))) {
    unexplained.push(`${metric}: the metric could not be selected`);
    continue;
  }
  const notes = await notesOnPage();
  const text = notes.join(' ');
  console.log(`\n  ${metric} -> ${notes.length} note(s)`);
  for (const n of notes) console.log('    ' + n.slice(0, 200));
  if (!expect.test(text)) {
    unexplained.push(`${metric}: no note explaining why the column is constant`);
  }
  // A note that still prints the expression rather than the value is worse than none.
  if (text.includes('${')) unexplained.push(`${metric}: a note leaked an uninterpolated placeholder`);
}

console.log(`\n  metrics checked for an explanation 2 | unexplained ${unexplained.length}`);
for (const u of unexplained) console.log('    !', u);

await browser.close();

if (unexplained.length > 0) {
  console.log(
    '\nverify-sensitivity failed — a metric that is structurally constant against lease ' +
      'term printed a constant column with no explanation beside it. That is what the ' +
      'defect looks like to a user even when the arithmetic is right.\n',
  );
  process.exit(1);
}

if (duplicates.length > 0) {
  console.log(
    '\nverify-sensitivity failed — rows that differ only in lease term printed identical ' +
      'numbers in every column. That is the shape of the exit being blind to the ' +
      'unexpired lease.\n',
  );
  process.exit(1);
}
if (errors.length > 0) {
  console.log('\nverify-sensitivity failed — the page raised errors while building the grid.\n');
  process.exit(1);
}
console.log('\nverify-sensitivity passed — every lease-term row is distinct across the grid.\n');
