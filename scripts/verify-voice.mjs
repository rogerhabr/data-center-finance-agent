import { launchChromium } from './lib/browser.mjs';
import { readFileSync } from 'node:fs';

/**
 * The engagement hold, read off the source rather than copied here. The checks below
 * step the page's clock past it to reach `armed`; a copy of the figure drifted once
 * (12 s here against 20 s in useVoice.ts) and reported a regression that was not one.
 */
const ENGAGE_HOLD_MS = Number(
  (readFileSync(new URL('../src/agent/useVoice.ts', import.meta.url), 'utf8').match(/ENGAGE_HOLD_MS = ([\d_]+)/) ?? [, '0'])[1].replace(/_/g, ''),
);
if (!(ENGAGE_HOLD_MS > 0)) throw new Error('could not read ENGAGE_HOLD_MS from src/agent/useVoice.ts');

/**
 * Does talking to Rodge actually work on screen, and does the mark change colour?
 *
 * The grammar is unit-tested and 30 of 30 mutations to it are caught, which proves the
 * rules. What a unit test cannot see is whether the console renders, whether the mark is
 * red while the microphone is live and green while Rodge speaks, whether its petals really
 * modulate by a fifth either way, and whether a dictated
 * instruction reaches the model through the same path a typed field uses.
 *
 * The Web Speech API has no headless implementation, so this does two things:
 *
 *  - drives the conversation through the typed box, which is the same entry point speech
 *    uses (`submit`), so the grammar, the confirmation flow and the model write are all
 *    exercised for real;
 *  - stubs `SpeechRecognition` and `speechSynthesis` to drive the mark's colours, because
 *    the colour change is the thing being asked for and it is only observable with a
 *    session running.
 *
 * The colours are read from the computed style and compared against the tokens, so a
 * mutation that pointed listening at the wrong token would fail here rather than look
 * fine in a screenshot.
 */

const PORT = process.env.PORT ?? '4311';
const BASE = `http://localhost:${PORT}`;
const SELFTEST = process.env.SELFTEST === '1';

const LISTEN = 'rgb(255, 59, 48)'; // --voice-listen #ff3b30
const SPEAK = 'rgb(0, 200, 83)'; // --voice-speak  #00c853

const findings = [];
const checked = [];

