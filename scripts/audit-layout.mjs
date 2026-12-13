import { launchChromium } from './lib/browser.mjs';

/**
 * Does the text fit the boxes?
 *
 * Page-level horizontal overflow is already tested. This asks the narrower and
 * more damaging question: inside the page, is anything clipped, truncated or
 * sitting on top of something else? A capex figure cut off at "$97,346," is a
 * wrong number as far as the reader is concerned, and nothing in a unit test
 * can see it.
 */

const PORT = process.env.PORT ?? '4202';
const WIDTHS = [1500, 1280, 1024, 820, 600, 390];

const AUDIT = `(() => {
  const out = [];
  const seen = new Set();
  const push = (kind, el, detail, extra) => {
    const cls = String(el.className || '').split(' ').slice(0, 2).join('.');
    const key = kind + '|' + el.tagName + '.' + cls + '|' + detail;
    if (seen.has(key)) return;
    seen.add(key);
    // The extra field carries the colour pair for a contrast finding. Without it the
    // report names the element but not what is wrong with it, leaving the reader to
    // reproduce the measurement in devtools before changing a single declaration.
    // No backticks in here: this function is inside a template literal.
    out.push({ kind, tag: el.tagName, cls, detail, text: (el.textContent || '').trim().slice(0, 48), ...(extra || {}) });
  };

  const inWorkspace = (el) => el.closest('.workspace, .appHeader');

  for (const el of document.querySelectorAll('.workspace *, .appHeader *')) {
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    // Screen-reader-only content is clipped on purpose: a 1x1 box with
    // clip-path is how text is kept in the accessibility tree and off the
    // screen. Nothing readable fits in three pixels, so a box that small is
    // hidden by intent rather than by accident.
    if (r.width < 3 || r.height < 3) continue;

    // 1. Clipped content: the box hides more than it shows.
    const hiddenX = el.scrollWidth - el.clientWidth;
    const hiddenY = el.scrollHeight - el.clientHeight;
    const clipsX = cs.overflowX === 'hidden' || cs.overflowX === 'clip';
    const clipsY = cs.overflowY === 'hidden' || cs.overflowY === 'clip';
    // A form control scrolls its own content with the caret, so a long value in
    // a text box is reachable. A div with overflow:hidden is not — the reader
    // has no way to see what was cut. Only the second is a defect.
    const nativeScroller = /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName);
    if (clipsX && hiddenX > 1 && !nativeScroller) push('clipped-x', el, hiddenX + 'px hidden');
    if (clipsY && hiddenY > 1 && cs.textOverflow !== 'ellipsis') push('clipped-y', el, hiddenY + 'px hidden');

    // 2. Ellipsis truncation: legitimate, but it means a value is unreadable.
    if (cs.textOverflow === 'ellipsis' && hiddenX > 1 && el.children.length === 0) {
      push('truncated', el, hiddenX + 'px cut');
    }

    /*
     * 4. Ink outside its own box, with nothing clipping it.
     *
     * The three detectors above all measure boxes: one needs overflow:hidden,
     * one needs an ellipsis, and the third compares a child's border box to its
     * parent's. None of them sees text that simply paints past the edge of the
     * element holding it, because the element's own rect does not move when its
     * text spills. That is a whole class of defect this audit was blind to, and
     * it shipped one: a grid track collapsed to 39px, "Cover ratio denominator"
     * drew 35px outside it over the control beside it, and the audit reported
     * the page clean at every one of the six widths.
     *
     * The measurement is the painted text rather than the box — a Range over
     * the element's own text nodes. Leaves only: on a container the Range spans
     * every descendant, so a legitimately positioned child would read as spill.
     */
    const textOnly = el.children.length === 0 && el.firstChild?.nodeType === 3 && el.textContent.trim();
    if (textOnly && !clipsX && cs.textOverflow !== 'ellipsis') {
      const range = document.createRange();
      range.selectNodeContents(el);
      const ink = range.getBoundingClientRect();
      // Two pixels of tolerance, matching the escapes-parent rule below:
      // sub-pixel text metrics routinely put a glyph a fraction past the edge.
      const spill = Math.round(Math.max(ink.right - r.right, r.left - ink.left));
      if (spill > 2) push('text-outside-box', el, spill + 'px of text outside a ' + Math.round(r.width) + 'px box');
    }

    // 3. A child sticking out of a parent that is not scrollable.
    const parent = el.parentElement;
    if (parent && inWorkspace(parent)) {
      const pcs = getComputedStyle(parent);
      const pr = parent.getBoundingClientRect();
      const scrolls = /auto|scroll/.test(pcs.overflowX + pcs.overflowY);
      const positioned = cs.position === 'absolute' || cs.position === 'fixed';
      if (!scrolls && !positioned && pr.width > 0) {
        const spill = Math.round(r.right - pr.right);
        if (spill > 2) push('escapes-parent', el, spill + 'px past its parent .' + String(parent.className).split(' ')[0]);
      }
    }
  }

  // 5. Text the reader cannot read, because it is nearly the colour behind it.
  //
  // The gap this closes. Every field on the New project stage rendered its value at
  // 1.15:1 — near-black on a near-black panel, invisible rather than merely dim — and
  // this audit reported zero findings, because it measured boxes and not colour. A
  // detector that cannot see the defect in front of it reports a clean page exactly like
  // a clean page does.
  //
  // The 4.5:1 floor is WCAG AA for body text, relaxed to 3:1 for large text, which is
  // the standard's own distinction rather than one invented here. Below 1.5:1 is
  // reported separately as invisible, because that is a different failure from dim: it
  // is text nobody can read at all, and it is what shipped.
  const luminance = (rgb) => {
    const [r, g, b] = rgb.map((v) => {
      const c = v / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const channels = (value) => (String(value).match(/[\\d.]+/g) || []).slice(0, 3).map(Number);
  // Alpha kept, because dropping it was the whole problem: a 6% cyan wash over a dark panel
  // read as opaque cyan, and every label on it was reported as unreadable.
  const rgba = (value) => {
    const n = (String(value).match(/[\\d.]+/g) || []).map(Number);
    return { c: n.slice(0, 3), a: n.length > 3 ? n[3] : 1 };
  };
  const contrast = (fg, bg) => {
    const [hi, lo] = [luminance(fg), luminance(bg)].sort((a, b) => b - a);
    return (hi + 0.05) / (lo + 0.05);
  };
  // The nearest ancestor that actually paints something, since a transparent box shows
  // whatever is behind it rather than its own background.
  const painted = (el) => {
    // Every translucent layer between the text and the first opaque background, composited
    // in the order a browser paints them. Anything else compares text against a colour that
    // is not behind it.
    const layers = [];
    let node = el;
    while (node) {
      const { c, a } = rgba(getComputedStyle(node).backgroundColor);
      if (a > 0) {
        layers.push({ c, a });
        if (a >= 1) break;
      }
      node = node.parentElement;
    }
    const opaque = layers.length > 0 && layers[layers.length - 1].a >= 1 ? layers.pop().c : [0, 0, 0];
    let base = opaque;
    for (let i = layers.length - 1; i >= 0; i -= 1) {
      const { c, a } = layers[i];
      base = [0, 1, 2].map((k) => c[k] * a + base[k] * (1 - a));
    }
    return base;
  };

  for (const el of document.querySelectorAll('.workspace *, .appHeader *')) {
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 3 || r.height < 3) continue;

    const isField = /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName);
    const ownText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim().length > 0);
    if (!isField && !ownText) continue;
    if (isField && !el.value && !el.getAttribute('placeholder')) continue;

    /*
     * Disabled controls are exempt, and this is not a loophole.
     *
     * WCAG 1.4.3 excludes inactive user interface components from the contrast minimum,
     * because a disabled control is meant to read as unavailable and the greying is how it
     * says so. This audit reported the disabled Populate button at 2.68:1, and it was
     * listed as a defect to fix until the rule was read: raising it to 4.5:1 would make a
     * button that does nothing look like one that works.
     *
     * Checked on an ancestor too, since disabling a fieldset greys its contents without
     * setting the attribute on each one.
     */
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') continue;
    if (el.closest('fieldset[disabled], [aria-disabled=true]')) continue;

    /*
     * Only where the background behind the text is not in doubt.
     *
     * getComputedStyle gives the styles, not the pixel actually painted, and walking up
     * for the first opaque ancestor is wrong whenever something in between paints a
     * gradient, an overlay or a coloured bar the text sits on top of. Run over all text it
     * produced 77 invisible-text findings on a page where every one of them was legible:
     * bright cyan and amber labels reported at 1.00:1 because the walk found a background
     * that is not what is behind them.
     *
     * A false positive here is worse than a miss, because it is the audit crying wolf
     * about colour — and the next person turns the check off. So it is restricted to a
     * form control, or an element painting its own background, where the pair really is
     * foreground-on-background. That covers what shipped: the field values on the New
     * project stage at 1.15:1.
     *
     * Not covered, and worth saying: prose, badges and anything sitting on a gradient. A
     * contrast regression in those is still invisible to this audit.
     */


    const size = parseFloat(cs.fontSize) || 12;
    const bold = Number(cs.fontWeight) >= 700;
    // WCAG's own definition of large text: 18.66px, or 14px when bold.
    const large = size >= 18.66 || (bold && size >= 14);
    const floor = large ? 3 : 4.5;
    const bg = painted(el);
    /*
     * Composite the text colour over what is behind it, because a translucent foreground is
     * not the colour it names.
     *
     * The background was already composited through its layers; the foreground was not.
     * channels() keeps the first three numbers and drops alpha, so a text colour of
     * rgba(16, 16, 16, 0.3) was measured as opaque near-black and reported far darker than
     * anything actually painted. The same asymmetry, in the opposite direction, as the bug
     * that made a 6% cyan wash read as opaque cyan.
     */
    const over = (value, behind) => {
      const { c, a } = rgba(value);
      return [0, 1, 2].map((k) => c[k] * a + behind[k] * (1 - a));
    };
    const ratio = contrast(over(cs.color, bg), bg);
    const asRgb = (ch) => 'rgb(' + ch.map((v) => Math.round(v)).join(',') + ')';
    const pair = { fg: cs.color, bg: asRgb(bg) };
    if (ratio < 1.5) push('invisible-text', el, ratio.toFixed(2) + ':1', pair);
    else if (ratio < floor) push('low-contrast', el, ratio.toFixed(2) + ':1 needs ' + floor + ':1', pair);

    if (isField && el.getAttribute('placeholder')) {
      const ph = getComputedStyle(el, '::placeholder');
      if (ph && ph.color) {
        const phRatio = contrast(over(ph.color, bg), bg);
        if (phRatio < 4.5) {
          push('low-contrast-placeholder', el, phRatio.toFixed(2) + ':1 needs 4.5:1', { fg: ph.color, bg: asRgb(bg) });
        }
      }
    }
  }

  // 4. Overlapping siblings that both carry text.
  const rows = [...document.querySelectorAll('.outputGrid > article, .agentHeadline > div, .contestRow, .railStage, .engField')];
  for (let i = 0; i < rows.length; i++) {
    for (let j = i + 1; j < rows.length; j++) {
      const a = rows[i].getBoundingClientRect();
      const b = rows[j].getBoundingClientRect();
      if (rows[i].parentElement !== rows[j].parentElement) continue;
      const overlapX = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      const overlapY = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (overlapX > 2 && overlapY > 2) {
        push('overlap', rows[i], 'overlaps a sibling by ' + Math.round(overlapX) + 'x' + Math.round(overlapY));
      }
    }
  }
  return out;
})()`;

