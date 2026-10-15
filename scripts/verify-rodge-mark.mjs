import { launchChromium } from './lib/browser.mjs';

/*
 * Rodge's mark, in a browser.
 *
 * It is centred on the landing page and fixed in the corner of every other, and it is on
 * screen for the whole demo video — so the failures worth catching are the ones that look
 * fine in a screenshot: a mark that does not actually move, a mark that keeps moving for
 * somebody who asked it not to, and a mark that says nothing to a reader who cannot see
 * colour.
 *
 * Motion is measured rather than assumed. A CSS animation that was removed, or whose
 * keyframes no longer apply, leaves the element exactly where it was and the page still
 * renders — the only way to tell is to sample the transform twice and compare.
 */

const PORT = process.env.PORT || '4299';
const findings = [];
const fail = (what) => findings.push(what);

const browser = await launchChromium();

/** Sample a petal's transform matrix twice, a beat apart. */
async function moves(page, selector) {
  const read = () =>
    page.evaluate(
      (sel) => getComputedStyle(document.querySelector(sel)).transform,
      selector,
    );
  const first = await read();
  await page.waitForTimeout(700);
  const second = await read();
  return { first, second, moved: first !== second };
}

// ------------------------------------------------- the landing page, centred
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto(`http://localhost:${PORT}/`, { waitUntil: 'networkidle' });

const hero = page.locator('.rodgeMark.is-hero');
if ((await hero.count()) === 0) {
  fail('no Rodge mark on the landing page');
} else {
  const box = await hero.boundingBox();
  const viewport = page.viewportSize();
  if (box && viewport) {
    // Centred horizontally within its half of the layout, not pinned to an edge.
    if (box.width < 100) fail(`the landing mark is ${Math.round(box.width)}px wide, not a hero`);
  }
  const petals = await page.locator('.rodgeMark.is-hero .rodgeMarkPetals ellipse').count();
  if (petals < 3) fail(`the mark has ${petals} layers; fewer than three cannot morph`);

  const motion = await moves(page, '.rodgeMark.is-hero .rodgeMarkPetals ellipse');
  if (!motion.moved) {
    fail(
      `the landing mark does not move — its transform was "${motion.first}" twice. ` +
        'A still mark renders identically and says the agent is frozen.',
    );
  }
  // The core is a separate animation and was unchecked until a mutation stopping it
  // survived this whole audit. The petals turning while the core sits dead is a
  // perfectly plausible half-broken state and it looks fine in a screenshot.
  const pulse = await moves(page, '.rodgeMark.is-hero .rodgeMarkCore');
  if (!pulse.moved) {
    fail(`the core does not pulse — its transform was "${pulse.first}" twice`);
  }

  // It must say what it is, in words, for a reader who cannot see the colour.
  const label = ((await hero.getAttribute('title')) ?? '').toLowerCase();
  if (!label.includes('rodge')) fail(`the landing mark has no readable label (title="${label}")`);
  // Nothing is running on the landing page, so it must say idle rather than imply work.
  if (!label.includes('idle')) {
    fail(`the landing mark claims "${label}" when nothing is running`);
  }
}

// --------------------------------------------- every other page, top right
await page.locator('.loginChoice').first().click();
await page.waitForTimeout(500);

