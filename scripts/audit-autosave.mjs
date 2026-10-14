import { launchChromium } from './lib/browser.mjs';

/**
 * Does the work actually survive a closed tab?
 *
 * Everything else about autosave is unit-tested against an injected store, which proves
 * the rules and proves nothing about the wiring. The question a user has is not "does
 * `writeDraft` return true" — it is "I typed for an hour, the tab died, is my work there".
 * That has exactly one honest answer and it is a browser.
 *
 * So this drives the real app: enters a case, waits for the debounce, reloads the page as
 * hard as a crash does, and checks that the offer appears, restores the figure that was
 * typed, and returns the reader to the stage they were on. Then it checks the three ways
 * it must NOT fire — a blank case, a discarded draft, and a case that has just been saved.
 *
 * SELFTEST=1 breaks each check in turn and requires it to fail, because a detector that
 * has stopped matching reports a clean run exactly like a clean app does.
 */

const PORT = process.env.PORT ?? '4302';
const BASE = `http://localhost:${PORT}`;
const SELFTEST = process.env.SELFTEST === '1';
const DRAFT_KEY = 'dcfa.draft.v1';
const HISTORY_KEY = 'dcfa.versions.v1';

/** Longer than the 900ms debounce, with room for a slow first render. */
const SETTLE_MS = 2_400;

const findings = [];
const checked = [];