const browser = await launchChromium();
const page = await browser.newPage({ viewport: { width: 1500, height: 1000 } });
const appErrors = [];
page.on('console', (m) => {
  if (m.type() !== 'error') return;
  const t = m.text();
  if (!/Failed to load resource|net::ERR_/.test(t)) appErrors.push(t);
});
page.on('pageerror', (e) => appErrors.push('pageerror: ' + e.message));

await page.goto(`http://localhost:${PORT}/`, { waitUntil: 'networkidle' });
/*
 * Named, not positional.
 *
 * This read `.loginChoice` `.first()`, which meant the audit's entry into the app depended
 * on the ORDER of the landing choices. Adding a choice above it silently sent the whole
 * run somewhere else — in this case into the voice assistant's panel, where every subsequent click hit
 * a modal overlay and the audit died on a timeout rather than reporting anything. A
 * fixture that selects by position is a fixture that breaks on an unrelated change.
 */
await page.locator('.loginChoice.primaryChoice').first().click();
await page.waitForTimeout(500);

const set = async (re, v) => {
  const f = page.locator('label.engField').filter({ has: page.locator('span', { hasText: re }) }).first();
  if (await f.count() === 0) return;
  const i = f.locator('input');
  await i.fill(String(v)); await i.dispatchEvent('change'); await i.blur();
  await page.waitForTimeout(90);
};
/**
 * A pass over the untouched case, before anything is filled in.
 *
 * The sweep below runs on a seeded case, which means every screen that exists only
 * *before* a case is populated was invisible to this audit for its whole life. The New
 * project brief is one of them, and it shipped with its field values at 1.15:1 — black
 * text on a black panel, unreadable rather than merely dim — while this audit reported a
 * clean page. It was not that the detectors missed it. They never saw the screen.
 */