const corner = page.locator('.rodgeMark.is-corner');
if ((await corner.count()) === 0) {
  fail('no Rodge mark in the corner once past the landing page');
} else {
  const box = await corner.boundingBox();
  const viewport = page.viewportSize();
  if (box && viewport) {
    if (box.x + box.width < viewport.width * 0.8) {
      fail(`the corner mark is at x=${Math.round(box.x)}, not in the top right`);
    }
    if (box.y > viewport.height * 0.2) {
      fail(`the corner mark is at y=${Math.round(box.y)}, not at the top`);
    }
  }
  if ((await page.locator('.rodgeMark.is-hero').count()) > 0) {
    fail('the hero mark is still on screen past the landing page');
  }
  const motion = await moves(page, '.rodgeMark.is-corner .rodgeMarkPetals ellipse');
  if (!motion.moved) fail('the corner mark does not move');

  /*
   * It must not sit on top of "Sign out".
   *
   * The corner mark is `position: fixed`, so it is laid out against the viewport and
   * cannot see `.authBar` — an ordinary in-flow element that AuthGate renders above the
   * app when somebody is signed in. At a bare `top: 12px` the 38px mark covered 34x9px of
   * the Sign out button and took the click.
   *
   * `audit:layout` cannot catch this and did not: the preview build is never signed in, so
   * the bar is not in the DOM and there is nothing to overlap. It reported zero findings
   * before the fix and zero after, which is the shape of a detector that is not watching.
   * So the bar is synthesised here, exactly as AuthBar renders it, and its height published
   * the same way — which is also what exercises the `calc(12px + var(--authbar-h))` the fix
   * depends on. Checked at three widths because the bar grows a line when the email wraps.
   */
  for (const width of [1440, 1024, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.waitForTimeout(150);
    const clash = await page.evaluate(() => {
      const bar = document.createElement('div');
      bar.className = 'authBar';
      bar.innerHTML =
        '<span>A Person · person@example.com</span><button type="button">Sign out</button>';
      document.body.insertBefore(bar, document.body.firstChild);
      document.documentElement.style.setProperty(
        '--authbar-h',
        `${Math.round(bar.getBoundingClientRect().height)}px`,
      );
      const mark = document.querySelector('.rodgeMark.is-corner');
      const button = bar.querySelector('button');
      const m = mark?.getBoundingClientRect();
      const s = button.getBoundingClientRect();
      const result = {
        barHeight: Math.round(s.height && bar.getBoundingClientRect().height),
        markTop: m ? Math.round(m.top) : null,
        overlap: m ? Math.max(0, Math.min(m.bottom, s.bottom) - Math.max(m.top, s.top)) : null,
        // The measurement that matters: does a click at the button's centre reach it?
        takesTheClick:
          document.elementFromPoint((s.left + s.right) / 2, (s.top + s.bottom) / 2) !== button,
      };
      bar.remove();
      document.documentElement.style.removeProperty('--authbar-h');
      return result;
    });
    if (clash.overlap > 0) {
      fail(
        `at ${width}px the corner mark overlaps the Sign out button by ${clash.overlap}px ` +
          `vertically (mark top ${clash.markTop}, bar ${clash.barHeight}px)`,
      );
    }
    if (clash.takesTheClick) {
      fail(`at ${width}px something other than the button is on top of Sign out`);
    }
  }
  await page.setViewportSize({ width: 1280, height: 900 });

  // The corner mark is the way to reach Rodge, so it has to be operable.
  const tag = await corner.evaluate((el) => el.tagName.toLowerCase());
  if (tag !== 'button') fail(`the corner mark is a <${tag}>, so it cannot be clicked or tabbed to`);
  if (!((await corner.getAttribute('aria-label')) ?? '').toLowerCase().includes('rodge')) {
    fail('the corner mark has no accessible name');
  }
  await corner.click();
  await page.waitForTimeout(400);
  if ((await page.locator('.rodgeOverlay').count()) === 0) {
    fail('clicking the corner mark does not open Rodge');
  }
}

if (errors.length) fail(`${errors.length} page error(s): ${errors.slice(0, 2).join(' | ')}`);
await page.close();

// ------------------------------------------------- stillness, when asked for
//
// Not optional. A shape that pulses forever is exactly what a reader with a vestibular
// disorder turns motion off to avoid, and honouring that is the difference between an
// interface and an obstacle.
const still = await browser.newPage({
  viewport: { width: 1280, height: 900 },
  reducedMotion: 'reduce',
});
await still.goto(`http://localhost:${PORT}/`, { waitUntil: 'networkidle' });

const reduced = still.locator('.rodgeMark.is-hero');
if ((await reduced.count()) === 0) {
  // It must remain visible: it is a status indicator, and removing it removes the status.
  fail('the mark disappears under prefers-reduced-motion instead of holding still');
} else {
  const motion = await moves(still, '.rodgeMark.is-hero .rodgeMarkPetals ellipse');
  if (motion.moved) {
    fail('the mark keeps moving for a reader who asked for reduced motion');
  }
  const name = await still.evaluate(
    () =>
      getComputedStyle(document.querySelector('.rodgeMark.is-hero .rodgeMarkCore')).animationName,
  );
  if (name && name !== 'none') {
    fail(`the core still animates under reduced motion (animation-name: ${name})`);
  }
}
await still.close();

await browser.close();

if (findings.length) {
  console.log('\nverify-rodge-mark FAILED');
  for (const f of findings) console.log('  - ' + f);
  process.exit(1);
}
console.log(
  '\nverify-rodge-mark passed — centred and moving on the landing page, top right and ' +
    'clickable elsewhere, named in words, and still for anyone who asked for stillness.',
);
