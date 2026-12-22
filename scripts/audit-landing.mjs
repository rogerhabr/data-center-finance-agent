import { launchChromium } from './lib/browser.mjs';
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
 * Same detectors as the main audit, read out of it rather than copied so they
 * cannot drift apart; only the scope moves. Read as text, though, which is not
 * the same thing as imported — see the unescaping note below it.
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
/*
 * The terminator is matched without assuming the line ending. Searching for a literal "`;\n"
 * returns -1 on a CRLF checkout — which this repository gets on Windows, having no .gitattributes
 * — and `slice(open, -1)` then quietly returns the whole rest of the file instead of the literal.
 * The guard below caught that as unknown escape sequences; it is the terminator that was wrong,
 * not the source it was reading.
 */
const rest = src.slice(open);
const close = rest.search(/`;\r?\n/);
if (close < 0) throw new Error('audit-landing cannot find the end of AUDIT in audit-layout.mjs');
const raw = rest.slice(0, close);

/*
 * A text copy of a template literal is not the string that literal evaluates to, and the
 * difference silently deleted three detectors here.
 *
 * `AUDIT` is a template literal, so its source spells the digit class `[\\d.]` to put one
 * backslash in the evaluated string. Read as text, both backslashes survive — and
 * `[\\d.]` is a character class of backslash and full stop, which matches no digit at all.
 * So on this page `channels()` and `rgba()` parsed every colour to an empty array, every
 * contrast ratio came out `NaN`, and `NaN < 1.5` and `NaN < 4.5` are both false: the
 * `invisible-text`, `low-contrast` and `low-contrast-placeholder` detectors could not fire
 * on the landing page under any circumstances. The gate's colours had never been measured,
 * and the script reported a clean page for it.
 *
 * Unescaping is the whole fix for the escapes AUDIT has today. The guard below is for the
 * ones it does not: a `\n` or `\s` added to that literal later would come through here as
 * two characters and quietly change the meaning of whatever it sits in, which is the same
 * class of failure and just as invisible. It is cheap to refuse instead. The real cure is
 * to export AUDIT from a module both scripts import, rather than slicing it out of source.
 *
 * The expectation in the self-test below is what stops it coming back: `invisible-text` is
 * in the required kinds, so a regex that has stopped matching fails the run by name.
 */
const unknownEscapes = [...new Set(raw.match(/\\./gs) ?? [])].filter((e) => e !== '\\\\');
if (unknownEscapes.length > 0) {
  console.error(
    `audit-landing cannot copy AUDIT out of audit-layout.mjs as text: it now contains the ` +
      `escape sequence(s) ${unknownEscapes.map((e) => JSON.stringify(e)).join(', ')}, which a ` +
      'template literal would collapse and this copy would not. Export AUDIT from a shared ' +
      'module, or extend the unescaping here deliberately.\n',
  );
  process.exit(1);
}

const AUDIT = raw
  .replaceAll('\\\\', '\\')
  .replaceAll('.workspace *, .appHeader *', '.loginGate *')
  .replaceAll("el.closest('.workspace, .appHeader')", "el.closest('.loginGate')")
  .replaceAll(
    "'.outputGrid > article, .agentHeadline > div, .contestRow, .railStage, .engField'",
    "'.corpusList > li, .loginChoice, .modelCapabilities > *'",
  );

const browser = await launchChromium();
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

/**
 * A deliberate defect of each kind, asserted per kind.
 *
 * The detectors are scoped differently here than in the main audit, and that rescoping is
 * exactly what could silently stop matching anything — so a clean run on this page is
 * worth nothing until these fire. This block ended in an unconditional `process.exit(0)`,
 * like the one in `audit-layout.mjs`, and reported a pass whatever it caught.
 *
 * Turning that into an assertion found that the pass was already hollow in three separate
 * ways. One was not a probe at all but the detectors themselves: every colour parser
 * arrived here with its digit class double-escaped, so no contrast finding could be raised
 * on this page under any circumstances — see the unescaping note at the top of this file.
 * The other two were probes injecting nothing:
 *
 *  - `.modelCapabilities > * { height: 12px }` never clipped anything, because
 *    `.modelCapabilities span` carries `min-height: 92px` and a min-height floors the used
 *    height whatever `height` says. Overriding both is what makes the box actually short.
 *  - `.loginChoice { text-overflow: ellipsis }` reported `clipped-x` but never `truncated`,
 *    because the `truncated` detector requires an element with no element children and a
 *    `.loginChoice` is a grid of three spans. The probe has to sit on the leaf that holds
 *    the text.
 *
 * So this mode had been proving two kinds while claiming to prove each one — which is the
 * failure mode it exists to catch, in the thing meant to catch it.
 *
 * Not proven here: `page-overflow`, which is measured outside `AUDIT` by comparing the
 * document's scroll width (the first run of this script found 420px of it at phone width,
 * so it has earned its place, but nothing below breaks it), and `overlap`,
 * `low-contrast` and `low-contrast-placeholder`, which nothing below injects.
 */
const SELFTEST_DEFECTS = [
  {
    kind: 'clipped-x',
    what: 'a login choice squeezed to 30px with its overflow hidden',
    css: '.loginChoice { overflow: hidden; white-space: nowrap; width: 30px; }',
  },
  {
    kind: 'truncated',
    // On the <b> rather than on the button: `truncated` only fires for an element with no
    // element children, which is the leaf holding the text.
    what: 'a login choice label ellipsised at 20px',
    css: '.loginChoice b { text-overflow: ellipsis; overflow: hidden; white-space: nowrap; width: 20px; }',
  },
  {
    kind: 'clipped-y',
    // min-height as well as height: the rule it overrides sets a 92px floor, and a floor
    // beats a height.
    what: 'a capability tile clamped to 12px tall with its overflow hidden',
    css: '.modelCapabilities > * { overflow: hidden; height: 12px !important; min-height: 0 !important; }',
  },
  {
    kind: 'escapes-parent',
    what: 'the panel eyebrow shoved 600px past the right edge of its panel',
    css: '.loginPanel > .eyebrow { position: relative; left: 600px; }',
  },
  {
    kind: 'invisible-text',
    what: 'the panel heading painted the same colour as the panel behind it',
    css: '.loginPanel h2 { color: #0d1b26 !important; background: #0d1b26 !important; }',
  },
];

if (process.env.SELFTEST) {
  // What the page says before anything is broken. Printed, not asserted: this script
  // gates on any finding at all, so a kind already present is a real defect to fix rather
  // than a reason to fail the mode that proves the detectors work. It is marked
  // unattributable below instead of counted as proof.
  const before = await page.evaluate(AUDIT);
  const preExisting = new Set(before.map((p) => p.kind));
  console.log(
    `SELFTEST baseline before breaking anything: ${before.length} finding(s)` +
      (preExisting.size ? ` — ${[...preExisting].join(', ')}` : ''),
  );

  await page.addStyleTag({
    content: SELFTEST_DEFECTS.map((d) => `/* ${d.kind}: ${d.what} */\n    ${d.css}`).join('\n'),
  });
  await page.waitForTimeout(300);
  const probe = await page.evaluate(AUDIT);
  const caught = new Set(probe.map((p) => p.kind));
  console.log('SELFTEST kinds:', [...caught].join(', ') || '(none)');
  console.log('SELFTEST findings:', probe.length);

  const verdict = (d) =>
    !caught.has(d.kind) ? 'MISSED' : preExisting.has(d.kind) ? 'unattributable' : 'caught';
  for (const d of SELFTEST_DEFECTS) {
    console.log(`   ${verdict(d).padEnd(15)} ${d.kind.padEnd(16)} ${d.what}`);
  }
  const missed = SELFTEST_DEFECTS.filter((d) => !caught.has(d.kind));
  await browser.close();

  if (missed.length > 0) {
    console.log(
      `\nSELFTEST FAILED — ${missed.length} of ${SELFTEST_DEFECTS.length} detector(s) did not ` +
        `fire: ${missed.map((d) => d.kind).join(', ')}.\n` +
        missed.map((d) => `  ${d.kind}: nothing was reported for ${d.what}\n    ${d.css}`).join('\n') +
        '\nEither the detector has stopped matching, or the selector the probe breaks no ' +
        'longer exists on this page — a probe that injects nothing proves nothing. Fix ' +
        'whichever it is; do not delete the expectation to make this pass.\n',
    );
    process.exit(1);
  }
  console.log(
    `\nSELFTEST PASSED — all ${SELFTEST_DEFECTS.length} detectors fired: ` +
      `${SELFTEST_DEFECTS.map((d) => d.kind).join(', ')}. Not proven by this run: ` +
      'page-overflow, overlap, low-contrast, low-contrast-placeholder.\n',
  );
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