const pristineFindings = [];
for (const t of await page.locator('.railStage').all()) {
  const name = ((await t.textContent()) ?? '').replace(/\s+/g, ' ').trim();
  await t.click();
  await page.waitForTimeout(260);
  const pristineFound = await page.evaluate(AUDIT);
  if (process.env.TRACE) console.log('    pristine', name, '->', pristineFound.length);
  for (const f of pristineFound) {
    pristineFindings.push({ width: 1500, stage: `${name} (untouched)`, ...f });
  }
}
/*
 * Back to Architecture, which is where the rest of this script expects to be.
 *
 * The pristine pass walks the rail and would otherwise leave the app on the last stage it
 * clicked. It did: the self-test probes target fields that only exist on Architecture, and
 * running them on New project dropped the self-test from 124 findings to 6 while still
 * reporting a pass. A self-test that quietly stops testing is worse than none.
 */
for (const t of await page.locator('.railStage').all()) {
  if (/Architecture/i.test((await t.textContent()) ?? '')) { await t.click(); break; }
}
await page.waitForTimeout(260);
if (process.env.TRACE) console.log('  pristine pass:', pristineFindings.length, 'findings over', (await page.locator('.railStage').count()), 'stages');

// A big, awkward case: nine-figure numbers everywhere and a long name.
// `^PUE` rather than the full label: the field has been "Design PUE" and is now
// "PUE, annual", and an exact match on either is a layout audit that stops auditing the
// day somebody renames a box.
for (const [re, v] of [[/direct.liquid|DLC/i, 400000], [/air/i, 100000], [/horizon/i, 30], [/^PUE\b/i, 1.15]]) await set(re, v);
await page.locator('.actionBar button', { hasText: /Seed cost basis/ }).click().catch(() => {});
await page.waitForTimeout(700);