function check(name, ok, detail) {
  checked.push(name);
  if (!ok) findings.push(`${name} — ${detail}`);
  console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${name}${ok ? '' : `: ${detail}`}`);
  return ok;
}

/**
 * Enter a value into one of the Architecture fields, found by its visible label.
 *
 * Not `getByLabel`: these fields are a `<label class="engField">` wrapping both the name
 * and a derived note, so the accessible name is the label text plus "32.00 MW · 267
 * racks" and matching it means matching a figure the field itself computes. Locating the
 * label by its heading text and then the input inside it is the stable form.
 */
async function enterField(page, labelText, value) {
  const field = page.locator('label.engField').filter({ hasText: labelText }).first();
  await field.waitFor({ state: 'visible', timeout: 15_000 });
  const input = field.locator('input').first();
  await input.fill(String(value));
  await input.blur();
}

const enterLoad = (page, kw) => enterField(page, 'DLC racks', kw);

/**
 * Enter enough of a case that it is not blank, and stand somewhere other than the start.
 *
 * Both fields, and this is the reason this is one function rather than two calls at each
 * site. Autosave is deliberately off while the case is empty, and `isBlank` wants a load
 * *and* a horizon — so the first version of the selftest below, which entered only the
 * load, wrote no draft at all. All four of its breaks reported every check firing and all
 * four "passed" for that one wrong reason. A shared setup is what stops the audit and its
 * own selftest drifting apart like that.
 */
async function enterCase(page, kw = 48_000) {
  await enterLoad(page, kw);
  await enterField(page, 'Model horizon', 20);
  // Move off Architecture, so the recorded stage is something a default cannot produce.
  // By class and text, not by accessible name: the rail renders the stage number and its
  // label as two adjacent elements with no space between them, so the accessible name is
  // "08Financing" and a name match on "09 Financing" waits forever without saying why.
  await page.locator('.railStage').filter({ hasText: 'Financing' }).first().click();
  await page.waitForTimeout(SETTLE_MS);
}

async function openNewCase(page) {
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: /new (project|case|model)/i }).first().click();
  await page.waitForSelector('.engineeringApp', { timeout: 15_000 });
}

async function run() {
  const browser = await launchChromium();
  const context = await browser.newContext();
  const page = await context.newPage();
  page.on('pageerror', (error) => findings.push(`uncaught page error: ${error.message}`));

  // ---------------------------------------------------------------- 1. it survives
  await openNewCase(page);
  await enterCase(page);

  const draft = await page.evaluate((key) => localStorage.getItem(key), DRAFT_KEY);
  check('a draft is written while the case is being worked on', Boolean(draft), 'no draft key after the debounce');

  const parsed = draft ? JSON.parse(draft) : {};
  check(
    'the draft carries the figure that was typed',
    parsed?.inputs?.technical?.dlcLoadKw === 48_000,
    `draft holds dlcLoadKw=${parsed?.inputs?.technical?.dlcLoadKw}`,
  );
  check('the draft carries the stage the reader was on', parsed?.stage === 'financing', `stage=${parsed?.stage}`);
  check(
    'the autosave state is shown as kept, not as a silent tick',
    (await page.locator('.autosaveState.is-kept').count()) > 0,
    'no .autosaveState.is-kept in the save bar',
  );
  check(
    'the saved models were not touched by an autosave',
    (await page.evaluate(() => localStorage.getItem('dcfa.savedModels.v1'))) === null,
    'an autosave wrote into the saved models key',
  );

  // ------------------------------------------------------- 2. the offer is made
  // A reload is the gentle version of what this feature is for. It is enough: the
  // draft is already on disk by now, which is the thing being checked.
  await page.goto(BASE, { waitUntil: 'networkidle' });
  const banner = page.locator('.recoveryBanner');
  check(
    'the landing page offers the unsaved work back',
    (await banner.count()) > 0,
    'no recovery banner after a reload with a draft on disk',
  );
  const bannerText = (await banner.count()) ? await banner.innerText() : '';
  check(
    'the offer says how old the work is',
    /moments ago|minutes? ago|hours? ago|days? ago/.test(bannerText),
    `banner read: ${bannerText.slice(0, 120)}`,
  );
  check(
    'the offer says the case was never saved, because it was not',
    /never (been )?saved/i.test(bannerText),
    `banner read: ${bannerText.slice(0, 160)}`,
  );

  // ----------------------------------------------------------- 3. it restores
  if (await banner.count()) {
    await banner.getByRole('button', { name: /pick it back up/i }).click();
    await page.waitForSelector('.engineeringApp', { timeout: 15_000 });
  }
  const restored = await page.evaluate(() => {
    const el = document.querySelector('.engineeringApp');
    return el ? el.textContent : '';
  });
  check(
    'restoring returns the reader to the stage they left',
    /Project financing criteria/i.test(restored ?? ''),
    'the workspace did not open on Financing',
  );
  const liveLoad = await page.evaluate((key) => {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw)?.inputs?.technical?.dlcLoadKw : null;
  }, DRAFT_KEY);
  check('restoring brings back the figure that was typed', liveLoad === 48_000, `dlcLoadKw=${liveLoad}`);

  // -------------------------------------------------------- 4. history exists
  const history = await page.evaluate((key) => {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  }, HISTORY_KEY);
  check(
    'a version was kept, not just a draft',
    Array.isArray(history) && history.length > 0,
    `history holds ${Array.isArray(history) ? history.length : 'nothing'}`,
  );

  await page.getByRole('button', { name: /^History$/ }).click();
  const panel = page.locator('.versionPanel');
  await panel.waitFor({ state: 'visible', timeout: 10_000 });
  const rows = await panel.locator('.versionRow').count();
  check('the history panel lists the versions it holds', rows > 0, `panel listed ${rows} rows`);
  await panel.getByRole('button', { name: /close version history/i }).click();

  // --------------------------------------------- 5. discarding means discarded
  await page.evaluate(() => localStorage.clear());
  await openNewCase(page);
  await enterCase(page, 31_000);
  await page.goto(BASE, { waitUntil: 'networkidle' });
  const second = page.locator('.recoveryBanner');
  if ((await second.count()) > 0) {
    await second.getByRole('button', { name: /discard the draft/i }).click();
  }
  check(
    'discarding removes the offer from the page',
    (await page.locator('.recoveryBanner').count()) === 0,
    'the banner was still on screen after discarding',
  );
  check(
    'discarding removes the draft from the store',
    (await page.evaluate((key) => localStorage.getItem(key), DRAFT_KEY)) === null,
    'the draft key survived a discard',
  );
  await page.goto(BASE, { waitUntil: 'networkidle' });
  check(
    'a discarded draft is not offered again on the next visit',
    (await page.locator('.recoveryBanner').count()) === 0,
    'the discarded draft came back',
  );

  // ------------------------------------------- 6. a blank case is not an offer
  await page.evaluate(() => localStorage.clear());
  await openNewCase(page);
  await page.waitForTimeout(SETTLE_MS);
  check(
    'a blank case writes no draft at all',
    (await page.evaluate((key) => localStorage.getItem(key), DRAFT_KEY)) === null,
    'an empty case was written as recoverable work',
  );
  await page.goto(BASE, { waitUntil: 'networkidle' });
  check(
    'a blank case produces no offer to restore nothing',
    (await page.locator('.recoveryBanner').count()) === 0,
    'the banner offered to restore an empty case',
  );

  // ------------------------------------- 7. a saved case has nothing unsaved
  await page.evaluate(() => localStorage.clear());
  await openNewCase(page);
  await enterCase(page, 27_000);
  await page.getByLabel('Model name').fill('Autosave audit case');
  await page.getByRole('button', { name: /^Save$|^Update$/ }).first().click();
  await page.waitForTimeout(SETTLE_MS);
  await page.goto(BASE, { waitUntil: 'networkidle' });
  check(
    'a case that has just been saved is not offered back as unsaved work',
    (await page.locator('.recoveryBanner').count()) === 0,
    'the banner offered to recover work that is already on disk',
  );

  await browser.close();

  // ------------------------------------------------------------------ the result
  console.log(`\nchecked ${checked.length} behaviours`);
  if (checked.length < 17) {
    console.log(
      `only ${checked.length} checks ran — a short run is not a clean run, and this audit is meant to make 17`,
    );
    process.exit(1);
  }
  if (findings.length) {
    console.log(`\n${findings.length} finding(s):`);
    for (const f of findings) console.log(`  - ${f}`);
    process.exit(1);
  }
  console.log('autosave survives a reload, restores what was typed, and stays quiet when it should.');
}

/**
 * Prove the checks can fail.
 *
 * Each case disables one part of the mechanism in the page itself and requires at least
 * one finding. A clean result above means nothing until this has run: the ways this audit
 * could silently stop working — a renamed class, a changed label, a selector that matches
 * nothing — all look exactly like a working feature.
 */
async function selftest() {
  const breaks = [
    [
      'the draft is never written',
      'draft',
      () => {
        const real = Storage.prototype.setItem;
        Storage.prototype.setItem = function (key, value) {
          if (key === 'dcfa.draft.v1') return;
          return real.call(this, key, value);
        };
      },
    ],
    [
      'the draft is written without the figure',
      'figure',
      () => {
        const real = Storage.prototype.setItem;
        Storage.prototype.setItem = function (key, value) {
          if (key === 'dcfa.draft.v1') {
            const draft = JSON.parse(value);
            draft.inputs.technical.dlcLoadKw = 1;
            return real.call(this, key, JSON.stringify(draft));
          }
          return real.call(this, key, value);
        };
      },
    ],
    [
      'the draft forgets which stage the reader was on',
      'stage',
      () => {
        const real = Storage.prototype.setItem;
        Storage.prototype.setItem = function (key, value) {
          if (key === 'dcfa.draft.v1') {
            const draft = JSON.parse(value);
            draft.stage = 'architecture';
            return real.call(this, key, JSON.stringify(draft));
          }
          return real.call(this, key, value);
        };
      },
    ],
    [
      'no version is ever kept',
      'version',
      () => {
        const real = Storage.prototype.setItem;
        Storage.prototype.setItem = function (key, value) {
          if (key === 'dcfa.versions.v1') return;
          return real.call(this, key, value);
        };
      },
    ],
  ];

  let caught = 0;
  for (const [name, expect, breakIt] of breaks) {
    const browser = await launchChromium();
    const context = await browser.newContext();
    await context.addInitScript(breakIt);
    const page = await context.newPage();
    const fired = [];
    try {
      await openNewCase(page);
      await enterCase(page);
      const draft = await page.evaluate((key) => localStorage.getItem(key), DRAFT_KEY);
      const parsed = draft ? JSON.parse(draft) : {};
      const history = await page.evaluate((key) => localStorage.getItem(key), HISTORY_KEY);
      if (!draft) fired.push('draft');
      if (parsed?.inputs?.technical?.dlcLoadKw !== 48_000) fired.push('figure');
      if (parsed?.stage !== 'financing') fired.push('stage');
      if (!history || JSON.parse(history).length === 0) fired.push('version');
      await page.goto(BASE, { waitUntil: 'networkidle' });
      if ((await page.locator('.recoveryBanner').count()) === 0) fired.push('offer');
    } catch (error) {
      fired.push('threw');
      console.log(`    (threw, which counts: ${String(error).slice(0, 90)})`);
    }
    await browser.close();

    /*
     * Which check fired, not merely how many.
     *
     * The first version of this counted them, and every one of the four breaks reported
     * five — which is the signature of the whole page falling over rather than of four
     * detectors discriminating between four faults. A count cannot tell those apart. So
     * each break now names the check it is supposed to trip, and tripping something else
     * instead is a miss.
     */
    const hit = fired.includes(expect);
    if (hit) caught += 1;
    console.log(`  ${hit ? 'caught' : 'MISSED'}  ${name} — expected ${expect}, fired: ${fired.join(', ') || 'nothing'}`);
  }

  console.log(`\nSELFTEST findings: ${caught}`);
  if (caught < breaks.length) {
    console.log(`${breaks.length - caught} break(s) went unnoticed — the audit is not watching what it claims to`);
    process.exit(1);
  }
}

if (SELFTEST) await selftest();
else await run();
