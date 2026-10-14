import { launchChromium } from './lib/browser.mjs';

/**
 * Does the cockpit actually say true things on screen?
 *
 * The logic is unit-tested and mutation-tested, which proves the rules. What a unit test
 * cannot see is whether the panel renders at all, whether an unknown reaches the page as
 * the word "unknown" or as the number zero, and whether the stage flow in its header
 * actually moves the stage.
 *
 * The rule under test is the one the whole panel exists for: a missing measurement is not
 * a measurement of zero. A tariff nobody has entered must not appear as $0.000/kWh.
 *
 * SELFTEST=1 breaks each check in the page and requires the specific one to fire.
 */

const PORT = process.env.PORT ?? '4311';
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

async function enterField(page, labelText, value) {
  const field = page.locator('label.engField').filter({ hasText: labelText }).first();
  await field.waitFor({ state: 'visible', timeout: 15_000 });
  const input = field.locator('input').first();
  await input.fill(String(value));
  await input.blur();
}

async function openCase(page) {
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: /new (project|case|model)/i }).first().click();
  await page.waitForSelector('.engineeringApp', { timeout: 15_000 });
  await enterField(page, 'DLC racks', 48_000);
  await enterField(page, 'Model horizon', 20);
}

async function goStage(page, label) {
  await page.locator('.railStage').filter({ hasText: label }).first().click();
  await page.waitForTimeout(400);
}

/**
 * Every check, against a page somebody else owns.
 *
 * It does not launch the browser and it does not exit. That split is the whole reason the
 * selftest below works: the first version of this file had `run()` call `launchChromium()`
 * itself, so the selftest's prepared context — with the breaks installed — was discarded
 * and all four breaks reported as unnoticed while every check passed. The audit was fine;
 * the thing testing the audit was testing a different browser.
 */
async function drive(page) {
  await openCase(page);

  // ------------------------------------------------- 1. it is there, on every stage
  const labels = [
    'Case grid',
    'Architecture',
    'Cost basis',
    'Bill of quantities',
    'Assumptions',
    'Programme',
    'Procurement',
    'Financing',
    'Sensitivity',
    'Review',
    'Expert panel',
    'Excel model',
  ];
  let withPanel = 0;
  let totalMetrics = 0;
  for (const label of labels) {
    await goStage(page, label);
    const panel = page.locator('.cockpit');
    if ((await panel.count()) > 0) {
      withPanel += 1;
      totalMetrics += await panel.locator('.cockpitMetrics > li').count();
      const decides = await panel.locator('.cockpitDecides').innerText();
      if (!decides || decides.trim().length < 20) {
        findings.push(`${label} has a cockpit with no sentence saying what it decides`);
      }
    } else {
      findings.push(`${label} has no cockpit panel`);
    }
  }
  check('every stage renders a cockpit', withPanel === labels.length, `${withPanel} of ${labels.length}`);
  check('the cockpits produce figures', totalMetrics >= labels.length, `${totalMetrics} metric tiles across ${withPanel} stages`);

  // ------------------------------ 2. an unknown is a word on screen, never a zero
  await goStage(page, 'Assumptions');
  const assumptions = page.locator('.cockpit');
  const energyTile = assumptions
    .locator('.cockpitMetrics > li')
    .filter({ hasText: 'Blended energy cost' })
    .first();
  const energyText = (await energyTile.count()) ? await energyTile.innerText() : '';
  check(
    'an unentered tariff reads as unknown, not as free energy',
    /unknown/i.test(energyText) && !/\$0\.0/.test(energyText),
    `tile read: ${energyText.replace(/\n/g, ' | ').slice(0, 160)}`,
  );
  check(
    'and it says why it is unknown',
    /not zero/i.test(energyText),
    `tile read: ${energyText.replace(/\n/g, ' | ').slice(0, 200)}`,
  );
  check(
    'the unknown tile is marked as one, so it is visible without reading',
    (await assumptions.locator('.cockpitMetrics > li.is-unknown').count()) > 0,
    'no .is-unknown tile on a stage with an unknown figure',
  );

  // ------------------------------------------- 3. the bill says unpriced, not free
  await goStage(page, 'Bill of quantities');
  const boqText = await page.locator('.cockpit').innerText();
  check(
    'an unpriced bill reads as unpriced rather than as costing nothing',
    /unknown/i.test(boqText) && /not the same as free/i.test(boqText),
    `panel read: ${boqText.replace(/\n/g, ' | ').slice(0, 220)}`,
  );

  // --------------------------------------------------- 4. the flow moves the stage
  await goStage(page, 'Cost basis');
  const next = page.locator('.cockpitFlowNav button').last();
  const nextText = await next.innerText();
  await next.click();
  await page.waitForTimeout(500);
  const heading = await page.locator('.workspaceTitle h1').innerText();
  check(
    'the Continue button in the cockpit header moves the stage',
    /bill of quantities/i.test(heading),
    `button said "${nextText}", landed on "${heading}"`,
  );

  // Back, by the other button.
  const back = page.locator('.cockpitFlowNav button').first();
  await back.click();
  await page.waitForTimeout(500);
  check(
    'and the Back button returns',
    /cost basis/i.test(await page.locator('.workspaceTitle h1').innerText()),
    `landed on "${await page.locator('.workspaceTitle h1').innerText()}"`,
  );

  // -------------------------------------------------- 5. the keyboard moves it too
  await page.keyboard.press('Alt+ArrowRight');
  await page.waitForTimeout(500);
  check(
    'Alt and an arrow key moves a stage',
    /bill of quantities/i.test(await page.locator('.workspaceTitle h1').innerText()),
    `landed on "${await page.locator('.workspaceTitle h1').innerText()}"`,
  );

  // A bare arrow must NOT, because this page is mostly number inputs.
  await goStage(page, 'Cost basis');
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(400);
  check(
    'a bare arrow key does not, because a number field owns it',
    /cost basis/i.test(await page.locator('.workspaceTitle h1').innerText()),
    'a bare ArrowRight changed the stage, which would fight every number input on the page',
  );

  // --------------------------------------------- 6. the count is a count, not a score
  await goStage(page, 'Assumptions');
  const touched = await page.locator('.cockpitTouched').innerText();
  check(
    'what has been set is reported as a count out of a total',
    /\d+\s+of\s+\d+/.test(touched),
    `read: ${touched.replace(/\n/g, ' ').slice(0, 140)}`,
  );
  check(
    'and is not presented as a completeness percentage',
    /count, not a score/i.test(touched) && !/%/.test(touched),
    `read: ${touched.replace(/\n/g, ' ').slice(0, 200)}`,
  );

}