/**
 * Self-test: a deliberate defect of each kind the audit claims to find.
 *
 * It asserts, and it exits non-zero when it fails. It did not: this block ended in an
 * unconditional `process.exit(0)`, so `SELFTEST=1 npm run audit:layout` reported a pass
 * whether it caught five kinds or none — the mode that exists to prove the detectors fire
 * was the one thing here that could not fail. The proof had to be read by a human off the
 * console, and on every run where nobody read it the mode was decoration.
 *
 * The expectation is per kind, not a count. `probe.length > 0` is the easy assertion and
 * it is nearly worthless: four of these five detectors could die and a single surviving
 * one would still report 162 findings and a pass. So each injected defect names the kind
 * it is aimed at, the stylesheet is built from that same list, and a kind that does not
 * come back fails the run and is named. A new probe cannot be added without declaring
 * what it proves.
 *
 * Deliberately not asserted: a finding *count*, which moves with the stage, the viewport
 * and how many fields the seeded case drew; and the `overlap`, `low-contrast` and
 * `low-contrast-placeholder` kinds, which nothing here injects. A detector this block
 * does not break is a detector this block does not prove, and claiming otherwise is the
 * failure mode being fixed.
 */
const SELFTEST_DEFECTS = [
  {
    kind: 'invisible-text',
    what: 'a section heading painted the same colour as the panel behind it',
    // The defect that shipped on the New project stage: text at 1.15:1, unreadable
    // rather than dim, while this audit reported a clean page.
    css: '.formSection h2 { color: #0f2031 !important; background: #0f2031 !important; }',
  },
  {
    kind: 'clipped-x',
    what: 'a section heading squeezed to 40px with its overflow hidden',
    css: '.formSection h2 { overflow: hidden; white-space: nowrap; width: 40px; }',
  },
  {
    kind: 'clipped-y',
    what: 'a field clamped to 14px tall with its overflow hidden',
    css: '.engField:first-child { overflow: hidden; height: 14px; }',
  },
  {
    kind: 'escapes-parent',
    what: 'a field value shoved 500px past the right edge of its field',
    css: '.engField > div { position: relative; left: 500px; }',
  },
  {
    kind: 'truncated',
    what: 'a field label ellipsised at 20px',
    css: '.engField > span { text-overflow: ellipsis; overflow: hidden; white-space: nowrap; width: 20px; }',
  },
  {
    kind: 'text-outside-box',
    what: 'a currency figure painted past a 24px box with nothing clipping it',
    // Styles the node injected below, which exists on whatever stage this run ends on.
    css: '.selftestSpill { display: block; width: 24px; white-space: nowrap; overflow: visible; }',
  },
];

