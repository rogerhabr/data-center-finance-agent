import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';

/**
 * The landing page, which the main layout audit never sees.
 *
 * `audit-layout.mjs` clicks through the login gate as its first action, so
 * everything on the gate itself — the statement column, the sign-in panel, the
 * corpus browser, which exists nowhere else — had never been measured at any
 * width. The first run of this script found 420px of horizontal page overflow at
 * phone width coming from the corpus panel: an auto cross-axis margin on a flex
 * item cancels `align-self: stretch`, so the panel had sized itself to its
 * content and pushed the whole page sideways.
 *
 * Same four detectors as the main audit, read out of it rather than copied so
 * they cannot drift apart; only the scope moves.
 *
 * **On the corpus panel.** It renders only when the server has said the caller
 * is an admin, which needs a deployment with sign-in configured — so on a local
 * build it is absent and this script says so rather than reporting a zero it did
 * not earn. To measure it, make `whoAmI` return `{ admin: true }` and
 * `listCorpus` return fixture rows, rebuild, and run this again; the line at the
 * top tells you whether the panel was actually in frame.
 *
 *   node scripts/audit-landing.mjs        measure
 *   SELFTEST=1 node scripts/...          prove the detectors still fire
 */

const PORT = process.env.PORT ?? '4202';
const WIDTHS = [1500, 1280, 1024, 820, 600, 390];

const src = readFileSync(new URL('./audit-layout.mjs', import.meta.url), 'utf8');
const open = src.indexOf('const AUDIT = `') + 'const AUDIT = `'.length;
const AUDIT = src
  .slice(open, src.indexOf('`;\n', open))
  .replaceAll('.workspace *, .appHeader *', '.loginGate *')
  .replaceAll("el.closest('.workspace, .appHeader')", "el.closest('.loginGate')")
  .replaceAll(
    "'.outputGrid > article, .agentHeadline > div, .contestRow, .railStage, .engField'",
    "'.corpusList > li, .loginChoice, .modelCapabilities > *'",
  );

const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
const page = await browser.newPage({ viewport: { width: 1500, height: 1000 } });
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => {
  if (m.type() === 'error' && !/Failed to load resource|net::ERR_/.test(m.text())) errors.push(m.text());
});

await page.goto(`http://localhost:${PORT}/`, { waitUntil: 'networkidle' });
await page.waitForTimeout(600);

const hasCorpus = (await page.locator('.corpusBrowser').count()) === 1;
console.log(
  hasCorpus
    ? `corpus panel in frame: yes, ${await page.locator('.corpusList > li').count()} rows`
    : 'corpus panel in frame: no — it needs sign-in configured, so it was NOT measured',
);

if (process.env.SELFTEST) {
  // A deliberate defect of each kind. If any is missed, the zero below is worth
  // nothing — the detectors are scoped differently here than in the main audit
  // and that rescoping is exactly what could silently stop matching anything.
  await page.addStyleTag({
    content: `
    .loginChoice { overflow: hidden; white-space: nowrap; width: 30px; text-overflow: ellipsis; }
    .modelCapabilities > * { overflow: hidden; height: 12px; }
    .loginPanel > .eyebrow { position: relative; left: 600px; }
  `,
  });
  await page.waitForTimeout(300);
  const probe = await page.evaluate(AUDIT);
  console.log('SELFTEST kinds:', [...new Set(probe.map((p) => p.kind))].join(', ') || '(none)');
  console.log('SELFTEST findings:', probe.length);
  await browser.close();
  process.exit(0);
}

const findings = [];
for (const w of WIDTHS) {
  await page.setViewportSize({ width: w, height: 1000 });
  await page.waitForTimeout(280);

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  if (overflow > 1) findings.push({ width: w, kind: 'page-overflow', detail: overflow + 'px' });

  for (const f of await page.evaluate(AUDIT)) findings.push({ width: w, ...f });

  // The filter has to survive a needle matching nothing and one matching the
  // longest name in the list — the empty state and the widest row are both
  // layouts the default view never shows.
  if (hasCorpus) {
    const box = page.locator('.corpusBrowser input[type=search]');
    for (const needle of ['zzzzzz', 'a']) {
      await box.fill(needle);
      await page.waitForTimeout(200);
      for (const f of await page.evaluate(AUDIT)) findings.push({ width: w, filter: needle, ...f });
    }
    await box.fill('');
  }
}

const byKind = new Map();
for (const f of findings) {
  const k = `${f.kind} ${f.tag ?? ''}.${f.cls ?? ''}`.trim();
  if (!byKind.has(k)) byKind.set(k, []);
  byKind.get(k).push(f);
}

console.log(`\nlanding findings: ${findings.length}`);
for (const [kind, list] of byKind) {
  console.log(`\n  ${kind}  (${list.length})`);
  for (const f of list.slice(0, 4)) {
    console.log(`     ${f.width}px${f.filter ? ` filter="${f.filter}"` : ''}: ${f.detail} — "${f.text ?? ''}"`);
  }
}

console.log(`\napp errors: ${errors.length}`);
for (const e of errors.slice(0, 5)) console.log('   ', e);

await browser.close();
process.exit(findings.length > 0 || errors.length > 0 ? 1 : 0);
