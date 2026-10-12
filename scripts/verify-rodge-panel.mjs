import { launchChromium } from './lib/browser.mjs';

/*
 * Rodge's panel, in a browser.
 *
 * This is the surface the championship submission is filmed against, so the failure worth
 * catching is the one where it looks finished and is not: a mode selector that does not
 * select, a start button that does nothing visible, a failure that renders as silence.
 *
 * There is no database and no model key here, so a run cannot be started for real. That
 * is not a limitation to work around — it is the most important case to check. A
 * deployment without a backend must say so, because a panel that quietly does nothing is
 * indistinguishable from an agent with nothing to say, and that is exactly what a judge
 * would see if the demo environment were misconfigured.
 */

const PORT = process.env.PORT || '4299';
const findings = [];
const fail = (what) => findings.push(what);

const browser = await launchChromium();
const page = await browser.newPage({ viewport: { width: 1400, height: 950 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => {
  if (m.type() === 'error' && !m.text().includes('Failed to load resource')) errors.push(m.text());
});

await page.goto(`http://localhost:${PORT}/`, { waitUntil: 'networkidle' });
await page.locator('.loginChoice').first().click();
await page.waitForTimeout(400);

// ------------------------------------------------------------------- reachable
const opener = page.locator('button', { hasText: 'Rodge' }).first();
if ((await opener.count()) === 0) {
  fail('no "Rodge" button in the header — the agent cannot be reached at all');
} else {
  await opener.click();
  await page.waitForTimeout(400);
}
if ((await page.locator('.rodgeOverlay').count()) === 0) {
  fail('the Rodge button opened no panel');
}

// -------------------------------------------- both modes, visible before a goal
const modes = page.locator('.rodgeMode');
const modeCount = await modes.count();
if (modeCount !== 2) {
  fail(`expected both modes on the first screen, found ${modeCount}`);
} else {
  const labels = (await modes.allTextContents()).join(' ').toLowerCase();
  for (const want of ['supervised', 'autonomous']) {
    if (!labels.includes(want)) fail(`the mode selector never says "${want}"`);
  }
  // Each mode must say what it changes. A selector whose options are two words is a
  // setting a reader guesses at, and the choice here is about authority.
  for (let i = 0; i < modeCount; i += 1) {
    const text = (await modes.nth(i).innerText()).trim();
    if (text.split(/\s+/).length < 8) {
      fail(`mode ${i + 1} does not explain what it changes: "${text}"`);
    }
  }
}

// The selector must actually select, and the default must be the cautious one.
const onAtStart = await page.locator('.rodgeMode.is-on').innerText().catch(() => '');
if (!onAtStart.toLowerCase().includes('supervised')) {
  fail(`the default mode is not Supervised, it is "${onAtStart.split('\n')[0]}"`);
}
await modes.nth(1).click();
await page.waitForTimeout(150);
const onAfter = await page.locator('.rodgeMode.is-on').innerText().catch(() => '');
if (!onAfter.toLowerCase().includes('autonomous')) {
  fail('clicking Autonomous did not change the selected mode');
}
await modes.nth(0).click();
await page.waitForTimeout(150);

// ------------------------------------------------------- the goal and the start
const goal = page.locator('#rodge-goal');
if ((await goal.count()) === 0) {
  fail('no goal field, so no run can be described');
} else {
  const start = page.locator('.rodgeStart button');
  if (!(await start.isDisabled())) {
    fail('Start is enabled with no goal typed, so an empty run can be created');
  }
  await goal.fill('Size the Dubai case and tell me whether it clears a 1.3 minimum DSCR');
  await page.waitForTimeout(150);
  if (await start.isDisabled()) {
    fail('Start is still disabled after a goal was typed');
  }

  // ------------------------------------------- the case that matters most here
  await start.click();
  await page.waitForTimeout(1200);
  const problem = page.locator('.rodgeProblem');
  if ((await problem.count()) === 0) {
    fail(
      'starting a run against a deployment with no backend produced no visible outcome — ' +
        'silence is indistinguishable from an agent with nothing to say',
    );
  } else {
    const text = (await problem.innerText()).trim();
    if (text.split(/\s+/).length < 6) {
      fail(`the failure message says almost nothing: "${text}"`);
    }
  }
}

/*
 * The run-time controls cannot be reached here, and that is said rather than skipped.
 *
 * The unattended switch, the timeline, the plan panel and the approval gate all live
 * inside the run view, which needs a database and a model key. This environment has
 * neither. Asserting they are absent would pass whether or not they exist; asserting
 * they are present would fail for the wrong reason. So the audit states the boundary,
 * and the rule behind the switch is unit-tested in shouldAutoAdvance instead.
 */
const runViewReachable = (await page.locator('.rodgeControls').count()) > 0;
console.log(
  `coverage    run-view controls ${runViewReachable ? 'reachable' : 'NOT reachable here (no backend) — timeline, plan, gate and unattended switch are unchecked in this audit'}`,
);
if (runViewReachable) {
  // If a backend ever is present, check the things that only exist with one.
  const auto = page.locator('.rodgeAuto input');
  if ((await auto.count()) === 0) {
    fail('no way to let a run continue on its own — a demo would need a click per step');
  } else if (await auto.isChecked()) {
    fail('a run continues unattended by default, which nobody asked for');
  }
}

if (errors.length) {
  fail(`${errors.length} console error(s): ${errors.slice(0, 3).join(' | ')}`);
}

// --------------------------------------------------- escape closes it, as Help does
await page.keyboard.press('Escape');
await page.waitForTimeout(300);
if ((await page.locator('.rodgeOverlay').count()) !== 0) {
  fail('Escape does not close the panel');
}

await browser.close();

if (findings.length) {
  console.log('\nverify-rodge-panel FAILED');
  for (const f of findings) console.log('  - ' + f);
  process.exit(1);
}
console.log(
  '\nverify-rodge-panel passed — both modes on screen one and selectable, ' +
    'Supervised the default, an unconfigured backend reported rather than swallowed.',
);