if (process.env.SELFTEST) {
  /*
   * What the page reports before anything is broken, because a kind that was already
   * there proves nothing about the probe aimed at it.
   *
   * The audit gates at zero layout findings, so this is expected to be empty and is
   * printed rather than asserted: a real finding on the stage the self-test happens to
   * land on would otherwise fail this mode for a reason that has nothing to do with a
   * dead detector, which is how a check stops being read. A kind listed here is marked
   * unattributable below instead of counted as proof.
   */
  const before = await page.evaluate(AUDIT);
  const preExisting = new Set(before.map((p) => p.kind));
  console.log(
    `SELFTEST baseline before breaking anything: ${before.length} finding(s)` +
      (preExisting.size ? ` — ${[...preExisting].join(', ')}` : ''),
  );

  // Targets that exist on whatever stage this lands on.
  await page.addStyleTag({
    content: SELFTEST_DEFECTS.map((d) => `/* ${d.kind}: ${d.what} */\n    ${d.css}`).join('\n'),
  });

  /*
   * Ink outside its own box, with nothing clipping it.
   *
   * The shape the other four detectors are blind to: the element's own rect does
   * not move when its text spills, so only a measurement of the painted text
   * finds it. A currency string has no space to break at, so a column too narrow
   * for it paints the number over whatever is beside it — which is how
   * "$4,321,980,000" drew 11px past its column at phone and tablet width while
   * this audit reported the page clean at all six.
   *
   * A node of its own rather than a rule aimed at the app's markup. The probes
   * above pick selectors that happen to exist wherever this run lands, and the
   * two that would carry an unbreakable number — `.capexRow b` and the stat
   * tiles — are on stages this run does not end on, so the rule was silently
   * styling nothing and the kind came back missing. An injected node is on
   * whatever stage this is.
   */
  await page.evaluate(() => {
    const host = document.querySelector('.workspace');
    if (!host) return;
    const el = document.createElement('b');
    el.className = 'selftestSpill';
    el.textContent = '$4,321,980,000';
    host.appendChild(el);
  });
  await page.waitForTimeout(150);
  await page.waitForTimeout(300);
  const probe = await page.evaluate(AUDIT);
  const caught = new Set(probe.map((p) => p.kind));
  const kinds = [...caught];
  // Kept verbatim: CI greps these two lines, and the second is the only count anything
  // outside this file reads.
  console.log('SELFTEST kinds caught:', kinds.join(', ') || '(none)');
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
        'longer exists on this stage — a probe that injects nothing proves nothing. Fix ' +
        'whichever it is; do not delete the expectation to make this pass.\n',
    );
    process.exit(1);
  }
  console.log(
    `\nSELFTEST PASSED — all ${SELFTEST_DEFECTS.length} detectors fired: ` +
      `${SELFTEST_DEFECTS.map((d) => d.kind).join(', ')}. Not proven by this run: overlap, ` +
      'low-contrast, low-contrast-placeholder — nothing here breaks them.\n',
  );
  process.exit(0);
}

/**
 * Every stage starts at its own top.
 *
 * The window's scroll offset belongs to the window, not to the stage, so
 * without an explicit reset React swaps the content underneath and the browser
 * keeps the old offset — leaving a long page by the Continue button at its foot
 * dropped the reader into the middle of the next one, below its heading and
 * below its first section.
 */
