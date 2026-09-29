import { chromium } from 'playwright';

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
  const push = (kind, el, detail) => {
    const cls = String(el.className || '').split(' ').slice(0, 2).join('.');
    const key = kind + '|' + el.tagName + '.' + cls + '|' + detail;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ kind, tag: el.tagName, cls, detail, text: (el.textContent || '').trim().slice(0, 48) });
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

const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
const page = await browser.newPage({ viewport: { width: 1500, height: 1000 } });
const appErrors = [];
page.on('console', (m) => {
  if (m.type() !== 'error') return;
  const t = m.text();
  if (!/Failed to load resource|net::ERR_/.test(t)) appErrors.push(t);
});
page.on('pageerror', (e) => appErrors.push('pageerror: ' + e.message));

await page.goto(`http://localhost:${PORT}/`, { waitUntil: 'networkidle' });
await page.locator('.loginChoice').first().click();
await page.waitForTimeout(500);

const set = async (re, v) => {
  const f = page.locator('label.engField').filter({ has: page.locator('span', { hasText: re }) }).first();
  if (await f.count() === 0) return;
  const i = f.locator('input');
  await i.fill(String(v)); await i.dispatchEvent('change'); await i.blur();
  await page.waitForTimeout(90);
};
// A big, awkward case: nine-figure numbers everywhere and a long name.
for (const [re, v] of [[/direct.liquid|DLC/i, 400000], [/air/i, 100000], [/horizon/i, 30], [/^Design PUE/i, 1.15]]) await set(re, v);
await page.locator('.actionBar button', { hasText: /Seed cost basis/ }).click().catch(() => {});
await page.waitForTimeout(700);

// Self-test: a deliberate defect of each kind the audit claims to find. If any
// of these is missed the zero above means nothing.
if (process.env.SELFTEST) {
  // Targets that exist on whatever stage this lands on.
  await page.addStyleTag({ content: `
    .formSection h2 { overflow: hidden; white-space: nowrap; width: 40px; }
    .engField:first-child { overflow: hidden; height: 14px; }
    .engField > div { position: relative; left: 500px; }
    .engField > span { text-overflow: ellipsis; overflow: hidden; white-space: nowrap; width: 20px; }
  ` });
  await page.waitForTimeout(300);
  const probe = await page.evaluate(AUDIT);
  const kinds = [...new Set(probe.map((p) => p.kind))];
  console.log('SELFTEST kinds caught:', kinds.join(', ') || '(none)');
  console.log('SELFTEST findings:', probe.length);
  await browser.close();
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

const findings = [];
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

const byKind = new Map();
for (const f of findings) {
  const k = f.kind;
  if (!byKind.has(k)) byKind.set(k, []);
  byKind.get(k).push(f);
}
console.log(`\nstage landings not at the top: ${scrollFindings.length}`);
for (const f of scrollFindings) console.log('   ', f);

console.log(`\ntotal layout findings: ${findings.length}`);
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