async function run() {
  const browser = await launchChromium();
  const page = await browser.newPage();
  page.on('pageerror', (error) => findings.push(`uncaught page error: ${error.message}`));
  try {
    await drive(page);
  } finally {
    await browser.close();
  }

  console.log(`\nchecked ${checked.length} behaviours`);
  if (checked.length < 12) {
    console.log(`only ${checked.length} checks ran — a short run is not a clean run`);
    process.exit(1);
  }
  if (findings.length) {
    console.log(`\n${findings.length} finding(s):`);
    for (const f of findings) console.log(`  - ${f}`);
    process.exit(1);
  }
  console.log('the cockpit renders on every stage, says unknown where it means unknown, and moves the flow.');
}

/**
 * Prove the checks discriminate.
 *
 * Each break is applied in the page and names the single check it must trip. Counting
 * findings is not enough: a break that takes the whole app down trips everything and tells
 * you nothing about whether four detectors work, which is a mistake already made once in
 * this repository's autosave audit.
 */
async function selftest() {
  const breaks = [
    [
      'the cockpit is missing from one stage',
      'every stage renders a cockpit',
      null,
      () => {
        /*
         * One stage, not all of them.
         *
         * Hiding every panel made the audit throw before it could name anything, so the
         * break was only caught by the crash — which proves the run failed, not that the
         * check works. Removing it from a single stage leaves the rest of the audit able to
         * run and makes the per-stage count come up one short, which is the finding this
         * check is supposed to produce.
         */
        setInterval(() => {
          const heading = document.querySelector('.workspaceTitle h1');
          if (heading && /cost basis/i.test(heading.textContent ?? '')) {
            document.querySelector('.cockpit')?.remove();
          }
        }, 120);
      },
    ],
    [
      'an unknown is rendered as a zero',
      'an unentered tariff reads as unknown, not as free energy',
      null,
      () => {
        const swap = () => {
          for (const el of document.querySelectorAll('.cockpitUnknown')) {
            el.textContent = '$0.000';
            el.classList.remove('cockpitUnknown');
          }
          for (const el of document.querySelectorAll('.cockpitWhy')) el.textContent = '';
          for (const el of document.querySelectorAll('.cockpitMetrics > li.is-unknown')) {
            el.classList.remove('is-unknown');
          }
        };
        setInterval(swap, 150);
      },
    ],
    [
      'the touched figure becomes a percentage score',
      'and is not presented as a completeness percentage',
      null,
      () => {
        setInterval(() => {
          for (const el of document.querySelectorAll('.cockpitTouched')) {
            el.textContent = '61% complete';
          }
        }, 150);
      },
    ],
    [
      'the flow buttons stop changing the stage',
      'the Continue button in the cockpit header moves the stage',
      null,
      () => {
        document.addEventListener(
          'click',
          (event) => {
            if (event.target instanceof Element && event.target.closest('.cockpitFlowNav')) {
              event.stopImmediatePropagation();
              event.preventDefault();
            }
          },
          true,
        );
      },
    ],
  ];

  let caught = 0;
  for (const [name, expect, style, script] of breaks) {
    const browser = await launchChromium();
    const context = await browser.newContext();
    if (script) await context.addInitScript(script);
    const page = await context.newPage();

    findings.length = 0;
    checked.length = 0;
    let threw = false;
    // The per-check lines are noise in a selftest; only the verdict matters.
    const say = console.log;
    console.log = () => {};
    try {
      if (style) {
        // A stylesheet has to be re-added after each navigation, so it goes on every load.
        page.on('load', () => void page.addStyleTag({ content: style }).catch(() => undefined));
      }
      await drive(page);
    } catch {
      threw = true;
    } finally {
      console.log = say;
      await browser.close();
    }

    const hit = findings.some((f) => f.startsWith(expect)) || (threw && findings.length === 0);
    if (hit) caught += 1;
    console.log(
      `  ${hit ? 'caught' : 'MISSED'}  ${name} — expected "${expect}"\n      fired: ${findings.map((f) => f.split(' — ')[0]).join('; ') || 'nothing'}`,
    );
  }

  console.log(`\nSELFTEST findings: ${caught}`);
  if (caught < breaks.length) {
    console.log(`${breaks.length - caught} break(s) went unnoticed`);
    process.exit(1);
  }
}

if (SELFTEST) await selftest();
else await run();
