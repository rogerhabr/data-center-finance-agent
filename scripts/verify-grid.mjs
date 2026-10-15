import { launchChromium } from './lib/browser.mjs';

/**
 * Does the case grid say true things on screen, and does a cell edit reach the ledger?
 *
 * The grid model and the ledger are unit-tested and mutation-tested, which proves the
 * rules. What a unit test cannot see is whether the table renders every row, whether a
 * value typed into a cell is written through the same path a form uses and comes back
 * as a hand edit with no source, whether the basis editor refuses a published basis with
 * nothing to cite, and whether an unchanged blur leaves the extractor's or populator's
 * entry alone rather than turning it into a hand edit.
 *
 * SELFTEST=1 installs three breaks in the page and requires the one check aimed at each
 * to fire, so a detector that has stopped matching cannot report a clean grid.
 */

const PORT = process.env.PORT ?? '4313';
const BASE = `http://localhost:${PORT}`;
const SELFTEST = process.env.SELFTEST === '1';

const findings = [];
const checked = [];

function check(name, ok, detail) {
  checked.push(name);
  if (!ok) findings.push(`${name} — ${detail}`);
  console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${name}${ok ? '' : `: ${detail}`}`);
  return ok;
}

async function goStage(page, label) {
  await page.locator('.railStage').filter({ hasText: label }).first().click();
  await page.waitForTimeout(400);
}

/** Populate a ten-megawatt case from the brief, then land on the grid. */
async function populate(page) {
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: /new (project|case|model)/i }).first().click();
  await page.waitForSelector('.engineeringApp', { timeout: 15_000 });
  await goStage(page, 'New project');
  const brief = page.locator('.populateBrief');
  await brief.locator('label.field').filter({ hasText: 'Project name' }).locator('input').fill('Grid proof');
  const load = brief.locator('label.field').filter({ hasText: 'IT load' }).locator('input');
  await load.fill('10');
  await load.blur();
  await brief.locator('button.populateApply').click();
  await page.locator('.populateDone button', { hasText: /case grid/i }).click();
  await page.waitForSelector('.caseGridTable', { timeout: 15_000 });
}

const row = (page, label) => page.locator('.caseGridRow').filter({ has: page.locator('th[scope="row"] b', { hasText: new RegExp(`^${label}$`) }) }).first();

async function drive(page) {
  await populate(page);

  // ------------------------------------------------------------ 1. every row is there
  const rows = await page.locator('.caseGridRow').count();
  check('the grid shows every input on the case', rows >= 110, `${rows} rows`);
  const chip = async (state) => Number((await page.locator(`.caseGridFilter.is-${state} em`).innerText()).replace(/,/g, ''));
  const tally = { published: await chip('published'), derived: await chip('derived'), estimated: await chip('estimated'), unrecorded: await chip('unrecorded') };
  check('the tally adds up to the rows', tally.published + tally.derived + tally.estimated + tally.unrecorded === rows, JSON.stringify(tally));
  check('a populated case has recorded fields and unrecorded ones, both', tally.estimated + tally.derived + tally.published > 20 && tally.unrecorded > 20, JSON.stringify(tally));

  // ------------------------------------------- 2. the populator's entry is on screen
  const cooling = row(page, 'Cooling technology');
  check('a populated field names the populator as its author', /populator/.test(await cooling.innerText()), (await cooling.innerText()).replace(/\n/g, ' | ').slice(0, 160));

  // -------------------------------------------- 3. a cell edit is a hand edit, recorded
  const gearing = row(page, 'Gearing');
  const input = gearing.locator('td.num input');
  const before = await input.inputValue();
  const irrBefore = await page.locator('.caseGridStrip li[data-probe="equityIrr"] b').innerText();
  await input.fill(String(Number(before) + 3));
  await input.blur();
  await page.waitForTimeout(300);
  const afterEdit = await row(page, 'Gearing').innerText();
  check('a value typed into a cell is recorded as a hand edit', /by hand/.test(afterEdit) && /no source stated/i.test(afterEdit), afterEdit.replace(/\n/g, ' | ').slice(0, 200));
  // The chip is set in capitals by CSS, and innerText reports it so; matched without case.
  const irrAfter = await page.locator('.caseGridStrip li[data-probe="equityIrr"] b').innerText();
  check('the strip recomputed: the equity IRR moved with the gearing', irrBefore !== irrAfter && irrBefore !== '' && !/unknown/.test(irrAfter), `before ${irrBefore}, after ${irrAfter}`);
  await page.waitForTimeout(1_200);
  const movesText = await row(page, 'Gearing').locator('.caseGridMoves').innerText();
  check('the moves cell says gearing moves the equity IRR, measured', /Equity IRR/.test(movesText), movesText.slice(0, 160));
  const nameMoves = await row(page, 'Project name').locator('.caseGridMoves').innerText();
  check('a text field reads as not measured, not as moving nothing', /not measured/.test(nameMoves), nameMoves.slice(0, 80));
  check('and a hand edit is an estimate, not a better basis', /estimated/i.test(afterEdit), afterEdit.replace(/\n/g, ' | ').slice(0, 200));

  // ----------------------------------- 4. it reached the case: the form shows the value
  await goStage(page, 'Assumptions');
  const form = page.locator('.assumptionRow').filter({ hasText: 'Debt / equity' }).first();
  const formValue = (await form.count()) ? await form.locator('input').first().inputValue() : '';
  check('the edit reached the assumptions form through the same write path', Number(formValue) === Number(before) + 3, `form reads ${formValue}, expected ${Number(before) + 3}`);
  await goStage(page, 'Case grid');

  // ----------------------------------------- 5. published needs a source to be stated
  await row(page, 'Gearing').locator('.caseGridBasis').click();
  const editor = page.locator('.caseGridStanding');
  await editor.waitFor({ state: 'visible', timeout: 5_000 });
  await editor.locator('select').selectOption('published');
  await editor.locator('input[type="text"]').fill('');
  const record = editor.locator('button', { hasText: 'Record' });
  check('a published basis with no source cannot be recorded', await record.isDisabled(), 'Record was enabled with an empty source');
  await editor.locator('input[type="text"]').fill('Lender term sheet, clause 4.2');
  check('and can be once a source is stated', !(await record.isDisabled()), 'Record stayed disabled with a source');
  await record.click();
  await page.waitForTimeout(300);
  const recorded = await row(page, 'Gearing').innerText();
  check('the stated basis and source are on the row', /published/i.test(recorded) && /clause 4\.2/.test(recorded), recorded.replace(/\n/g, ' | ').slice(0, 200));

  // ----------------------------------- 6. an unchanged blur does not overwrite the record
  const again = row(page, 'Gearing').locator('td.num input');
  await again.focus();
  await again.blur();
  await page.waitForTimeout(200);
  check('blurring a cell unchanged keeps its record', /published/i.test(await row(page, 'Gearing').innerText()), 'the published entry became a hand edit');

  // ------------------------------------------------------------- 7. filters and find
  await page.locator('.caseGridFilter.is-published').click();
  const shown = await page.locator('.caseGridRow').count();
  const shownPublished = await page.locator('.caseGridRow.is-published').count();
  check('the published filter shows only published rows', shown === shownPublished && shown >= 1, `${shown} shown, ${shownPublished} published`);
  await page.locator('.caseGridFilter', { hasText: /^All/ }).click();
  await page.locator('.caseGridFind input').fill('tariff');
  const found = await page.locator('.caseGridRow th[scope="row"] b').allInnerTexts();
  check('find narrows to matching fields', found.length >= 1 && found.every((t) => /tariff/i.test(t)), found.join(' | ').slice(0, 160));
  await page.locator('.caseGridFind input').fill('');

  // -------------------------------------------------------- 8. an option cell writes
  const select = row(page, 'Electrical redundancy').locator('td.num select');
  await select.selectOption('2N');
  await page.waitForTimeout(300);
  const redundancy = await row(page, 'Electrical redundancy').innerText();
  check('a choice cell writes and is recorded as a hand edit', /by hand/.test(redundancy), redundancy.replace(/\n/g, ' | ').slice(0, 160));
}

async function run() {
  const browser = await launchChromium();
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  try {
    await drive(page);
  } finally {
    await browser.close();
  }
  check('the page raised no errors', errors.length === 0, errors.join(' | ').slice(0, 300));
  console.log(`\n${checked.length} checks, ${findings.length} findings`);
  if (checked.length < 17) {
    console.log('fewer checks ran than this audit makes; a silent skip is a failure');
    process.exit(1);
  }
  if (findings.length) {
    for (const f of findings) console.log(`  - ${f}`);
    process.exit(1);
  }
}

/*
 * Three breaks, each installed in the page before the app loads, each aimed at one check.
 * A detector that stopped matching would pass every break, which is why they exist.
 */
const BREAKS = [
  {
    name: 'the strip frozen at its first reading',
    expect: 'the strip recomputed',
    script: () => {
      const frozen = new Map();
      new MutationObserver(() => {
        for (const b of document.querySelectorAll('.caseGridStrip li b')) {
          const key = b.parentElement.getAttribute('data-probe');
          if (!frozen.has(key)) frozen.set(key, b.textContent);
          else if (b.textContent !== frozen.get(key)) b.textContent = frozen.get(key);
        }
      }).observe(document, { subtree: true, childList: true, characterData: true });
    },
  },
  {
    name: 'a hand edit shown as the populator',
    expect: 'a value typed into a cell is recorded as a hand edit',
    script: () => {
      new MutationObserver(() => {
        for (const el of document.querySelectorAll('.caseGridRow td small')) {
          if (/by hand/.test(el.textContent)) el.textContent = el.textContent.replace('by hand', 'the populator');
        }
      }).observe(document, { subtree: true, childList: true, characterData: true });
    },
  },
  {
    name: 'Record enabled with no source',
    expect: 'a published basis with no source cannot be recorded',
    script: () => {
      new MutationObserver(() => {
        for (const b of document.querySelectorAll('.caseGridStandingActions button[disabled]')) b.removeAttribute('disabled');
      }).observe(document, { subtree: true, childList: true, attributes: true });
    },
  },
  {
    name: 'the published filter leaking other rows',
    expect: 'the published filter shows only published rows',
    script: () => {
      new MutationObserver(() => {
        const on = document.querySelector('.caseGridFilter.is-published.is-on');
        if (!on) return;
        for (const r of document.querySelectorAll('.caseGridRow.is-published')) r.classList.remove('is-published');
      }).observe(document, { subtree: true, childList: true, attributes: true });
    },
  },
];

async function selftest() {
  let caught = 0;
  for (const b of BREAKS) {
    findings.length = 0;
    checked.length = 0;
    const browser = await launchChromium();
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await context.addInitScript(b.script);
    const page = await context.newPage();
    console.log(`\nbreak: ${b.name}`);
    try {
      await drive(page);
    } catch (error) {
      console.log(`  drive threw: ${error.message.split('\n')[0]}`);
    } finally {
      await browser.close();
    }
    const hit = findings.some((f) => f.startsWith(b.expect));
    console.log(`  ${hit ? 'caught' : 'MISSED'}  ${b.expect}`);
    if (hit) caught += 1;
  }
  console.log(`\nSELFTEST findings: ${caught}`);
  if (caught < BREAKS.length) {
    console.log(`the grid audit caught ${caught} of its ${BREAKS.length} deliberate breaks`);
    process.exit(1);
  }
}

if (SELFTEST) await selftest();
else await run();
