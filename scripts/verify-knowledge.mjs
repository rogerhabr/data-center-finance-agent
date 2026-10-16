/**
 * The knowledge base panel, in a real browser.
 *
 * What a unit test cannot see: that the panel opens from the case header, says plainly
 * what it can and cannot do in this build, closes on Escape, raises no console error, and
 * does not overflow at a phone's width. The decisions it draws — drafts, scope, expiry,
 * isolation — are tested in src/knowledge and api/; this is the screen.
 *
 * A local build has no sign-in, so the signed-in data flow is not driven here: the panel
 * shows the no-sign-in state, which is what such a build must show. Said, not hidden.
 *
 *   npx vite preview --port 4321 --strictPort &   then   PORT=4321 node scripts/verify-knowledge.mjs
 *
 * SELFTEST=1 plants a sideways overflow inside the panel and a console error, and passes
 * only if both detectors catch them — a detector that has stopped matching reports a clean
 * page exactly as a clean page does.
 */
import { launchChromium } from './lib/browser.mjs';

const PORT = process.env.PORT ?? '4321';
const SELFTEST = process.env.SELFTEST === '1';
const planted = [];
const findings = [];
const check = (name, ok, detail = '') => {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${name}${ok || !detail ? '' : `: ${detail}`}`);
  if (!ok) findings.push(name);
};

const browser = await launchChromium();
for (const [label, viewport] of [['desktop', { width: 1500, height: 1000 }], ['phone', { width: 390, height: 844 }]]) {
  console.log(`\n${label} ${viewport.width}×${viewport.height}`);
  const page = await browser.newPage({ viewport });
  const errors = [];
  page.on('console', (m) => {
    if (m.type() === 'error' && !/Failed to load resource|net::ERR_/.test(m.text())) errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  await page.goto(`http://localhost:${PORT}/`, { waitUntil: 'networkidle' });
  await page.locator('.loginChoice.primaryChoice').first().click();
  await page.waitForTimeout(400);

  const button = page.locator('button.helpButton', { hasText: 'Knowledge' });
  check('the case header carries a Knowledge button', (await button.count()) === 1);
  await button.click();
  const dialog = page.getByRole('dialog', { name: 'Knowledge base' });
  check('it opens the knowledge base', await dialog.isVisible());
  const text = (await dialog.innerText()) ?? '';
  check('and says it needs sign-in, rather than showing an empty list as if it were one', /needs sign-in/.test(text), text.slice(0, 120));
  check('and that cases run on the reference tables meanwhile', /run on\s+the reference tables/.test(text));

  if (SELFTEST) {
    await page.evaluate(() => {
      const wide = document.createElement('div');
      wide.style.width = '3000px';
      wide.style.height = '4px';
      document.querySelector('.helpBody')?.appendChild(wide);
      console.error('planted by SELFTEST');
    });
  }
  /*
   * Measured where the overflow would actually be. The panel body scrolls on its own
   * (overflow-y: auto makes it scroll sideways too), so a too-wide child widens the body,
   * not the page or the shell — the first version of this measured only those two and
   * reported a planted 3000px element as fitting. The SELFTEST is what found that.
   */
  const overflow = await page.evaluate(() => {
    const shell = document.querySelector('.helpShell');
    const body = document.querySelector('.helpBody');
    const doc = document.documentElement;
    const edge = shell ? shell.getBoundingClientRect().right : window.innerWidth;
    let widest = 0;
    for (const el of shell ? shell.querySelectorAll('*') : []) {
      const r = el.getBoundingClientRect();
      if (r.width > 0) widest = Math.max(widest, r.right - edge);
    }
    return {
      page: doc.scrollWidth - doc.clientWidth,
      shell: shell ? shell.scrollWidth - shell.clientWidth : -1,
      body: body ? body.scrollWidth - body.clientWidth : -1,
      beyondShell: Math.round(widest),
      shellPastViewport: shell ? shell.getBoundingClientRect().right - window.innerWidth : -1,
    };
  });
  const fits = overflow.page <= 0 && overflow.shell <= 0 && overflow.body <= 0 && overflow.beyondShell <= 0.5 && overflow.shellPastViewport <= 0.5;
  if (SELFTEST) planted.push(['the planted overflow is caught', !fits]);
  else check('nothing overflows sideways', fits, JSON.stringify(overflow));

  for (const tab of ['Add', 'From a file', 'Entries']) {
    const t = dialog.getByRole('button', { name: tab, exact: true });
    if ((await t.count()) === 0) check(`the ${tab} tab is there`, false);
  }

  await page.keyboard.press('Escape');
  check('Escape closes it', (await dialog.count()) === 0);
  if (SELFTEST) planted.push(['the planted console error is caught', errors.some((e) => /planted by SELFTEST/.test(e))]);
  else check('no console error', errors.length === 0, errors.join(' | '));
  await page.close();
}
await browser.close();

if (SELFTEST) {
  const missed = planted.filter(([, caught]) => !caught);
  for (const [name, caught] of planted) console.log(`  ${caught ? 'ok  ' : 'FAIL'}  ${name}`);
  console.log(`\nSELFTEST findings: ${planted.length - missed.length} of ${planted.length} planted breaks caught`);
  process.exit(missed.length || findings.length ? 1 : 0);
}
console.log(findings.length ? `\n${findings.length} check(s) failed` : '\nknowledge panel checks passed');
process.exit(findings.length ? 1 : 0);