const scrollFindings = [];
{
  const yNow = () => page.evaluate(() => Math.round(window.scrollY));
  const toBottom = async () => {
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.waitForTimeout(220);
  };
  await page.setViewportSize({ width: 1400, height: 800 });

  // Both ways in: the rail at the top and the Continue button at the foot.
  for (const name of ['Sensitivity', 'Review', 'Architecture', 'Expert panel']) {
    await toBottom();
    const from = await yNow();
    for (const t of await page.locator('.railStage').all()) {
      if (new RegExp(name, 'i').test((await t.textContent()) ?? '')) { await t.click(); break; }
    }
    await page.waitForTimeout(350);
    const landed = await yNow();
    if (landed > 2) scrollFindings.push(`rail -> ${name}: left at ${from}, landed at ${landed}`);
  }

  for (let n = 0; n < 4; n += 1) {
    await toBottom();
    const from = await yNow();
    const next = page.locator('button', { hasText: /^Continue to/ }).first();
    if (await next.count() === 0) break;
    const label = ((await next.textContent()) ?? '').trim();
    await next.click();
    await page.waitForTimeout(350);
    const landed = await yNow();
    if (landed > 2) scrollFindings.push(`${label}: left at ${from}, landed at ${landed}`);
  }
}

let findings = [...pristineFindings];
for (const w of WIDTHS) {
  await page.setViewportSize({ width: w, height: 1000 });
  await page.waitForTimeout(300);
  for (const t of await page.locator('.railStage').all()) {
    const name = ((await t.textContent()) ?? '').replace(/\s+/g, ' ').trim();
    await t.click();
    await page.mouse.move(2, 700);
    await page.waitForTimeout(260);
    const found = await page.evaluate(AUDIT);
    for (const f of found) findings.push({ width: w, stage: name, ...f });

    /**
     * Tabbed panels, because a stage is not one page any more.
     *
     * Procurement shows Commercial or TARPS, and only one of them is in the DOM
     * at a time. Clicking the stage and measuring measured the default tab and
     * reported the stage clean — while the TARPS matrix, the widest table in the
     * application, had never been rendered. A detector that never sees half a
     * page reports zero findings exactly like a clean one.
     */
    const tabs = await page.locator('.tabRow button').all();
    for (let i = 0; i < tabs.length; i += 1) {
      // Re-query each time: clicking re-renders the panel and detaches handles.
      const fresh = await page.locator('.tabRow button').all();
      if (!fresh[i]) break;
      const tabName = ((await fresh[i].textContent()) ?? '').replace(/\s+/g, ' ').trim().slice(0, 24);
      await fresh[i].click();
      await page.mouse.move(2, 700);
      await page.waitForTimeout(260);
      for (const f of await page.evaluate(AUDIT)) {
        findings.push({ width: w, stage: `${name} / ${tabName}`, ...f });
      }
    }
  }
}

/**
 * Two kinds of answer, kept apart.
 *
 * Text at 1.15:1 is unreadable and is a defect: it is what shipped on the New project
 * stage, and it gates. Text at 3.8:1 is legible and below the 4.5:1 that WCAG AA asks of
 * body text — a real shortfall, but a design pass rather than a break, and there are 201
 * of them. Folding the second into the headline would leave this audit permanently
 * reporting a number nobody can act on in one sitting, which is how a check stops being
 * read. It is counted instead, the way the provenance estimates and the unread vendor
 * requirements are counted: a number to drive down, printed every run.
 */
const CONTRAST_BACKLOG = new Set(['low-contrast', 'low-contrast-placeholder']);
const backlog = findings.filter((f) => CONTRAST_BACKLOG.has(f.kind));
findings = findings.filter((f) => !CONTRAST_BACKLOG.has(f.kind));

const byKind = new Map();
for (const f of findings) {
  const k = f.kind;
  if (!byKind.has(k)) byKind.set(k, []);
  byKind.get(k).push(f);
}
console.log(`\nstage landings not at the top: ${scrollFindings.length}`);
for (const f of scrollFindings) console.log('   ', f);

