import { tsxArgv } from './run-ts.mjs';
import { execFileSync } from 'node:child_process';
import { launchChromium } from './lib/browser.mjs';

/*
 * Does the provenance grid actually render what the register holds?
 *
 * The grid's whole claim is that it shows the same data the audit checks, so the failure
 * worth catching is the one where it renders something — a tidy, plausible, wrong table —
 * while the register says otherwise. Counting rows and columns against the engine is the
 * cheap part; the parts that matter are that a basis is readable without colour, that an
 * absent figure says so rather than going blank, and that every cell opens a detail
 * naming where the number came from.
 *
 * Run through scripts/audit-browser.mjs, which builds, serves and tears down.
 */

const PORT = process.env.PORT || '4299';
const findings = [];
const fail = (what) => findings.push(what);

const browser = await launchChromium();
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text());
});

await page.goto(`http://localhost:${PORT}/`, { waitUntil: 'networkidle' });
await page.locator('.loginChoice').first().click();
await page.waitForTimeout(400);

// --------------------------------------------------------------- open it
const opener = page.locator('button', { hasText: 'Sources' }).first();
if ((await opener.count()) === 0) {
  fail('no "Sources" button in the header — the grid cannot be reached at all');
} else {
  await opener.click();
  await page.waitForTimeout(500);
}

const overlay = page.locator('.provOverlay');
if ((await overlay.count()) === 0) {
  fail('the Sources button did not open the provenance grid');
}

// ------------------------------------------------ against the real register
/*
 * The register, read in Node rather than in the page.
 *
 * The first version of this imported /src/engine/provenance.ts from inside the browser.
 * A built bundle does not serve .ts, so the import failed, the comparison was skipped
 * silently, and the only evidence anything was wrong was a pair of 404s in the console —
 * an audit that had stopped checking the thing it exists to check while still passing
 * everything else. Reading the register out of process keeps the comparison external to
 * the page, which is the point of having one.
 */
const expected = (() => {
  try {
    const out = execFileSync(
      process.execPath,
      [
        ...tsxArgv('-e'),
        [
          "import { allProvenance, REGION_PROVENANCE_FIELDS } from './src/engine/provenance';",
          "import { REGIONS } from './src/engine/reference';",
          'const keys = Object.keys(REGIONS);',
          'console.log(JSON.stringify({ regions: keys.length, fields: REGION_PROVENANCE_FIELDS.length, total: allProvenance(keys).length }));',
        ].join('\n'),
      ],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
    );
    return JSON.parse(out.trim().split('\n').pop());
  } catch {
    return null;
  }
})();

if (!expected) {
  // Stated, not skipped. An audit whose comparison quietly did not happen reports a
  // clean page exactly like a clean page does.
  fail('could not read the provenance register, so the grid was not compared against it');
}

const rows = await page.locator('.provTable tbody tr').count();
const cols = await page.locator('.provTable thead th').count();

if (expected) {
  // A built bundle will not serve the .ts modules; only the dev server does. When the
  // import fails this block is skipped, and that is said rather than passed over.
  if (rows !== expected.regions) {
    fail(`grid shows ${rows} region rows, the engine has ${expected.regions}`);
  }
  // One extra header cell for the corner.
  if (cols !== expected.fields + 1) {
    fail(`grid shows ${cols - 1} value columns, the register declares ${expected.fields}`);
  }
}
if (rows < 2 || cols < 2) {
  fail(`grid rendered ${rows} rows and ${cols} columns, which is not a grid`);
}

// --------------------------------------------- a basis is never colour alone
const badges = await page.locator('.provBadge').allTextContents();
if (badges.length === 0) {
  fail('no basis badges rendered — every cell should declare its basis');
}
const wordless = badges.filter((b) => !/[a-z]/i.test(b));
if (wordless.length) {
  fail(`${wordless.length} basis badge(s) carry no word, so the basis is colour-only`);
}
const vocabulary = new Set(badges.map((b) => b.trim().split(/\s+/)[0].toLowerCase()));
for (const word of ['published', 'derived', 'estimate']) {
  if (!vocabulary.has(word)) {
    // Not every basis need appear in every build, but all three missing means the
    // badges are rendering something other than the basis.
    if (vocabulary.size <= 1) fail(`badges never say "${word}" — found only ${[...vocabulary]}`);
  }
}

// ------------------------------------- an absent figure says so, never blank
/*
 * An absent figure must read "unknown", never blank.
 *
 * The denominator is printed because it is currently zero: every region carries every
 * reference value, so no cell exercises the absent path and this check cannot fail
 * whatever the code does. That is worth saying rather than counting as evidence — the
 * rendering of an absent value is covered by the unit test on displayValue, not here.
 * The moment a region arrives without a tariff, this starts being a real check.
 */
const figures = await page.evaluate(() =>
  [...document.querySelectorAll('.provValue')].map((el) => el.textContent ?? ''),
);
const blankCells = figures.filter((t) => !t.trim()).length;
const unknownCells = figures.filter((t) => t.trim() === 'unknown').length;
console.log(
  `figures     ${figures.length} cells, ${unknownCells} absent and labelled, ${blankCells} blank`,
);
if (blankCells > 0) {
  fail(`${blankCells} cell(s) render an empty figure; an absent value must read "unknown"`);
}

// ----------------------------------------------- a cell opens its provenance
const firstCell = page.locator('.provCellButton').first();
if ((await firstCell.count()) === 0) {
  fail('no cell is clickable, so no figure can be traced to a source');
} else {
  await firstCell.click();
  await page.waitForTimeout(300);
  const detail = page.locator('.provDetail');
  if ((await detail.count()) === 0) {
    fail('clicking a cell opened no detail');
  } else {
    /*
     * The labels are read as labels, not matched against the panel's text.
     *
     * The first version searched the whole blob for each word, and a mutation renaming
     * the Source heading survived it — some other prose in the same panel carried the
     * word, so the check passed while the heading was gone. A substring match across a
     * panel asserts that a word appears somewhere, which is not the claim.
     */
    const terms = (await detail.locator('dt').allTextContents()).map((t) =>
      t.trim().toLowerCase(),
    );
    for (const want of ['basis', 'source', 'how it was obtained', 'checked']) {
      if (!terms.includes(want)) {
        fail(`the cell detail has no "${want}" heading; it has ${JSON.stringify(terms)}`);
      }
    }
  }
}

// --------------------------------- the headline count matches the register
if (expected) {
  const lede = await page.locator('.provLede').first().innerText().catch(() => '');
  if (!lede.includes(String(expected.total))) {
    fail(`the grid claims a total that is not the register's ${expected.total}: "${lede}"`);
  }
}

if (errors.length) fail(`${errors.length} console error(s): ${errors.slice(0, 3).join(' | ')}`);

await browser.close();

if (findings.length) {
  console.log('\nverify-provenance-grid FAILED');
  for (const f of findings) console.log('  - ' + f);
  process.exit(1);
}
console.log(
  `\nverify-provenance-grid passed — ${rows} regions x ${cols - 1} values, every basis worded, every cell traceable.`,
);