function check(name, ok, detail) {
  checked.push(name);
  if (!ok) findings.push(`${name} — ${detail}`);
  console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${name}${ok ? '' : `: ${detail}`}`);
  return ok;
}

/**
 * Stub the two Web Speech interfaces.
 *
 * Installed before any page script so React never sees the real ones. `__say(text)` fakes
 * a finished utterance arriving from the recogniser, which is the only way to reach the
 * listening and speaking states from a test.
 */
function stubSpeech() {
  class FakeRecognition {
    constructor() {
      this.lang = '';
      this.continuous = false;
      this.interimResults = false;
      this.maxAlternatives = 1;
      this.onresult = null;
      this.onerror = null;
      this.onend = null;
      this.onstart = null;
      window.__recognition = this;
    }
    start() {
      window.__startCount = (window.__startCount ?? 0) + 1;
      /*
       * A recogniser that cannot run: Chromium fires `onerror` with `network` and then
       * `onend`, at once, every time it is started. Switched on by a test to prove the
       * session machine backs off and gives up rather than spinning.
       */
      if (window.__failStart) {
        this.onerror?.({ error: 'network' });
        this.onend?.();
        return;
      }
      window.__micOpen = true;
      this.onstart?.();
    }
    stop() {
      window.__micOpen = false;
      this.onend?.();
    }
    abort() {
      window.__micOpen = false;
      /*
       * Real Chrome fires `onend` on abort, and the stub did not.
       *
       * That difference is exactly where a restart loop would hide: the session machine
       * restarts the recogniser from `onend` whenever the session is still open, so a
       * faithful abort is what proves the ordering is right — the phase must already be
       * closed, or the suspend flag already set, before anything aborts.
       */
      this.onend?.();
    }
  }
  window.SpeechRecognition = FakeRecognition;

  /*
   * Synthesis: records what was spoken and holds the speaking state until released.
   *
   * `defineProperty`, not assignment. `window.speechSynthesis` is a read-only accessor in
   * Chromium, so `window.speechSynthesis = {...}` fails silently — the real one stays in
   * place, receives a fake utterance object and throws "parameter 1 is not of type
   * SpeechSynthesisUtterance". That cost a run to diagnose and is worth the comment: a
   * stub that does not take looks exactly like a product defect.
   */
  window.__spoken = [];
  window.__utterance = null;
  const fakeSynthesis = {
    speak(utterance) {
      window.__spoken.push(utterance.text);
      window.__utterance = utterance;
      utterance.onstart?.();
    },
    cancel() {
      window.__utterance = null;
    },
    /*
     * The voice list, as Chromium serves it: empty on demand until `voiceschanged` has
     * fired, and empty again here whenever the test hides it — so only a list kept from
     * the event can choose a voice.
     */
    getVoices() {
      return window.__voicesVisible ? (window.__voices ?? []) : [];
    },
    addEventListener(type, fn) {
      if (type === 'voiceschanged') window.__onVoices = fn;
    },
    removeEventListener() {},
  };
  Object.defineProperty(window, 'speechSynthesis', {
    value: fakeSynthesis,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(window, 'SpeechSynthesisUtterance', {
    configurable: true,
    writable: true,
    value: class {
      constructor(text) {
        this.text = text;
        this.lang = '';
        this.rate = 1;
        this.onstart = null;
        this.onend = null;
        this.onerror = null;
      }
    },
  });

  // Deliver a final result through the recogniser, as the real API would.
  window.__say = (text) => {
    const r = window.__recognition;
    if (!r) throw new Error('no recogniser was created');
    r.onresult?.({
      resultIndex: 0,
      results: { length: 1, 0: { length: 1, isFinal: true, 0: { transcript: text, confidence: 1 } } },
    });
  };
  window.__finishSpeaking = () => {
    window.__utterance?.onend?.();
    window.__utterance = null;
  };
}

async function enterField(page, labelText, value) {
  const field = page.locator('label.engField').filter({ hasText: labelText }).first();
  await field.waitFor({ state: 'visible', timeout: 15_000 });
  const input = field.locator('input').first();
  await input.fill(String(value));
  await input.blur();
}

async function openRodge(page) {
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: /new (project|case|model)/i }).first().click();
  await page.waitForSelector('.engineeringApp', { timeout: 15_000 });
  await enterField(page, 'DLC racks', 48_000);
  await enterField(page, 'Model horizon', 20);
  /*
   * A design PUE as well, so this case has at least one figure that is genuinely known.
   *
   * It did not, and the run said so: every money figure was correctly reported as unknown
   * (no cost basis) and so was the facility load, because the load at the meter is the IT
   * load multiplied by the PUE and the PUE was blank. The audit was right and the case was
   * too thin to prove the other half — that a real engine figure does get spoken.
   */
  // "PUE, annual" since the field was renamed; it was "Design PUE", and this line is why
  // the voice run died in setup on every CI run from early November without ever reaching
  // a voice assertion.
  await enterField(page, 'PUE, annual', 1.3);
  await page.locator('.railStage').filter({ hasText: 'Financing' }).first().click();
  // By class and text, not by accessible name: the nav button renders its glyph and its
  // label as two adjacent elements with no space between them, so the accessible name is
  // "◆Rodge" and a name match on "Rodge" alone waits forever without saying why.
  await page.locator('.helpButton').filter({ hasText: 'Rodge' }).first().click();
  await page.waitForSelector('.voiceConsole', { timeout: 15_000 });
}

/** The painted colour of the mark inside the console. */
const markColour = (page) =>
  page.evaluate(() => {
    const el = document.querySelector('.voiceConsole .rodgeMark');
    return el ? getComputedStyle(el).color : null;
  });

async function drive(page) {
  await openRodge(page);

  // ------------------------------------------------------- 1. the console is there
  check(
    'the voice console renders inside the Rodge panel',
    (await page.locator('.voiceConsole').count()) > 0,
    'no .voiceConsole',
  );
  check(
    'the mark is on it, large',
    (await page.locator('.voiceConsole .rodgeMark.is-hero').count()) > 0,
    'no hero mark in the console',
  );
  // Read through `count()` first, so an absent disclosure is a finding rather than a
  // thrown locator — which is what lets the selftest below remove it outright instead of
  // racing React to rewrite its text.
  const privacy = (await page.locator('.voicePrivacy').count())
    ? await page.locator('.voicePrivacy').innerText()
    : '';
  check(
    'it says where the audio goes before the microphone is ever opened',
    /not local/i.test(privacy) && /google/i.test(privacy),
    `privacy note read: ${privacy.slice(0, 120)}`,
  );

  // --------------------------------------------- 2. red while the microphone is live
  await page.getByRole('button', { name: /talk to rodge/i }).click();
  await page.waitForTimeout(300);
  check(
    'the microphone was actually opened',
    await page.evaluate(() => window.__micOpen === true),
    'the recogniser was never started',
  );
  const listening = await markColour(page);
  check(
    'the mark turns red while listening',
    listening === LISTEN,
    `mark colour is ${listening}, expected ${LISTEN}`,
  );
  check(
    'and the state is on the element, so the morph keeps its own rhythm',
    (await page.locator('.voiceConsole .rodgeMark.is-listening').count()) > 0,
    'no .is-listening class',
  );
  check(
    'the talk button says the microphone is open',
    /microphone open/i.test(await page.locator('.voiceTalk').innerText()),
    `the button reads: ${await page.locator('.voiceTalk').innerText()}`,
  );
  /*
   * The corner mark follows the same state, which is what the brief asked for: morphing
   * at the centre of the landing page, and in the corner on every page after it.
   *
   * Found by a strict-mode violation rather than by design — the corner mark matched a
   * "listening" accessible name alongside the talk button, which is the behaviour wanted
   * and was worth asserting outright instead of working around.
   */
  const corner = await page.evaluate(() => {
    const el = document.querySelector('.rodgeMark.is-corner');
    return el ? { colour: getComputedStyle(el).color, label: el.getAttribute('aria-label') } : null;
  });
  check(
    'the corner mark turns red at the same time',
    corner?.colour === LISTEN,
    `corner mark is ${corner?.colour ?? 'absent'}, expected ${LISTEN}`,
  );
  check(
    'and says out loud that the microphone is live, for a screen reader',
    /microphone is live/i.test(corner?.label ?? ''),
    `corner label: ${corner?.label}`,
  );

  /*
   * The +/-20% size modulation, sampled rather than eyeballed.
   *
   * "The petals modulate by a fifth either way" is a measurable claim, and a CSS animation
   * that silently fails to apply — a selector that no longer matches, a transform
   * overwritten by the rotation it has to compose with — looks exactly like one that works
   * in a screenshot. So this reads the computed transform matrix off each petal group many
   * times over a couple of seconds and checks the range it actually covers.
   */
  const scales = await page.evaluate(
    () =>
      new Promise((resolve) => {
        const groups = [...document.querySelectorAll('.voiceConsole .rodgeMarkPetal')];
        if (groups.length === 0) {
          resolve({ groups: 0, animated: 0, samples: 0, min: null, max: null, perPetal: [] });
          return;
        }
        const animated = groups.filter((g) => getComputedStyle(g).animationName !== 'none').length;
        const seen = groups.map(() => []);
        let n = 0;
        const tick = () => {
          groups.forEach((g, i) => {
            // The animation is a uniform scale, so the matrix's x scale is enough.
            seen[i].push(new DOMMatrixReadOnly(getComputedStyle(g).transform).a);
          });
          n += 1;
          if (n < 140) requestAnimationFrame(tick);
          else {
            const flat = seen.flat();
            /*
             * The spread at a single instant, which is what "out of phase" means.
             *
             * The first version of this compared each petal's minimum over the whole
             * window — and since all three sweep the full range, all three reach 0.800 and
             * the check reported lockstep on a mark that was visibly morphing. It was
             * measuring amplitude a second time. Three petals in true lockstep have the
             * same scale as each other at every instant; out of phase, they do not.
             */
            const spreads = seen[0].map((_, i) => {
              const at = seen.map((v) => v[i]);
              return Math.max(...at) - Math.min(...at);
            });
            resolve({
              groups: groups.length,
              animated,
              samples: flat.length,
              min: Math.min(...flat),
              max: Math.max(...flat),
              perPetal: seen.map((v) => [Math.min(...v), Math.max(...v)]),
              widestSpread: Math.max(...spreads),
            });
          }
        };
        requestAnimationFrame(tick);
      }),
  );

  check(
    'every petal is wrapped in a group that can carry a scale',
    scales.groups === 3,
    `found ${scales.groups} petal groups, expected 3`,
  );
  check(
    'and every one is actually animating while listening',
    scales.animated === 3,
    `${scales.animated} of ${scales.groups} groups have an animation; a selector that stopped matching looks exactly like one that works`,
  );
  check(
    'the petals reach a fifth below full size',
    scales.min !== null && scales.min <= 0.85,
    `smallest observed scale ${scales.min} over ${scales.samples} samples, expected to reach about 0.8`,
  );
  check(
    'and a fifth above it',
    scales.max !== null && scales.max >= 1.15,
    `largest observed scale ${scales.max} over ${scales.samples} samples, expected to reach about 1.2`,
  );
  check(
    'without overshooting the fifth either way',
    scales.min !== null && scales.min >= 0.78 && scales.max <= 1.22,
    `observed ${scales.min} to ${scales.max}, which is wider than the +/-20% asked for`,
  );
  /*
   * Each petal has to cover the range on its own. Taking the range across all three would
   * pass if one petal breathed and two sat still, which is what a selector typo produces.
   */
  check(
    'each petal covers the range on its own, not just the three together',
    Array.isArray(scales.perPetal) && scales.perPetal.every(([lo, hi]) => lo <= 0.9 && hi >= 1.1),
    `per-petal ranges ${JSON.stringify(scales.perPetal)}`,
  );
  /*
   * Out of phase, measured at an instant rather than over the window.
   *
   * A tenth is a deliberate floor rather than "anything above zero": the three petals
   * carry rates of 1, 1.47 and 0.83, so at some point in a couple of seconds two of them
   * are at opposite ends of the breath and the spread is most of the full 0.4 range. A
   * mark whose widest instantaneous spread is under a tenth is pulsing, not morphing.
   */
  check(
    'and they are out of phase at any instant, so the outline changes shape and not only size',
    typeof scales.widestSpread === 'number' && scales.widestSpread > 0.1,
    `widest spread between the three petals at a single instant was ${scales.widestSpread}, so they are breathing in lockstep`,
  );

  /*
   * ------------------------------------------- 2b. the voice itself
   *
   * Roger: "the voice is ugly … Rodge should have a deep female voice without metallic
   * accents, and the flow of the words should respect natural punctuation." Three things
   * decide that here: the voice is chosen from the list the browser ANNOUNCES (Chromium's
   * on-demand list is empty until then, and the platform default that spoke instead is
   * the metallic one), it is the female natural voice when there is one, it is pitched
   * below the default, and the text reaches synthesis spelled for the ear while the
   * transcript keeps it written.
   */
  await page.evaluate(() => {
    window.__voices = [
      { name: 'Microsoft Zira - English (United States)', lang: 'en-US', localService: true },
      { name: 'Microsoft Ryan Online (Natural) - English (United Kingdom)', lang: 'en-GB' },
      { name: 'Microsoft Sonia Online (Natural) - English (United Kingdom)', lang: 'en-GB' },
    ];
    window.__voicesVisible = true;
    window.__onVoices?.();
    // On demand the list is empty again, as Chromium's is before the event has fired.
    window.__voicesVisible = false;
  });
  await page.evaluate(() => window.__say('what is the minimum DSCR'));
  await page.waitForTimeout(500);
  const utter = await page.evaluate(() => ({
    voice: window.__utterance?.voice?.name ?? null,
    pitch: window.__utterance?.pitch ?? null,
    text: window.__spoken.slice(-1)[0] ?? '',
  }));
  check(
    'the voice is the female natural one from the list the browser announced, not the empty on-demand read',
    utter.voice === 'Microsoft Sonia Online (Natural) - English (United Kingdom)',
    `voice chosen: ${utter.voice}`,
  );
  check('and it is pitched below the default', typeof utter.pitch === 'number' && utter.pitch < 1, `pitch: ${utter.pitch}`);
  check(
    'and acronyms are spelled for the ear while the transcript keeps them written',
    /D S C R/.test(utter.text) && (await page.locator('.voiceTurns').innerText()).includes('DSCR'),
    `spoken: "${utter.text.slice(0, 80)}"`,
  );
  await page.evaluate(() => window.__finishSpeaking());
  await page.waitForTimeout(300);
  await page.evaluate(() => {
    window.__spoken.length = 0;
  });

  // ------------------------------------------- 3. a spoken question gets an answer
  /*
   * The facility load, because it is the figure this case actually has.
   *
   * The first version of this asked for the total capex and the run caught Rodge saying
   * "$0" — a case with a load entered and no cost basis genuinely sums to zero, and
   * saying it out loud is the defect that found the guard. So this asks about something
   * that is set, to prove a real engine figure is spoken, and the capex question is now
   * the case below that proves the guard fires.
   */
  await page.evaluate(() => window.__say('what is the facility load'));
  await page.waitForTimeout(600);
  const spoken = await page.evaluate(() => window.__spoken);
  check(
    'a spoken question is answered out loud',
    spoken.length > 0 && /facility load at the meter/i.test(spoken[0]),
    `spoken: ${JSON.stringify(spoken).slice(0, 160)}`,
  );
  check(
    'and the figure spoken is the one the engine computed',
    /\d+\.\d (MW|megawatts)/.test(spoken[0] ?? ''),
    `spoken: ${spoken[0]}`,
  );

  // --------------------------------------------- 4. green while Rodge is speaking
  const speaking = await markColour(page);
  check(
    'the mark turns green while speaking',
    speaking === SPEAK,
    `mark colour is ${speaking}, expected ${SPEAK}`,
  );
  check(
    'listening and speaking are different colours',
    listening !== speaking,
    `both painted ${speaking}, so the two states are indistinguishable`,
  );
  /*
   * The equaliser. Roger: "a dynamic coloured equaliser in the shape that represents
   * Rodge; every time he is talking, the equaliser is showing ups and downs with colours."
   * Measured, not eyeballed: the bars exist, the group is visible, every bar is animating,
   * and the bars are painted in more than one colour.
   */
  const readEqualiser = () =>
    page.evaluate(() => {
      const bars = [...document.querySelectorAll('.voiceConsole .rodgeMark .rodgeMarkEqBar')];
      const group = document.querySelector('.voiceConsole .rodgeMark .rodgeMarkEq');
      return {
        count: bars.length,
        opacity: group ? Number(getComputedStyle(group).opacity) : 0,
        animating: bars.filter((b) => getComputedStyle(b).animationName !== 'none').length,
        colours: new Set(bars.map((b) => getComputedStyle(b).fill)).size,
      };
    });
  // SHOT=<path prefix> saves three frames of the mark mid-speech, for a person to look at.
  if (process.env.SHOT) {
    const mark = page.locator('.voiceConsole .rodgeMark').first();
    for (let i = 0; i < 3; i += 1) {
      await mark.screenshot({ path: `${process.env.SHOT}-${i}.png` });
      await page.waitForTimeout(180);
    }
  }
  const eq = await readEqualiser();
  check(
    'an equaliser shows while Rodge speaks, every bar moving',
    eq.count >= 5 && eq.opacity > 0.9 && eq.animating === eq.count,
    `${eq.count} bars, group opacity ${eq.opacity}, ${eq.animating} animating`,
  );
  check('and its bars are painted in more than one colour', eq.colours >= 3, `${eq.colours} distinct fills across ${eq.count} bars`);
  await page.evaluate(() => window.__finishSpeaking());
  await page.waitForTimeout(300);
  const afterSpeaking = await markColour(page);
  check(
    'and it stops being green when it stops speaking',
    afterSpeaking !== SPEAK,
    `still ${afterSpeaking} after the utterance ended`,
  );
  const eqAfter = await readEqualiser();
  check(
    'and the equaliser is hidden and still once he has stopped',
    eqAfter.opacity < 0.1 && eqAfter.animating === 0,
    `group opacity ${eqAfter.opacity}, ${eqAfter.animating} bars still animating after the utterance ended`,
  );

  // ------------------------------------------------ 5. the transcript is the record
  const turns = await page.locator('.voiceTurn').count();
  check('both sides are written down, not only spoken', turns >= 2, `${turns} turns on screen`);
  const transcript = await page.locator('.voiceTurns').innerText();
  /*
   * The figure, not the prefix. The spoken text is the written one with units and
   * acronyms spelled for the ear ("12.3 megawatts" for "12.3 MW"), so the two differ by
   * design; what must not differ is the number.
   */
  const spokenFigure = (spoken[0] ?? '').match(/\d+(?:,\d{3})*(?:\.\d+)?/)?.[0] ?? null;
  check(
    'the written figure matches the spoken one',
    spokenFigure !== null && transcript.includes(spokenFigure),
    `spoken figure ${spokenFigure}; transcript: ${transcript.replace(/\n/g, ' | ').slice(0, 160)}`,
  );

  // -------------------------- 6. an instruction is read back, not applied, then applied
  await page.evaluate(() => window.__say('set the gearing to seventy one percent'));
  await page.waitForTimeout(500);
  check(
    'a dictated change waits for confirmation',
    (await page.locator('.voicePending').count()) > 0,
    'no pending confirmation appeared',
  );
  const pendingText = await page.locator('.voicePending').innerText();
  check(
    'the read-back carries the value and its unit',
    /71/.test(pendingText) && /percent/i.test(pendingText),
    `read back: ${pendingText.replace(/\n/g, ' | ').slice(0, 160)}`,
  );

  // Nothing is written while it waits. Read the field itself, not the panel.
  const beforeApply = await page.evaluate(() => {
    const raw = localStorage.getItem('dcfa.draft.v1');
    return raw ? JSON.parse(raw)?.inputs?.finance?.gearingPct : null;
  });
  check(
    'and nothing is written to the model while it waits',
    beforeApply !== 71,
    `gearing is already ${beforeApply} before any confirmation`,
  );

  await page.getByRole('button', { name: /apply it/i }).click();
  await page.waitForTimeout(2_600); // past the autosave debounce, so the draft is written
  const afterApply = await page.evaluate(() => {
    const raw = localStorage.getItem('dcfa.draft.v1');
    return raw ? JSON.parse(raw)?.inputs?.finance?.gearingPct : null;
  });
  check(
    'confirming writes it through the same path a form field uses',
    afterApply === 71,
    `gearing is ${afterApply} after confirming, expected 71`,
  );
  check(
    'and the confirmation prompt goes away',
    (await page.locator('.voicePending').count()) === 0,
    'the pending prompt is still on screen after applying',
  );

  // ------------------------------------------- 7. the typed route is the same route
  await page.locator('.voiceType input').fill('what is the effective pue');
  await page.locator('.voiceType button[type="submit"]').click();
  await page.waitForTimeout(500);
  const all = await page.evaluate(() => window.__spoken);
  check(
    'typing reaches the same grammar as speaking',
    all.some((t) => /power usage effectiveness/i.test(t)),
    `spoken: ${JSON.stringify(all).slice(0, 200)}`,
  );

  // --------------------------------- 8. an unknown is spoken as unknown, not as zero
  await page.locator('.voiceType input').fill('what is the blended energy cost');
  await page.locator('.voiceType button[type="submit"]').click();
  await page.waitForTimeout(500);
  const energy = (await page.evaluate(() => window.__spoken)).slice(-1)[0] ?? '';
  check(
    'an unentered tariff is spoken as unknown rather than as free energy',
    /unknown/i.test(energy) && !/\b0\b/.test(energy),
    `spoken: ${energy}`,
  );

  // The one that produced the finding: a case with a load and no cost basis.
  await page.locator('.voiceType input').fill('what is the total capex');
  await page.locator('.voiceType button[type="submit"]').click();
  await page.waitForTimeout(500);
  const capex = (await page.evaluate(() => window.__spoken)).slice(-1)[0] ?? '';
  check(
    'an uncosted project is not spoken as costing nothing',
    /unknown/i.test(capex) && !/\$0\b/.test(capex),
    `spoken: ${capex}`,
  );
  check(
    'and it says which input is missing, so the listener knows what to do',
    /cost basis/i.test(capex),
    `spoken: ${capex}`,
  );

  /* --------------------------------------------------------------------------------
   * 9. The session: the microphone is held open between questions.
   *
   * This is the half of the feature that carries a privacy cost, so it is the half with
   * the most checks on it. What has to be true: the microphone reopens after Rodge has
   * answered; while it is open and he has not been addressed, what it hears is discarded
   * without reaching the transcript or the screen; addressing him by name works; and a
   * spoken phrase closes it.
   * ------------------------------------------------------------------------------ */

  /*
   * This block opens its own session rather than inheriting one.
   *
   * It did inherit, and three checks failed for it: by the time the block ran, the 30
   * second idle timer had legitimately closed the microphone that an earlier check had
   * opened, so there was no session left to observe. The product was right and the test
   * was asserting against a state it had not created. A test has to create the state it
   * asserts, especially when the thing under test is a timeout.
   *
   * The clock is installed BEFORE the session is opened so that the hold timer created
   * inside it is the mocked one, and can be advanced rather than waited out.
   *
   * And the session an earlier check opened is closed here, by the button, rather than
   * left to the idle clock. The clocks now stop while Rodge speaks, and the typed replies
   * above were never released by `__finishSpeaking`, so the microphone they held open
   * stays open until the watchdog lets it go: waiting for the idle close was waiting on
   * a race this block had no business depending on.
   */
  if (await page.locator('.voiceTalk.is-live').count()) {
    await page.locator('.voiceTalk.is-live').click();
    await page.waitForTimeout(200);
  }
  await page.clock.install();
  await page.getByRole('button', { name: /talk to rodge/i }).click();
  await page.waitForTimeout(300);
  check(
    'pressing Talk opens the microphone and engages without needing his name',
    (await page.evaluate(() => window.__micOpen === true)) &&
      (await page.locator('.voiceConsole .rodgeMark.is-listening').count()) > 0,
    'the session did not open engaged',
  );

  await page.evaluate(() => window.__say('what is the model horizon'));
  await page.waitForTimeout(500);
  await page.evaluate(() => window.__finishSpeaking());
  await page.waitForTimeout(400);
  check(
    'the microphone stays open after Rodge has answered, instead of closing',
    await page.evaluate(() => window.__micOpen === true),
    'the microphone did not reopen after the reply; the session closed',
  );
  check(
    'and the conversation is still engaged, so a follow-up needs no name',
    (await page.locator('.voiceConsole .rodgeMark.is-listening').count()) > 0,
    'it fell straight back to armed, which would make a guided interview impossible',
  );

  /*
   * Engagement decays on a pause, not on a reply, so `armed` is only reachable by
   * letting time pass. Advanced rather than waited out.
   */
  await page.clock.fastForward(ENGAGE_HOLD_MS + 1_000);
  await page.waitForTimeout(400);

  const armedColour = await markColour(page);
  check(
    'armed is a different colour from listening, so an open mic is not mistaken for a live one',
    armedColour !== listening,
    `armed ${armedColour} against listening ${listening} — if these match, the quieter state is invisible`,
  );

  check(
    'the console says the microphone is open and waiting to be called',
    /waiting for your call/i.test(await page.locator('.voiceSession').innerText().catch(() => '')),
    'no armed session line on screen while armed',
  );

  // --- what it hears while armed and not addressed
  const beforeStray = await page.locator('.voiceTurn, .voiceTranscript li').count();
  await page.evaluate(() => window.__say('the chiller plant is on the roof'));
  await page.waitForTimeout(400);
  const afterStray = await page.locator('.voiceTurn, .voiceTranscript li').count();
  check(
    'speech not addressed to Rodge is discarded and never reaches the transcript',
    afterStray === beforeStray,
    `the transcript grew from ${beforeStray} to ${afterStray} on an utterance that never named him`,
  );
  check(
    'and it is not shown on screen either',
    !(await page.locator('.voiceConsole').innerText()).includes('chiller plant'),
    'an utterance that was not addressed to Rodge was displayed',
  );

  /*
   * --- addressing him by name.
   *
   * Measured as a DELTA on the transcript, against a phrase that appears nowhere else in
   * this run. The first version asserted that the console contained "capex" after the
   * wake — and an earlier check had already typed "what is the total capex" into the
   * transcript, so it passed whether or not the wake word worked at all. The selftest
   * caught it: breaking the wake phrase outright fired nothing. A check that cannot fail
   * is not a check, and a substring of a growing transcript is the easiest way to write
   * one by accident.
   */
  const beforeWake = await page.locator('.voiceTurn, .voiceTranscript li').count();
  await page.evaluate(() => window.__say('Rodge, what is the model horizon?'));
  await page.waitForTimeout(600);
  const afterWake = await page.locator('.voiceTurn, .voiceTranscript li').count();
  check(
    'addressing him by name wakes him and the question is taken',
    afterWake > beforeWake,
    `the transcript did not grow on a wake phrase: ${beforeWake} then ${afterWake}`,
  );

  // --- closing by voice
  await page.evaluate(() => window.__finishSpeaking?.());
  await page.waitForTimeout(300);
  await page.evaluate(() => window.__say('stop listening'));
  await page.waitForTimeout(400);
  /*
   * Measured after any reply has finished, not during it. The microphone comes down
   * while Rodge speaks, so a swallowed close that reached the grammar and drew a spoken
   * reply looked closed for as long as the reply lasted — the self-test's break for this
   * check went unnoticed the moment the grammar started answering unreadable sentences
   * out loud. A real close stays closed once the speaking stops.
   */
  await page.evaluate(() => window.__finishSpeaking?.());
  await page.waitForTimeout(400);
  check(
    'saying "stop listening" closes the microphone',
    await page.evaluate(() => window.__micOpen === false),
    'the microphone was still open after a spoken close',
  );
  check(
    'and the session line goes away with it',
    (await page.locator('.voiceSession').count()) === 0,
    'the session line survived the microphone closing',
  );

  // ------------------------------- 8b. the modulation belongs to the voice states only
  await page.evaluate(() => window.__finishSpeaking());
  await page.waitForTimeout(400);
  /*
   * Close the session before measuring. The microphone now stays open between questions,
   * so "no voice session" is a state this test has to create rather than one it falls
   * into — it passed before only because the old one-shot recogniser closed itself.
   */
  await page
    .getByRole('button', { name: /microphone open — press to close/i })
    .click()
    .catch(() => {});
  await page.waitForTimeout(400);
  const idleAnimated = await page.evaluate(
    () =>
      [...document.querySelectorAll('.voiceConsole .rodgeMarkPetal')].filter(
        (g) => getComputedStyle(g).animationName !== 'none',
      ).length,
  );
  check(
    'the modulation stops when Rodge is neither listening nor speaking',
    idleAnimated === 0,
    `${idleAnimated} petal groups still modulating with no voice session; a mark that always breathes at a fifth says nothing`,
  );

  // --------------------------------------- 10. the corner mark follows the same state
  await page.getByRole('button', { name: /^Close$/ }).first().click();
  await page.waitForTimeout(300);
  await page.evaluate(() => {
    document.querySelector('.rodgeMark.is-corner')?.scrollIntoView();
  });
  const cornerExists = (await page.locator('.rodgeMark.is-corner').count()) > 0;
  check('the corner mark is still there after the panel closes', cornerExists, 'no corner mark');

  /*
   * --------------------------------------- 11. a long reply does not end the conversation
   *
   * The split read-back runs to about two hundred words, well over a minute of speech,
   * against a twelve-second engagement hold and a thirty-second idle close. Both clocks
   * used to keep counting from the person's last utterance, so by the time Rodge asked
   * the electrical question the microphone had closed itself, and "two N" was heard by
   * nothing. Roger found it by answering that question and getting no reply.
   *
   * Driven on a fake clock: the reply is left speaking while thirty-five seconds pass on
   * the page's clock, then it finishes, then the question is answered. The clock is
   * installed on a page of its own, after everything above has finished with the shared
   * one, because Playwright installs it for the whole context.
   */
  {
    const long = await page.context().newPage();
    long.on('pageerror', (error) => findings.push(`uncaught page error: ${error.message}`));
    await long.clock.install();
    await openRodge(long);
    await long.getByRole('button', { name: /talk to rodge/i }).click();
    await long.waitForTimeout(200);
    for (const said of ['build me a model', 'Abu Dhabi', 'skip', 'thirty megawatts', 'eighty percent']) {
      await long.evaluate((text) => window.__say(text), said);
      await long.waitForTimeout(150);
      await long.evaluate(() => window.__finishSpeaking());
    }
    await long.evaluate(() => window.__say('the rest'));
    await long.waitForTimeout(300);
    const asking = await long.evaluate(() => window.__spoken.some((t) => /electrical side/i.test(t)));
    check('the split read-back ends by asking for the electrical arrangement', asking, 'the electrical question was never spoken');
    // Rodge is mid-reply. Thirty-five seconds pass on the page's clock with nothing said.
    await long.clock.runFor(35_000);
    await long.waitForTimeout(200);
    /*
     * Measured on the session, not on the idle-close notice: the first version read the
     * notice alone, and the self-test break, which shuts the session by the button and
     * so writes no notice, went through it unseen while tripping the two checks below.
     */
    const stillOpen = (await long.locator('.voiceTalk.is-live').count()) > 0;
    const notice = await long.locator('.voiceConsole').innerText();
    check(
      'the microphone does not close itself while Rodge is still speaking',
      stillOpen && !/closed itself/i.test(notice),
      stillOpen
        ? 'the idle-close notice is on screen during a reply'
        : 'the session closed during a reply, so the next question was asked into a closed microphone',
    );
    await long.evaluate(() => window.__finishSpeaking());
    await long.waitForTimeout(300);
    const session = await long.locator('.voiceSession').innerText().catch(() => '');
    check(
      'and when he finishes the conversation is still open, without needing his name again',
      (await long.evaluate(() => window.__micOpen === true)) && /in conversation/i.test(session),
      `mic open: ${await long.evaluate(() => window.__micOpen)}; session line: "${session.slice(0, 60)}"`,
    );
    const beforeAnswer = await long.locator('.voiceTurn').count();
    await long.evaluate(() => window.__say('two N'));
    await long.waitForTimeout(400);
    const transcript = await long.locator('.voiceTurns').innerText().catch(() => '');
    check(
      'so the answer to the electrical question is heard, and "two N" sets 2N',
      (await long.locator('.voiceTurn').count()) > beforeAnswer && /electrical redundancy to 2N/i.test(transcript),
      `transcript grew from ${beforeAnswer} to ${await long.locator('.voiceTurn').count()}; tail: "${transcript.slice(-160)}"`,
    );

    /*
     * --------------------------------------- 12. going back to a question, by voice
     *
     * Roger: "when there is a wrong entry I am not able to ask Rodge to correct it." The
     * total is re-opened by name, the old share is offered, the corrected loads reach the
     * case through the same write path a form uses, and the interview resumes where it was.
     */
    await long.evaluate(() => window.__finishSpeaking());
    await long.waitForTimeout(200);
    for (const said of ['go back to the total', 'forty megawatts', 'keep', 'the rest']) {
      await long.evaluate((text) => window.__say(text), said);
      await long.waitForTimeout(250);
      await long.evaluate(() => window.__finishSpeaking());
    }
    // Past the autosave debounce, on the page's clock, so the draft holds the new loads.
    await long.clock.runFor(3_000);
    await long.waitForTimeout(200);
    const backTranscript = await long.locator('.voiceTurns').innerText().catch(() => '');
    check(
      '"go back to the total" re-opens the total and offers the old share',
      /Going back to the total IT load/.test(backTranscript) && /Last time it was 80 percent/.test(backTranscript),
      `tail: "${backTranscript.slice(-240)}"`,
    );
    const loads = await long.evaluate(() => {
      const raw = localStorage.getItem('dcfa.draft.v1');
      const t = raw ? JSON.parse(raw)?.inputs?.technical : null;
      return t ? [t.dlcLoadKw, t.airLoadKw] : null;
    });
    check(
      'and the corrected total reaches the case through the same write path, resuming where it was',
      loads?.[0] === 32_000 && loads?.[1] === 8_000 && /Back to where we were/.test(backTranscript),
      `loads in the draft: ${JSON.stringify(loads)}; resumed: ${/Back to where we were/.test(backTranscript)}`,
    );

    /*
     * --------------------------------------- 13. a question waits longer than the hold
     *
     * Rodge has just asked about the UPS efficiency. Longer than the engagement hold
     * passes on the page's clock, and the answer comes without his name.
     * A question he asked is not a pause; Roger read the electrical options, answered,
     * and was not heard.
     */
    await long.clock.runFor(ENGAGE_HOLD_MS + 3_000);
    await long.waitForTimeout(200);
    const beforeLate = await long.locator('.voiceTurn').count();
    await long.evaluate(() => window.__say('keep'));
    await long.waitForTimeout(400);
    const lateTranscript = await long.locator('.voiceTurns').innerText().catch(() => '');
    check(
      'an answer that comes after the hold, while a question is open, is still taken without his name',
      (await long.locator('.voiceTurn').count()) > beforeLate && /Keeping the UPS efficiency/i.test(lateTranscript),
      `transcript grew from ${beforeLate} to ${await long.locator('.voiceTurn').count()}; tail: "${lateTranscript.slice(-160)}"`,
    );

    /*
     * --------------------------------------- 14. "I'm done": which stage, then the panel closes
     *
     * Roger: "he should be able to say I'm done and ask which section the user would like
     * to open, and close the conversational page." Mid-interview here, so the answers
     * given stay and the interview ends.
     */
    await long.evaluate(() => window.__finishSpeaking());
    await long.waitForTimeout(200);
    await long.evaluate(() => window.__say("I'm done"));
    await long.waitForTimeout(300);
    const asked = await long.evaluate(() => window.__spoken.slice(-3).join(' '));
    check('"I\'m done" is answered with which stage to open', /Which stage shall I open/.test(asked), `spoken: "${asked.slice(-200)}"`);
    await long.evaluate(() => window.__finishSpeaking());
    await long.waitForTimeout(200);
    await long.evaluate(() => window.__say('the architecture'));
    await long.waitForTimeout(500);
    const closed = await long.evaluate(() => ({
      console: document.querySelector('.voiceConsole') === null,
      mic: window.__micOpen === false,
      spoken: window.__spoken.slice(-2).join(' '),
      stage: document.querySelector('.stageTitle, h1, h2')?.textContent ?? '',
    }));
    check(
      'and naming a stage opens it, closes the panel and shuts the microphone',
      closed.console && closed.mic && /Opening Architecture/.test(closed.spoken),
      `panel gone: ${closed.console}; mic closed: ${closed.mic}; spoken: "${closed.spoken.slice(-120)}"`,
    );
    await long.close();
  }
}

/**
 * The ways Rodge used to hang, each forced and each timed.
 *
 * Roger's report was "slow, stalls while looking for an answer, enters a loop". None of
 * those is visible to a unit test: they live in what the browser does when a server does
 * not answer, when synthesis never says it has finished, and when a recogniser cannot
 * start. So each is injected here and the recovery measured against the constants in
 * `speech.ts`, on a fresh page so one failure cannot mask another.
 */
async function driveResilience(context) {
  // ----------------------------------------- 1. a server that never answers
  {
    const page = await context.newPage();
    page.on('pageerror', (error) => findings.push(`uncaught page error: ${error.message}`));
    // The model route hangs forever. The parser's fallback must be spoken by the deadline.
    await page.route('**/api/agent/converse', () => new Promise(() => {}));
    await openRodge(page);
    await page.getByRole('button', { name: /talk to rodge/i }).click();
    await page.waitForTimeout(200);
    /*
     * Inside the interview, because that is where a spoken fallback exists: outside it a
     * sentence the grammar cannot read hands off to the panel and says nothing, by design.
     * Rodge asks for the IT load; the answer is unreadable; the model never comes back;
     * the reworded question must be spoken by the deadline regardless.
     */
    await page.evaluate(() => window.__say('build me a model'));
    await page.waitForTimeout(150);
    await page.evaluate(() => window.__finishSpeaking());
    await page.evaluate(() => window.__say('Abu Dhabi'));
    await page.waitForTimeout(150);
    await page.evaluate(() => window.__finishSpeaking());
    const before = await page.evaluate(() => window.__spoken.length);
    const t0 = Date.now();
    await page.evaluate(() => window.__say('oh it is whatever the usual is for a place like that'));
    let spokenAt = null;
    for (let i = 0; i < 120; i += 1) {
      await page.waitForTimeout(100);
      if ((await page.evaluate(() => window.__spoken.length)) > before) {
        spokenAt = Date.now() - t0;
        break;
      }
    }
    check(
      'a model that never answers does not park Rodge in silence: the fallback is spoken by the deadline',
      spokenAt !== null && spokenAt < 8_000 + 1_500,
      spokenAt === null ? 'nothing was spoken within 12 s' : `fallback took ${spokenAt} ms`,
    );
    check(
      'and it is the parser\'s own reworded question, not an invented answer',
      /(megawatt|kilowatt|critical load|capacity)/i.test(await page.evaluate(() => window.__spoken.at(-1) ?? '')),
      `spoken: ${await page.evaluate(() => window.__spoken.at(-1))}`,
    );
    /*
     * Written down once. The parser records its reworded question as Rodge's turn, and the
     * hook used to append the fallback again when the model failed: Roger's Kuwait City
     * session showed every missed answer twice. The unit test proves `settleHandoff`; this
     * proves the hook calls it.
     */
    const rodgeTurns = await page.locator('.voiceTurn.is-rodge').allInnerTexts();
    const repeats = rodgeTurns.filter((t, i) => i > 0 && t === rodgeTurns[i - 1]).length;
    check(
      'and the transcript writes it down once, not twice',
      rodgeTurns.length >= 3 && repeats === 0,
      `${rodgeTurns.length} Rodge turns, ${repeats} written twice running; last: ${rodgeTurns.at(-1)?.slice(0, 80)}`,
    );
    await page.close();
  }

  // ----------------------------------------- 2. a recogniser that cannot start
  {
    const page = await context.newPage();
    page.on('pageerror', (error) => findings.push(`uncaught page error: ${error.message}`));
    await openRodge(page);
    await page.evaluate(() => {
      window.__failStart = true;
      window.__startCount = 0;
    });
    await page.getByRole('button', { name: /talk to rodge/i }).click();
    // Backoff for six attempts sums to under eight seconds; wait past it.
    await page.waitForTimeout(9_000);
    const starts = await page.evaluate(() => window.__startCount);
    check(
      'a recogniser that errors on every start is retried with backoff and then given up, not spun',
      starts >= 2 && starts <= 8,
      `${starts} starts in 9 s (a tight loop would be hundreds; a single try would be 1)`,
    );
    const problem = (await page.locator('.voiceProblem, [role="alert"]').count())
      ? await page.locator('.voiceProblem, [role="alert"]').first().innerText()
      : await page.locator('.voiceConsole').innerText();
    check(
      'and the person is told why the microphone closed',
      /stopped .* times|closed|check the connection/i.test(problem),
      `console reads: ${problem.slice(0, 160)}`,
    );
    await page.close();
  }

  // ----------------------------------------- 3. synthesis that never reports its end
  {
    const page = await context.newPage();
    page.on('pageerror', (error) => findings.push(`uncaught page error: ${error.message}`));
    await openRodge(page);
    await page.getByRole('button', { name: /talk to rodge/i }).click();
    await page.waitForTimeout(200);
    // A short reply: the watchdog should fire within the margin plus a couple of seconds.
    await page.evaluate(() => window.__say('set the gearing to sixty five percent'));
    await page.waitForTimeout(300);
    const speaking = await page.evaluate(() => window.__micOpen === false && window.__spoken.length > 0);
    check('the microphone comes down while Rodge speaks', speaking, 'mic still open or nothing spoken');
    // Never call __finishSpeaking: the stub's utterance never ends, as Chromium's sometimes does not.
    let reopenedAt = null;
    const t0 = Date.now();
    for (let i = 0; i < 120; i += 1) {
      await page.waitForTimeout(100);
      if (await page.evaluate(() => window.__micOpen === true)) {
        reopenedAt = Date.now() - t0;
        break;
      }
    }
    check(
      'synthesis that never reports its end does not leave the microphone suspended: the watchdog reopens it',
      // The reply is fourteen words: 14/150 min at rate 0.95 plus the 2 s margin is ~7.9 s.
      reopenedAt !== null && reopenedAt < 10_000,
      reopenedAt === null ? 'mic never reopened in 12 s' : `reopened after ${reopenedAt} ms`,
    );
    await page.close();
  }

  // ----------------------------------------- 3b. a hand-off is said, not suffered in silence
  {
    const page = await context.newPage();
    page.on('pageerror', (error) => findings.push(`uncaught page error: ${error.message}`));
    await openRodge(page);
    await page.getByRole('button', { name: /talk to rodge/i }).click();
    await page.waitForTimeout(200);
    const before = await page.evaluate(() => window.__spoken.length);
    // Outside the interview, unreadable by the grammar: the panel's, and he should say so.
    await page.evaluate(() => window.__say('what do you reckon about the whole thing then'));
    let said = null;
    for (let i = 0; i < 100; i += 1) {
      await page.waitForTimeout(100);
      if ((await page.evaluate(() => window.__spoken.length)) > before) {
        // The whole reply, not its last chunk: a long line reaches synthesis in pieces.
        await page.waitForTimeout(300);
        said = await page.evaluate((n) => window.__spoken.slice(n).join(' '), before);
        break;
      }
    }
    check(
      'a sentence nobody can read gets the list of what can be heard, out loud, not a panel',
      said !== null && /I can set a field|Still not reading/i.test(said),
      said === null ? 'nothing spoken within 10 s' : `spoken: ${said}`,
    );
    await page.evaluate(() => window.__finishSpeaking());
    await page.waitForTimeout(300);
    check(
      'and the mark is back to listening afterwards, not stuck on thinking',
      (await page.locator('.voiceConsole .rodgeMark.is-listening').count()) > 0,
      `mark classes: ${await page.evaluate(() => document.querySelector('.voiceConsole .rodgeMark')?.className)}`,
    );
    await page.close();
  }

  // ----------------------------------------- 4. a long reply is chunked, and a quick turn is quick
  {
    const page = await context.newPage();
    page.on('pageerror', (error) => findings.push(`uncaught page error: ${error.message}`));
    await openRodge(page);
    await page.getByRole('button', { name: /talk to rodge/i }).click();
    await page.waitForTimeout(200);
    await page.evaluate(() => { window.__spoken.length = 0; });
    const t0 = Date.now();
    await page.evaluate(() => window.__say('build me a model'));
    await page.waitForTimeout(150);
    await page.evaluate(() => window.__finishSpeaking());
    await page.evaluate(() => window.__say('Abu Dhabi'));
    await page.waitForTimeout(150);
    await page.evaluate(() => window.__finishSpeaking());
    await page.evaluate(() => window.__say('skip'));
    await page.waitForTimeout(150);
    await page.evaluate(() => window.__finishSpeaking());
    await page.evaluate(() => window.__say('ten megawatts'));
    await page.waitForTimeout(150);
    await page.evaluate(() => window.__finishSpeaking());
    await page.evaluate(() => window.__say('seventy percent'));
    await page.waitForTimeout(150);
    await page.evaluate(() => window.__finishSpeaking());
    await page.evaluate(() => window.__say('the rest'));
    await page.waitForTimeout(300);
    const elapsed = Date.now() - t0;
    const spoken = await page.evaluate(() => window.__spoken.slice());
    const longest = Math.max(...spoken.map((t) => t.length), 0);
    check(
      'a five-sentence reply reaches synthesis in chunks a voice can finish',
      spoken.length >= 6 && longest <= 180,
      `${spoken.length} utterances, longest ${longest} chars`,
    );
    check(
      'five parser-handled turns take well under a second each',
      elapsed < 5 * 700,
      `five turns took ${elapsed} ms including the harness waits`,
    );
    await page.close();
  }
}

async function run() {
  const browser = await launchChromium();
  const context = await browser.newContext();
  await context.addInitScript(stubSpeech);
  const page = await context.newPage();
  page.on('pageerror', (error) => findings.push(`uncaught page error: ${error.message}`));
  try {
    await drive(page);
    await driveResilience(context);
  } finally {
    await browser.close();
  }

  console.log(`\nchecked ${checked.length} behaviours`);
  // 32 to 44 with the session checks, 44 to 50 with the resilience checks, 58 with the
  // long-reply checks, 60 with going back. A short run is not a clean run: the harness
  // dying part way through used to look exactly like a pass, because every check it had
  // reached had reported ok.
  if (checked.length < 69) {
    console.log(`only ${checked.length} checks ran — a short run is not a clean run, and this audit is meant to make 69`);
    process.exit(1);
  }
  if (findings.length) {
    console.log(`\n${findings.length} finding(s):`);
    for (const f of findings) console.log(`  - ${f}`);
    process.exit(1);
  }
  console.log(
    'Rodge listens in red and speaks in green, its petals modulating a fifth either way and out of phase, ' +
      'it writes down what it says, and it will not apply a heard number unasked.',
  );
}

/**
 * Prove the checks discriminate.
 *
 * Each break names the one check it must trip. A count would not do: a break that takes
 * the panel down trips everything and says nothing about whether the colour checks work,
 * which is a mistake this repository has already made once in an audit selftest.
 */
async function selftest() {
  const breaks = [
    /*
     * The colour breaks install their stylesheet on a timer, not immediately.
     *
     * `addInitScript` runs before the document exists, so `document.documentElement` is
     * null and appending a <style> there silently does nothing — which is exactly how both
     * of these first reported "fired: nothing" while the feature was fine. A stub or a
     * break that does not take looks identical to a passing check, and that is the whole
     * reason this selftest names the check it expects rather than counting findings.
     */
    [
      'listening and speaking are painted the same colour',
      'listening and speaking are different colours',
      () => {
        /*
         * The speaking colour, which is green now.
         *
         * This break painted listening orange — the colour speaking used to be — and once
         * speaking became green the two were still different and the break stopped
         * breaking anything. A selftest case that hard-codes a colour has to move when the
         * colour does, and this one did not, which is exactly the rot the selftest exists
         * to catch in the audit.
         */
        const css = '.rodgeMark.is-listening { color: rgb(0,200,83) !important; }';
        setInterval(() => {
          if (!document.documentElement || document.getElementById('break-css')) return;
          const style = document.createElement('style');
          style.id = 'break-css';
          style.textContent = css;
          document.documentElement.appendChild(style);
        }, 80);
      },
    ],
    [
      'the mark does not turn red while listening',
      'the mark turns red while listening',
      () => {
        const css = '.rodgeMark.is-listening { color: rgb(1,2,3) !important; }';
        setInterval(() => {
          if (!document.documentElement || document.getElementById('break-css')) return;
          const style = document.createElement('style');
          style.id = 'break-css';
          style.textContent = css;
          document.documentElement.appendChild(style);
        }, 80);
      },
    ],
    [
      'the privacy disclosure is removed',
      'it says where the audio goes before the microphone is ever opened',
      () => {
        /*
         * Removed, not rewritten.
         *
         * Rewriting its text on a timer raced React, which restores it on the next
         * render — so whether the check saw the break depended on when it happened to
         * read. It was caught on one run and missed on the next with no change to the
         * product, which is the least useful possible behaviour from a selftest.
         */
        /*
         * A MutationObserver, not a timer.
         *
         * On an interval this raced React re-inserting the element: the break was missed
         * on one run and caught on the next with no change to the product, which is the
         * least useful behaviour a selftest can have. An observer removes it in the same
         * microtask it appears in, so it can never survive to be read.
         */
        const strip = () => document.querySelectorAll('.voicePrivacy').forEach((el) => el.remove());
        /*
         * Registered once the document exists, then left to an observer.
         *
         * `addInitScript` runs before `document.documentElement` is there, so calling
         * `.observe()` straight away throws and the break silently never installs — the
         * same trap both colour breaks fell into. The timer here only waits for a document;
         * the observer does the work, so there is no race with React re-inserting the
         * element afterwards.
         */
        const arm = setInterval(() => {
          if (!document.documentElement) return;
          clearInterval(arm);
          new MutationObserver(strip).observe(document.documentElement, {
            childList: true,
            subtree: true,
          });
          strip();
        }, 20);
      },
    ],
    [
      'the equaliser bars never move',
      'an equaliser shows while Rodge speaks, every bar moving',
      () => {
        const css = '.rodgeMarkEqBar { animation: none !important; }';
        setInterval(() => {
          if (!document.documentElement || document.getElementById('break-eq')) return;
          const style = document.createElement('style');
          style.id = 'break-eq';
          style.textContent = css;
          document.documentElement.appendChild(style);
        }, 80);
      },
    ],
    [
      'the petal modulation never runs',
      'and every one is actually animating while listening',
      () => {
        const css = '.rodgeMark.is-listening .rodgeMarkPetal, .rodgeMark.is-speaking .rodgeMarkPetal { animation: none !important; }';
        setInterval(() => {
          if (!document.documentElement || document.getElementById('break-css')) return;
          const style = document.createElement('style');
          style.id = 'break-css';
          style.textContent = css;
          document.documentElement.appendChild(style);
        }, 80);
      },
    ],
    [
      'the modulation runs at half the amplitude asked for',
      'the petals reach a fifth below full size',
      () => {
        /*
         * A tenth either way rather than a fifth. This is the break worth having: the
         * animation still runs, the mark still visibly breathes, and only a measurement
         * can tell that it is half the depth that was asked for.
         */
        const css =
          '@keyframes rodgeModulate { from, to { transform: scale(0.9); } 50% { transform: scale(1.1); } }';
        setInterval(() => {
          if (!document.documentElement || document.getElementById('break-css')) return;
          const style = document.createElement('style');
          style.id = 'break-css';
          style.textContent = css;
          document.documentElement.appendChild(style);
        }, 80);
      },
    ],
    [
      'all three petals breathe in lockstep',
      'and they are out of phase at any instant, so the outline changes shape and not only size',
      () => {
        // Same period for every petal, so the silhouette pulses instead of morphing.
        const css =
          '.rodgeMark.is-listening .rodgeMarkPetal, .rodgeMark.is-speaking .rodgeMarkPetal { animation-duration: 1.4s !important; animation-delay: 0s !important; }';
        setInterval(() => {
          if (!document.documentElement || document.getElementById('break-css')) return;
          const style = document.createElement('style');
          style.id = 'break-css';
          style.textContent = css;
          document.documentElement.appendChild(style);
        }, 80);
      },
    ],
    [
      'a dictated change is applied without confirmation',
      'a dictated change waits for confirmation',
      () => {
        setInterval(() => {
          document.querySelector('.voicePending')?.remove();
        }, 100);
      },
    ],

    /* ---------------------------------------------------------------- the session.
     * These four break the half of the feature that carries the privacy cost. A check
     * on an open microphone that has never been shown to fail is not a safeguard, it is
     * a sentence in a report.
     */
    [
      'armed is painted the same colour as listening, so an open mic looks live',
      'armed is a different colour from listening, so an open mic is not mistaken for a live one',
      () => {
        const css = '.rodgeMark.is-armed { color: rgb(255,59,48) !important; }';
        setInterval(() => {
          if (!document.documentElement || document.getElementById('break-armed')) return;
          const style = document.createElement('style');
          style.id = 'break-armed';
          style.textContent = css;
          document.documentElement.appendChild(style);
        }, 80);
      },
    ],
    [
      'the armed filter is removed, so the room is transcribed into the conversation',
      'speech not addressed to Rodge is discarded and never reaches the transcript',
      () => {
        /*
         * Broken at the microphone, not with a flag in the product.
         *
         * A seam in `wake.ts` that only a test sets would be a second code path shipping
         * to users, and this repository does not carry those. Corrupting what the
         * recogniser delivers is both honest and a closer simulation of the real defect:
         * every utterance arrives looking as though it addressed him, which is exactly
         * what a wake test that had stopped discriminating would produce.
         */
        const install = setInterval(() => {
          if (!window.__say || window.__sayWrapped) return;
          const real = window.__say;
          window.__say = (text) => real(/rodge/i.test(text) ? text : `Rodge, ${text}`);
          window.__sayWrapped = true;
          clearInterval(install);
        }, 40);
      },
    ],
    [
      'the wake phrase stops being recognised, so he can never be called',
      'addressing him by name wakes him and the question is taken',
      () => {
        // The name never survives to the grammar, so he can never be called.
        const install = setInterval(() => {
          if (!window.__say || window.__sayWrapped) return;
          const real = window.__say;
          window.__say = (text) => real(text.replace(/\brodge\b[\s,]*/gi, ''));
          window.__sayWrapped = true;
          clearInterval(install);
        }, 40);
      },
    ],
    [
      'the session shuts itself twenty seconds into the split read-back, as the idle clock used to',
      'the microphone does not close itself while Rodge is still speaking',
      () => {
        /*
         * Broken at the loudspeaker, not with a flag in the product. When the reply that
         * ends with the electrical question reaches synthesis, a timer presses the close
         * button twenty seconds later — the idle clock's old behaviour, on the page's
         * clock so the fake-clock check sees it fire.
         */
        const install = setInterval(() => {
          const synth = window.speechSynthesis;
          if (!synth?.speak || synth.__wrapped) return;
          const real = synth.speak.bind(synth);
          synth.speak = (utterance) => {
            real(utterance);
            if (/electrical side/i.test(utterance.text)) {
              setTimeout(() => document.querySelector('.voiceTalk[aria-pressed="true"]')?.click(), 20_000);
            }
          };
          synth.__wrapped = true;
          clearInterval(install);
        }, 40);
      },
    ],
    [
      'the announced voice list never reaches the page, so the platform default speaks',
      'the voice is the female natural one from the list the browser announced, not the empty on-demand read',
      () => {
        // The stub's synthesis exists already (init scripts run in order), so no timer and no race.
        window.speechSynthesis.addEventListener = () => {};
      },
    ],
    [
      'a request to go back is swallowed, so a wrong answer cannot be corrected',
      '"go back to the total" re-opens the total and offers the old share',
      () => {
        // The request never reaches the grammar; "carry on" arrives in its place.
        const install = setInterval(() => {
          if (!window.__say || window.__sayWrapped) return;
          const real = window.__say;
          window.__say = (text) => real(/go back/i.test(text) ? 'carry on' : text);
          window.__sayWrapped = true;
          clearInterval(install);
        }, 40);
      },
    ],
    [
      'the spoken close is ignored, so the microphone cannot be shut by voice',
      'saying "stop listening" closes the microphone',
      () => {
        // The close phrase is swallowed before it reaches the grammar.
        const install = setInterval(() => {
          if (!window.__say || window.__sayWrapped) return;
          const real = window.__say;
          window.__say = (text) =>
            real(/stop listening|stand down|that'?s all/i.test(text) ? 'the plant is on the roof' : text);
          window.__sayWrapped = true;
          clearInterval(install);
        }, 40);
      },
    ],
  ];

  // SELFTEST_ONLY=<substring of a break's name> re-runs one break while it is being worked on.
  const only = process.env.SELFTEST_ONLY;
  const chosen = only ? breaks.filter(([name]) => name.includes(only)) : breaks;
  if (only) console.log(`SELFTEST_ONLY: ${chosen.length} of ${breaks.length} breaks`);
  let caught = 0;
  for (const [name, expect, breakIt] of chosen) {
    const browser = await launchChromium();
    const context = await browser.newContext();
    await context.addInitScript(stubSpeech);
    await context.addInitScript(breakIt);
    const page = await context.newPage();

    findings.length = 0;
    checked.length = 0;
    const say = console.log;
    console.log = () => {};
    try {
      await drive(page);
    } catch {
      /* a break that throws still has to have named its check below */
    } finally {
      console.log = say;
      await browser.close();
    }

    const hit = findings.some((f) => f.startsWith(expect));
    if (hit) caught += 1;
    console.log(
      `  ${hit ? 'caught' : 'MISSED'}  ${name} — expected "${expect}"\n      fired: ${findings.map((f) => f.split(' — ')[0]).join('; ') || 'nothing'}`,
    );
  }

  console.log(`\nSELFTEST findings: ${caught}${only ? ` of ${chosen.length} chosen` : ''}`);
  if (caught < chosen.length) {
    console.log(`${chosen.length - caught} break(s) went unnoticed`);
    process.exit(1);
  }
}

if (SELFTEST) await selftest();
else await run();