console.log(`\ntotal layout findings: ${findings.length}`);
{
  console.log(
    `\nbelow WCAG AA contrast: ${backlog.length}` +
      (backlog.length ? ' — legible but under 4.5:1, and this now fails the audit' : ' — clear, and gated so it stays that way'),
  );
  /**
   * Grouped by the element and the colours, because 376 instances are not 376 defects.
   *
   * This printed the five worst instances, which is the least actionable slice of it: the
   * same button on the same stage appeared five times because the sweep visits five widths,
   * so the whole report was one element repeated. These findings come from a handful of CSS
   * rules applied many times over, and the count that matters is how many rules there are —
   * that is the number a design pass actually works through. `--contrast-all` prints every
   * group rather than the worst ten.
   */
  const groups = new Map();
  for (const f of backlog) {
    const key = `${f.tag}.${f.cls}|${f.fg ?? '?'}|${f.bg ?? '?'}`;
    if (!groups.has(key)) groups.set(key, { ...f, count: 0, stages: new Set() });
    const g = groups.get(key);
    g.count += 1;
    g.stages.add(f.stage);
  }
  const ordered = [...groups.values()].sort(
    (a, b) => parseFloat(a.detail) - parseFloat(b.detail),
  );
  console.log(
    `  ${groups.size} distinct element-and-colour combinations behind those ${backlog.length} instances\n`,
  );
  for (const g of process.argv.includes('--contrast-all') ? ordered : ordered.slice(0, 10)) {
    console.log(
      `   ${g.detail.padEnd(22)} x${String(g.count).padStart(3)}  ${`${g.tag}.${g.cls}`.padEnd(30)} ` +
        `${String(g.fg ?? '?').padEnd(22)} on ${String(g.bg ?? '?').padEnd(22)} "${(g.text ?? '').slice(0, 28)}"`,
    );
  }
  if (!process.argv.includes('--contrast-all') && ordered.length > 10) {
    console.log(`   ... ${ordered.length - 10} more groups; --contrast-all lists them`);
  }
}
for (const [kind, list] of byKind) {
  console.log(`\n=== ${kind}: ${list.length}`);
  const uniq = new Map();
  for (const f of list) {
    const key = `${f.tag}.${f.cls}|${f.detail}`;
    if (!uniq.has(key)) uniq.set(key, { ...f, widths: new Set() });
    uniq.get(key).widths.add(f.width);
  }
  for (const u of [...uniq.values()].slice(0, 10)) {
    console.log(`   ${u.stage.padEnd(18)} ${u.tag}.${u.cls.padEnd(22)} ${u.detail.padEnd(30)} @${[...u.widths].join(',')}  "${u.text}"`);
  }
}
console.log('\napp errors:', appErrors.length);
for (const e of appErrors.slice(0, 5)) console.log('  !', e.slice(0, 140));
await browser.close();

/**
 * The contrast backlog is now a ratchet, not a counter.
 *
 * It was 376 instances and was reported rather than gated, on the reasoning that nobody
 * could work through that in one sitting and a permanently red check stops being read. That
 * was right at 376. It is wrong at zero: a number that has reached zero and is not enforced
 * goes back up silently, and the next person to pick a colour by eye would not hear about
 * it until someone looked at the report on purpose.
 *
 * The floor only moves down. If a change legitimately introduces a shortfall — a new
 * component mid-design — raise CONTRAST_CEILING deliberately and say why, the way
 * COVERAGE_FLOOR is raised in audit-resolutions.mjs. Do not raise it to make a build pass.
 *
 * Basis: `derived` — it is what the audit measures today, not a target anybody set.
 */
const CONTRAST_CEILING = 0;
if (backlog.length > CONTRAST_CEILING) {
  console.log(
    `\nlayout audit failed — ${backlog.length} contrast shortfall(s) against a ceiling of ` +
      `${CONTRAST_CEILING}.\nRun with --contrast-all to see every element-and-colour group. ` +
      'Fix the colour, or raise the ceiling deliberately and record the reason.\n',
  );
  process.exit(1);
}
if (findings.length > 0) {
  console.log(`\nlayout audit failed — ${findings.length} gating layout finding(s).\n`);
  process.exit(1);
}
console.log(
  `\nlayout audit passed — no gating layout finding, and no contrast shortfall among the ` +
    'form controls and self-backgrounded elements this audit can measure. Prose on gradients ' +
    'is still outside what it checks.\n',
);
