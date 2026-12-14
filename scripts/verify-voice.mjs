import { launchChromium } from './lib/browser.mjs';
import { readFileSync } from 'node:fs';

/**
 * A pause longer than any the product used to tolerate.
 *
 * There was an engagement hold here, read off `useVoice.ts`, and the checks below stepped
 * the page's clock past it to reach the `armed` state — a microphone held open listening
 * for Rodge's name. That whole model is gone: the panel runs the same continuous exchange
 * as the intake screen, opened by a press and closed by a press, never by a timer. So
 * what was a figure to step past is now a figure to step past and find nothing has
 * happened, which is the point. Generous on purpose — a hold this long would have closed
 * the old microphone twice over.
 */
const LONG_PAUSE_MS = 60_000;

/**
 * The settle window the conversation screen joins a sentence in, read off the source for
 * the same reason as the figure above: a copy here that drifted from `speech.ts` would
 * both time the waits wrongly and, worse, silently neuter the selftest break aimed at it,
 * which cancels timers of exactly this length.
 */
const SETTLE_MS = Number(
  (readFileSync(new URL('../src/agent/speech.ts', import.meta.url), 'utf8').match(/SETTLE_MS = ([\d_]+)/) ?? [, '0'])[1].replace(/_/g, ''),
);
if (!(SETTLE_MS > 0)) throw new Error('could not read SETTLE_MS from src/agent/speech.ts');

/**
 * How many times a recogniser that hears nothing is restarted before the microphone gives
 * up and says so. Read off the source for the same reason as the window above: the bound
 * on the give-up check is derived from it, and a copy here would drift into a number that
 * fits the last run rather than the behaviour.
 */
const MAX_RESTARTS_WITHOUT_RESULT = Number(
  (readFileSync(new URL('../src/agent/speech.ts', import.meta.url), 'utf8').match(
    /MAX_RESTARTS_WITHOUT_RESULT = ([\d_]+)/,
  ) ?? [, '0'])[1].replace(/_/g, ''),
);
if (!(MAX_RESTARTS_WITHOUT_RESULT > 0)) {
  throw new Error('could not read MAX_RESTARTS_WITHOUT_RESULT from src/agent/speech.ts');
}

/**
 * Say something, and let it settle before reading anything.
 *
 * `window.__say` delivers a final result exactly as the API does, and that used to be the
 * whole of it: the old microphone acted on each result the moment it arrived, so a check
 * could assert two hundred milliseconds later. The microphone now holds what it hears for
 * `SETTLE_MS` and joins anything else that arrives inside that window, which is what stops
 * a sentence with a comma in it being cut in half and sent as two.
 *
 * So every utterance has to be given its settle window, and two utterances meant as
 * separate answers have to be further apart than one. Without that, this file read the
 * screen before anything had been sent — and, worse, delivered five answers to a guided
 * interview that arrived as one sentence reading "two N go back to the total forty
 * megawatts keep the rest". Both failure modes look exactly like a broken microphone.
 *
 * The settle window is a timer, so on a page with a mocked clock it has to be stepped
 * past, and on a page without one, waited out. This file has pages of both kinds and the
 * difference is not visible at the call site, so it does both.
 */
/**
 * How long `says` has deliberately spent waiting, in total.
 *
 * The settle window means every spoken answer costs the harness over a second before the
 * product has done anything at all, and the timing check below measures wall time. Without
 * this it was measuring its own patience: five turns "took" 4.4 s, of which 4.2 s was this
 * file waiting on purpose. Counted here and subtracted there, so the budget still catches a
 * product that got slower.
 */
let harnessWaitedMs = 0;

/** A wait this file took on purpose, counted so the timing check can discount it. */
async function waited(page, ms) {
  harnessWaitedMs += ms;
  await page.waitForTimeout(ms);
}

async function says(page, text) {
  /*
   * Spoken into an OPEN microphone, as a person would.
   *
   * His reply shuts the microphone and it comes back when he finishes. A result delivered
   * in between reaches a recogniser the screen has already abandoned, where it is dropped
   * without a trace — no turn, no reply, nothing spoken. That reads exactly like a broken
   * microphone, and cost an afternoon of reading the wrong code: the utterances were
   * arriving, at a recogniser that had stopped caring.
   *
   * So: release a held utterance, and press the button if it is still shut. This cannot
   * hide a microphone that fails to reopen, because every check that asserts reopening
   * reads `__micOpen` itself before anything here touches it.
   */
  const open = () => page.evaluate(() => window.__micOpen === true);
  if (!(await open())) {
    await page.evaluate(() => window.__finishSpeaking?.());
    await waited(page, 250);
  }
  if (!(await open())) {
    /*
     * Still shut, with the exchange live: his turn ended without an utterance to release,
     * so nothing reopened it and the button reads "In conversation" rather than "Talk to
     * Rodge". Pressing it ends the exchange; pressing it again opens a fresh one. Both, in
     * that order, because a half-open state is the one thing a spoken answer cannot reach.
     */
    await page.getByRole('button', { name: /press to stop/i }).first().click().catch(() => {});
    await waited(page, 200);
    await page.getByRole('button', { name: /^talk to rodge$/i }).first().click().catch(() => {});
    await waited(page, 250);
  }
  await page.evaluate((t) => window.__say(t), text);
  let stepped = true;
  try {
    await page.clock.fastForward(SETTLE_MS + 200);
  } catch {
    stepped = false;
  }
  await waited(page, stepped ? 350 : SETTLE_MS + 500);
}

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
      /*
       * How many have been built, and which was first.
       *
       * The conversation screen runs one continuous recogniser and builds a fresh one
       * whenever the last ended itself, so the count is the only evidence that silence was
       * tolerated rather than merely survived — a screen that kept the first recogniser
       * and a screen that restarted it look identical from outside. The first one is kept
       * because a break below delivers a result to a recogniser the screen has already
       * abandoned, which is what "the microphone is open and nothing happens" is.
       */
      window.__built = (window.__built ?? 0) + 1;
      window.__firstRecognition ??= this;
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
      /*
       * The same thing with the error named, because the conversation screen does not
       * treat them alike: `no-speech` is a pause and is restarted, `not-allowed` means the
       * microphone cannot run at all and ends the exchange with a sentence about it. One
       * flag that always said `network` could not reach either path.
       */
      if (window.__startError) {
        this.onerror?.({ error: window.__startError });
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
  /*
   * A bout of silence, delivered the way Chromium delivers one: the error, then the end of
   * the session. The commonest event in the whole API, and the one the conversation screen
   * has to shrug off — anybody who presses the button and thinks for a moment before
   * speaking produces it.
   */
  window.__noSpeech = () => {
    const r = window.__recognition;
    if (!r) throw new Error('no recogniser was created');
    r.onerror?.({ error: 'no-speech' });
    r.onend?.();
  };
  /*
   * Counted, so a check that claims the microphone came back on the watchdog alone can
   * prove nothing released the utterance by hand. The claim is about a cue that never
   * arrives, and a harness that quietly supplied it would read exactly like a pass.
   */
  window.__finishCount = 0;
  window.__finishSpeaking = () => {
    window.__finishCount += 1;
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
   * A PUE used to be typed here, so the case had at least one figure genuinely known —
   * otherwise every money figure read as unknown for want of a cost basis, and so did the
   * facility load, which is the IT load times the PUE. The case was too thin to prove the
   * other half: that a real engine figure does get spoken.
   *
   * There is nothing to type any more. PUE became a derived field, computed from the loop
   * temperatures, with no box to fill — which is why this run died in setup on every CI
   * run from early November, fifteen seconds in, without ever reaching a voice assertion.
   * The case still has its known figure; the engine now supplies it rather than the test.
   */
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
    'the talk button says the microphone is live, and that pressing it again stops',
    /listening|in conversation/i.test(await page.locator('.voiceTalk').innerText()) &&
      /press to stop/i.test(await page.locator('.voiceTalk').innerText()),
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
  /*
   * Measured as a DELTA on what has been spoken, and waited for rather than slept past.
   *
   * The fixed wait that was here read `__utterance` at a moment of this file's choosing and
   * `__spoken.slice(-1)` whether or not this turn had produced it — so when a spoken answer
   * went missing, these three checks reported the voice and the pitch of the PREVIOUS
   * reply, which the transcript had already proved was spoken correctly. Three checks
   * passing on evidence from a turn they were not about is worse than three failing.
   */
  const spokenBefore = await page.evaluate(() => window.__spoken.length);
  await says(page, 'what is the minimum DSCR');
  await waitUntil(page, (n) => window.__spoken.length > n, 8_000, spokenBefore);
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
  await says(page, 'what is the facility load');
  // Waited for, not slept past, and for the same reason as above: this reads `__spoken[0]`
  // against an array emptied beforehand, so a reply that arrives late lands at [0] and is
  // read as the answer to a question it was not about.
  await waitUntil(page, () => window.__spoken.length > 0, 8_000);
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
  await says(page, 'set the gearing to seventy one percent');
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
    'pressing Talk opens the microphone and he is addressed from that moment, with no name to say',
    (await page.evaluate(() => window.__micOpen === true)) &&
      (await page.locator('.voiceConsole .rodgeMark.is-listening').count()) > 0,
    'the exchange did not open listening',
  );

  await says(page, 'what is the model horizon');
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
   * --- his turn.
   *
   * The microphone comes down while he answers — an open one transcribes him and answers
   * his own question — and the exchange has to survive that, or every reply ends the
   * conversation. This is what the `armed` state means now: a live exchange in which you
   * are not being transcribed. It used to mean a microphone held open waiting to hear his
   * name, which is the thing this change removed.
   */
  await says(page, 'what is the total capex');
  await page.waitForTimeout(500);
  const hisTurn = {
    mic: await page.evaluate(() => window.__micOpen),
    live: (await page.locator('.voiceTalk.is-live').count()) > 0,
    line: await page.locator('.voiceSession').innerText().catch(() => ''),
  };
  check(
    'the microphone is shut while he answers, with the exchange still running',
    hisTurn.mic === false && hisTurn.live,
    `mic open: ${hisTurn.mic}; exchange live: ${hisTurn.live} — a microphone open during his reply transcribes him`,
  );
  check(
    'and the console says it is his turn, rather than leaving a shut microphone unexplained',
    /his turn/i.test(hisTurn.line),
    `session line read "${hisTurn.line.slice(0, 80)}"`,
  );

  await page.evaluate(() => window.__finishSpeaking());
  await page.waitForTimeout(400);

  /*
   * NOT CHECKED HERE: that a long silence leaves the exchange standing.
   *
   * It does not, and deliberately. A recogniser that ends itself with nothing heard is
   * restarted, counted, and given up on after `MAX_RESTARTS_WITHOUT_RESULT` — a microphone
   * that cannot hear anything is a microphone worth closing, and it says so rather than
   * stopping quietly. That behaviour has its own check in the resilience block, and a
   * check here claiming silence costs nothing would contradict it. What matters on this
   * screen is that his own question does not expire, which is the check further down.
   */

  /*
   * --- speech with no name in it.
   *
   * THE INVERTED CHECK. This used to assert the opposite: that an utterance which never
   * named Rodge was discarded without being shown, stored or sent on. That was honest
   * about a wake word, and it is exactly what made the panel useless to talk to — every
   * question needed his name first. Inside an exchange everything heard is now an answer,
   * so the same sentence must reach the transcript. Measured as a delta against a phrase
   * that appears nowhere else in this run: an earlier version of the paired check read a
   * substring of a growing transcript and passed whether the wake word worked or not.
   */
  const beforeStray = await page.locator('.voiceTurn, .voiceTranscript li').count();
  await says(page, 'the chiller plant is on the roof');
  await page.waitForTimeout(600);
  const afterStray = await page.locator('.voiceTurn, .voiceTranscript li').count();
  check(
    'speech inside the exchange is taken without his name, instead of being discarded',
    afterStray > beforeStray,
    `the transcript did not grow on an utterance that never named him: ${beforeStray} then ${afterStray}`,
  );
  check(
    'and it is written down, so there is a record of what he was told',
    (await page.locator('.voiceConsole').innerText()).includes('chiller plant'),
    'what was said inside the exchange never appeared on screen',
  );

  // --- closing by voice
  await page.evaluate(() => window.__finishSpeaking?.());
  await page.waitForTimeout(300);
  await says(page, 'stop listening');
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
    .getByRole('button', { name: /press to stop/i })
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
      await says(long, said);
      await long.waitForTimeout(150);
      await long.evaluate(() => window.__finishSpeaking());
    }
    await says(long, 'the rest');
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
      (await long.evaluate(() => window.__micOpen === true)) && /listening/i.test(session),
      `mic open: ${await long.evaluate(() => window.__micOpen)}; session line: "${session.slice(0, 60)}"`,
    );
    const beforeAnswer = await long.locator('.voiceTurn').count();
    await says(long, 'two N');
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
      await says(long, said);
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
     * --------------------------------------- 13. a question waits a long time
     *
     * Rodge has just asked about the UPS efficiency. A full minute passes on the page's
     * clock with nothing said, and then the answer comes.
     *
     * This was written against the engagement hold: the complaint behind it was that
     * Roger read the electrical options, answered, and was not heard, because the hold
     * had expired and the answer arrived without his name on it. There is no hold to
     * outlast any more, so what this now proves is that reading a long list of options
     * before answering costs nothing at all.
     */
    await long.clock.runFor(LONG_PAUSE_MS);
    await long.waitForTimeout(200);
    const beforeLate = await long.locator('.voiceTurn').count();
    await says(long, 'keep');
    await long.waitForTimeout(400);
    const lateTranscript = await long.locator('.voiceTurns').innerText().catch(() => '');
    check(
      'an answer that comes a minute after his question is still taken, with no name on it',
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
    await says(long, "I'm done");
    await long.waitForTimeout(300);
    const asked = await long.evaluate(() => window.__spoken.slice(-3).join(' '));
    check('"I\'m done" is answered with which stage to open', /Which stage shall I open/.test(asked), `spoken: "${asked.slice(-200)}"`);
    await long.evaluate(() => window.__finishSpeaking());
    await long.waitForTimeout(200);
    await says(long, 'the architecture');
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
    await says(page, 'build me a model');
    await page.waitForTimeout(150);
    await page.evaluate(() => window.__finishSpeaking());
    await says(page, 'Abu Dhabi');
    await page.waitForTimeout(150);
    await page.evaluate(() => window.__finishSpeaking());
    const before = await page.evaluate(() => window.__spoken.length);
    const t0 = Date.now();
    await says(page, 'oh it is whatever the usual is for a place like that');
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
    /*
     * WHAT THIS USED TO ASSERT. That a recogniser erroring on every start was retried with
     * backoff two to eight times and then given up on. That was the old microphone, which
     * treated every error alike and so had to retry them all; this one reads the error.
     *
     * `no-speech` is a pause and is retried with backoff and eventually given up on out
     * loud — that path has its own check in the conversation block, and it is the one that
     * matters, because silence is the commonest event in the whole API. `network` is not a
     * pause: it means the transcription service cannot be reached, and retrying into it six
     * times just delays telling somebody something they can act on. So: one start, then the
     * reason, with a way out.
     */
    check(
      'a recogniser that cannot reach the network says so at once, rather than retrying into it',
      starts === 1,
      `${starts} starts in 9 s — one is right for a named fault; retrying it is a loop against a remote service`,
    );
    const problem = (await page.locator('.voiceProblem, [role="alert"]').count())
      ? await page.locator('.voiceProblem, [role="alert"]').first().innerText()
      : await page.locator('.voiceConsole').innerText();
    check(
      'and the person is told what failed and what to do about it, not just that it closed',
      /needs the network|could not reach/i.test(problem) && /press speak|type instead/i.test(problem),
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
    await says(page, 'set the gearing to sixty five percent');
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
    await says(page, 'what do you reckon about the whole thing then');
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
    const waited0 = harnessWaitedMs;
    await says(page, 'build me a model');
    await page.waitForTimeout(150);
    await page.evaluate(() => window.__finishSpeaking());
    await says(page, 'Abu Dhabi');
    await page.waitForTimeout(150);
    await page.evaluate(() => window.__finishSpeaking());
    await says(page, 'skip');
    await page.waitForTimeout(150);
    await page.evaluate(() => window.__finishSpeaking());
    await says(page, 'ten megawatts');
    await page.waitForTimeout(150);
    await page.evaluate(() => window.__finishSpeaking());
    await says(page, 'seventy percent');
    await page.waitForTimeout(150);
    await page.evaluate(() => window.__finishSpeaking());
    await says(page, 'the rest');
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
      elapsed - (harnessWaitedMs - waited0) < 5 * 700,
      `five turns took ${elapsed} ms wall, ${elapsed - (harnessWaitedMs - waited0)} ms of it the product's own`,
    );
    await page.close();
  }
}

/**
 * Open the conversation the landing page's own button opens, with the model stubbed.
 *
 * Reached by clicking "Build it with Rodge", which is the route a person takes; the panel
 * every check above drives is a different screen behind the Financing stage.
 *
 * The turns are scripted rather than taken from the model. The audit runs with no key, and
 * a check on turn-taking has to know what the next line will be: the microphone comes back
 * when a line has finished being spoken, and a line nobody chose is a deadline nobody can
 * compute. Every scripted line is different from the one before it, because `toSpeak`
 * refuses to speak a line already spoken — two identical replies running would leave the
 * exchange waiting on an utterance that was never made, which would be this harness
 * measuring its own script.
 *
 * Returns the live list of what reached the model, which is what "sent" and "held" are
 * read off: counting turns on screen cannot tell an answer that was held in the composer
 * from one that was never heard.
 */
async function openConversation(page, replies = []) {
  const said = [];
  /*
   * What the PERSON sent, which is not every turn.
   *
   * Rodge opens the conversation, and he does it by taking a turn with nothing said —
   * that empty first entry is him arriving, not somebody answering. Three checks below
   * count answers, and counting `said` instead reported every one of them one too high:
   * an answer correctly joined from two fragments read as two answers, and a figure
   * correctly held back in the composer read as one that had been sent. The product was
   * right in all three; the arithmetic was not.
   */
  const answers = [];
  const queue = [...replies];
  await page.route('**/api/agent/intake', async (route) => {
    const sent = JSON.parse(route.request().postData() ?? '{}');
    said.push(sent.said);
    if (String(sent.said ?? '').trim() !== '') answers.push(sent.said);
    const reply = queue.shift() ?? { say: `Noted, turn ${said.length}.` };
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      /*
       * The case travels with the turn and comes back with the turn's writes on it, so the
       * case sent is the case handed back. A stub that returned anything else would be
       * rewriting a case it is only borrowing, and the screen reads its own case from here.
       *
       * `told` and `ready` are the turn's current shape and both are required: the screen
       * spreads `told` to learn what the person has actually stated, so a stub omitting it
       * does not produce a wrong reading, it throws. They replaced `want` and `done`, which
       * belonged to the interview this screen was rebuilt out of — `want` named the one
       * field being asked about, and a conversation does not have one.
       */
      body: JSON.stringify({
        result: { kind: 'turn', writes: [], told: sent.told ?? [], ready: false, ...reply },
        scenario: sent.scenario,
      }),
    });
  });
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: /build it with rodge/i }).click();
  await page.waitForSelector('.rodgeTalk', { timeout: 15_000 });
  /*
   * The greeting is spoken on arrival and the stub's utterance never ends on its own, so it
   * is released here. Left outstanding it is an open deadline that every measurement after
   * it would be racing, and the microphone is only ever meant to come back on his finishing.
   */
  await page.evaluate(() => window.__finishSpeaking());
  return { said, answers };
}

/**
 * Make sure the conversation is listening, whatever it took to get there.
 *
 * The screen now opens its own exchange — pressing "Build it with Rodge" is the press, and
 * asking for a second one labelled "Speak" was the defect. So the button is no longer the
 * way in, and pressing it here would do the opposite of what every call site meant: it
 * ENDS a running exchange. Seven checks pressed it on the way to their real assertion and
 * would each have shut the microphone they were about to measure.
 *
 * Pressed only when it still reads "Speak", which is the state after a fault or a
 * give-up — both of which these checks deliberately reach. Returns what it did, so a check
 * can say whether a press was needed at all.
 */
async function ensureListening(page) {
  const label = () => page.locator('.rodgeMic').textContent().catch(() => '');
  if (/^\s*Speak\s*$/.test(await label())) {
    await page.locator('.rodgeMic').click();
    await page.waitForTimeout(200);
    return 'pressed';
  }
  return 'already';
}

/**
 * Stop the exchange and start a fresh one, so a fault installed after the screen opened is
 * actually met by a `start()`.
 *
 * The screen now opens listening, which means a recogniser is already running before a
 * test has had the chance to make the next one fail. Two checks set `__startError` and
 * then waited for a start that never came — "0 start(s)" — and read a healthy screen as a
 * broken one. Pressing twice puts the fault in front of a real start, which is what both
 * of them are about.
 */
async function restartListening(page) {
  const label = async () => (await page.locator('.rodgeMic').textContent().catch(() => '')) ?? '';
  if (!/^\s*Speak\s*$/.test(await label())) {
    await page.locator('.rodgeMic').click();
    await page.waitForTimeout(250);
  }
  await page.locator('.rodgeMic').click();
  await page.waitForTimeout(250);
}

/** Everything the conversation screen is saying about itself, in one read. */
const rodgeState = (page) =>
  page.evaluate(() => ({
    mic: document.querySelector('.rodgeMic')?.textContent ?? null,
    subtitle: document.querySelector('.rodgeTalkHead small')?.textContent ?? '',
    composer: document.querySelector('.rodgeInput')?.value ?? null,
    held: document.querySelector('.rodgeHold') !== null,
    micOpen: window.__micOpen === true,
    saying: window.__utterance?.text ?? null,
    built: window.__built ?? 0,
    starts: window.__startCount ?? 0,
    finishes: window.__finishCount ?? 0,
    onScreen: document.querySelector('.rodgeTalk') !== null,
    thread: document.querySelector('.rodgeThread')?.innerText ?? '',
  }));

/**
 * Wait for the page to satisfy a condition, and report how long it took.
 *
 * Polled rather than slept, because what is being measured is the product's own deadlines:
 * a fixed wait either reads before one has fired, which looks like a defect, or long after,
 * which hides a recovery that took four times longer than it should.
 */
async function waitUntil(page, condition, limitMs = 12_000, arg = undefined) {
  const t0 = Date.now();
  for (let i = 0; i < Math.ceil(limitMs / 100); i += 1) {
    if (await page.evaluate(condition, arg)) return Date.now() - t0;
    await page.waitForTimeout(100);
  }
  return null;
}

/**
 * The same, for a condition held here rather than on the page — what reached the model.
 *
 * Returns the wait in ms, or null if it never came true. Null is the useful half: a check
 * that asserts something did NOT happen has to have waited out the window in which it
 * could have, and a fixed sleep does not do that under load.
 *
 * This is what the selftest caught. Two checks slept `SETTLE_MS` plus a fraction and then
 * read, which is long enough on an idle machine and not on a loaded one. When the sleep
 * expired first, the deliberately broken build had not yet done the bad thing and read
 * exactly like the fixed one, so the break went unnoticed — in CI, in the run that turned
 * this branch red, and in two local runs on a different check each time. A check that can
 * pass because the machine was busy is not a check.
 */
async function waitForValue(predicate, limitMs = 6_000) {
  const t0 = Date.now();
  for (let i = 0; i < Math.ceil(limitMs / 50); i += 1) {
    if (predicate()) return Date.now() - t0;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return null;
}

/**
 * The screen a person actually reaches, which nothing above this touches.
 *
 * Everything above drives `VoiceConsole` — the wake-word panel behind the Financing stage.
 * The conversation is a different component over a different hook with its own decisions
 * (`Conversation.tsx`, `useTalk.ts`, `talk.ts`), and it is the one the landing page opens.
 *
 * That gap let a regression ship and stay green. `useTalk` was written from `useVoice` and
 * lost four things on the way across: `continuous`, the restart on `onend`, the tolerance
 * of `no-speech` and `aborted`, and the synthesis watchdog. The microphone shut within
 * seconds of being opened and the conversation did not happen at all — while three lines
 * of this audit went on reporting, truthfully, that a recogniser is retried with backoff
 * and then given up on, that the person is told why the microphone closed, and that the
 * watchdog reopens a microphone synthesis has left suspended. All three are about the
 * panel nobody sees.
 *
 * So each behaviour here is pressed on the shipped screen. Each runs on a page of its own:
 * these are failure paths, a microphone that has given up stays given up, and on a shared
 * page the first failure would decide every answer after it.
 */
async function driveRodge(context) {
  const open = async (replies) => {
    const page = await context.newPage();
    page.on('pageerror', (error) => findings.push(`uncaught page error: ${error.message}`));
    const { said, answers } = await openConversation(page, replies);
    return { page, said, answers };
  };

  /* ------------------------------------------- 1. a pause to think is not the end of a turn
   *
   * Chromium raises `no-speech` after a few seconds of quiet and ends the session with it.
   * The screen that shipped treated every error as the end of the exchange, so pressing the
   * button and pausing before speaking put it straight back to "Speak" — and a person who
   * does that twice concludes, correctly on the evidence in front of them, that nothing is
   * listening. The count of recognisers built is the other half: tolerating the error means
   * nothing unless a new one was actually started each time.
   */
  /*
   * ------------------------------------------- 0. it is listening when you arrive
   *
   * THE REPORT, four times over: "it does not leave the mic open to listen to the
   * conversation." The continuous microphone was real from #84 and nothing ever opened it
   * — the screen arrived with it shut, Rodge asked his opening question out loud, and the
   * answer spoken back to him reached nothing at all. A person doing that concludes there
   * is no conversation here, and they are right.
   *
   * So the exchange begins with the screen, the microphone opens the moment his opening
   * line ends, and this is the check that holds it. Nothing is pressed above: the state
   * read here is the state the screen arrived in.
   */
  {
    const { page } = await open();
    /*
     * Waited for, not sampled. The microphone is deliberately shut while Rodge speaks his
     * opening line — an open one would transcribe him and answer his own question — and it
     * opens when that line ends. Reading the instant the screen appears caught the middle
     * of his sentence on CI and called a working screen broken.
     *
     * The wait is bounded and nothing is pressed inside it, so what it proves is unchanged:
     * the microphone opens on its own on this screen. A screen that never opens it fails
     * here on the deadline, which is what the planted break in the selftest does.
     */
    const openedAfterMs = await waitUntil(
      page,
      () => window.__micOpen === true,
      SETTLE_MS + 8_000,
    );
    const arrived = await rodgeState(page);
    check(
      'the conversation is listening when it opens, with nothing pressed on this screen',
      openedAfterMs !== null && arrived.micOpen && arrived.mic === 'Listening',
      `on arrival the button read ${JSON.stringify(arrived.mic)} and the microphone was ` +
        `${arrived.micOpen ? 'open' : 'shut'} — shut means an answer spoken to his opening question is heard by nothing`,
    );
    check(
      'and it says so, rather than leaving an open microphone to be noticed',
      /listening/i.test(arrived.subtitle),
      `the screen said: ${JSON.stringify(arrived.subtitle.slice(0, 80))}`,
    );
    await page.close();
  }

  {
    const { page } = await open();
    await ensureListening(page);
    await page.waitForTimeout(250);
    const pressed = await rodgeState(page);
    for (let i = 0; i < 3; i += 1) {
      await page.evaluate(() => window.__noSpeech());
      // Past the backoff, which is none, then a quarter second, then half of one.
      await page.waitForTimeout(900);
    }
    const after = await rodgeState(page);
    check(
      'bouts of silence: still listening, on a recogniser built afresh each time',
      pressed.micOpen &&
        after.mic === 'Listening' &&
        after.micOpen &&
        after.built === pressed.built + 3,
      `on the press the button read ${JSON.stringify(pressed.mic)} over ${pressed.built} recogniser(s); ` +
        `after three bouts of silence it reads ${JSON.stringify(after.mic)}, the microphone is ` +
        `${after.micOpen ? 'open' : 'shut'}, and ${after.built} have been built where ${pressed.built + 3} was expected`,
    );
    await page.close();
  }

  /* --------------------------- 1b. a turn that fails does not take the conversation down
   *
   * THE REPORT, with a screenshot: a conversation that was going fine came back as
   * "The server did not answer within 8 seconds." and nothing else — no thread, no
   * composer, no microphone, no record of anything said, just that line and a button out
   * of the conversation. Two faults met there.
   *
   * The deadline was the SPOKEN one, which is short because a spoken turn that misses it
   * is answered by the parser instead. This path has no parser behind it, so the same
   * deadline produced no answer at all while the model was still writing. And every
   * failure, however ordinary, was written to `unavailable`, which is the screen's
   * terminal state: a timeout said the same thing as a deployment with no model on it.
   *
   * Only "no model configured" is terminal now. Everything else keeps the conversation,
   * hands back the words that were said, reopens the microphone, and offers the turn
   * again — checked here, because every one of those was lost in the shipped version.
   */
  {
    const { page } = await open();
    await waitUntil(page, () => window.__micOpen === true, SETTLE_MS + 8_000);
    const before = await rodgeState(page);

    /*
     * The next turn, and only the next turn, fails at the network.
     *
     * Switched with a flag and `route.fallback()` rather than installed and then removed:
     * `page.unroute` drops EVERY handler for the pattern, the stub in `openConversation`
     * included, so the recovered turn went looking for a server that does not exist in a
     * preview build and failed again. That read as the product keeping a stale failure on
     * screen, which it does not — `applyTurn` clears it — and it was the audit's own
     * teardown that caused it.
     */
    let failIntake = true;
    await page.route('**/api/agent/intake', async (route) =>
      failIntake ? route.abort() : route.fallback(),
    );
    await page.locator('.rodgeInput').fill('forty megawatts in Dubai');
    await page.locator('.rodgeInput').press('Enter');
    await waitUntil(page, () => document.querySelector('.rodgeRetry') !== null);
    const failed = await rodgeState(page);
    const stillThere = await page.evaluate(() => ({
      thread: document.querySelector('.rodgeThread') !== null,
      composer: document.querySelector('.rodgeInput') !== null,
      gone: document.querySelector('.rodgeGone') !== null,
      reason: document.querySelector('.rodgeRetry')?.textContent ?? '',
      again: document.querySelector('.rodgeRetryAgain') !== null,
    }));
    check(
      'a failed turn keeps the conversation, rather than replacing it with the failure',
      !stillThere.gone && stillThere.thread && stillThere.composer && failed.thread.includes(before.line ?? ''),
      `the screen ${stillThere.gone ? 'was replaced by the failure' : 'stood'}; thread ` +
        `${stillThere.thread ? 'present' : 'GONE'}, composer ${stillThere.composer ? 'present' : 'GONE'}, ` +
        `and his opening line ${failed.thread.includes(before.line ?? '') ? 'is still on it' : 'IS NOT'}`,
    );
    check(
      'and it says why, with the turn offered again and the words handed back',
      /did not answer|could not reach|went wrong/i.test(stillThere.reason) &&
        stillThere.again &&
        failed.composer === 'forty megawatts in Dubai',
      `it said ${JSON.stringify(stillThere.reason.slice(0, 90))}, the composer holds ` +
        `${JSON.stringify(failed.composer)} and there ${stillThere.again ? 'is' : 'is NO'} a way to try again`,
    );
    check(
      'and the microphone is listening again, not left shut on a turn that never came',
      failed.micOpen,
      `after the failure the button reads ${JSON.stringify(failed.mic)} and the microphone is ` +
        `${failed.micOpen ? 'open' : 'shut'} — shut means the answer repeated out loud is heard by nothing`,
    );

    /*
     * The server comes back, and the same turn pressed again goes through.
     *
     * The press is GUARDED, because a click on a button that is not there throws and takes
     * the rest of the run with it. A deliberate break that stopped the failure appearing at
     * all did exactly that: this block died on the missing button, every check after it in
     * this screen never ran, and the break the selftest was measuring went unnoticed for a
     * reason that had nothing to do with the behaviour it names.
     */
    failIntake = false;
    const offered = await page.locator('.rodgeRetryAgain').count();
    if (offered > 0) await page.locator('.rodgeRetryAgain').click();
    const recovered =
      offered > 0 ? await waitUntil(page, () => document.querySelector('.rodgeRetry') === null) : null;
    check(
      'and the conversation carries on once the server answers again',
      recovered !== null,
      recovered === null
        ? 'pressing "Try again" after the server recovered left the failure on screen'
        : `the turn went through ${recovered} ms after the press`,
    );
    await page.close();
  }

  /* ------------------------- 2. a microphone that hears nothing is given up on, and said so
   *
   * The other end of the same tolerance. Silence is shrugged off, but restarting a
   * recogniser that cannot run is a tight loop against a remote service, so restarts with
   * nothing heard between them are counted and capped — and the stop is said, because an
   * unexplained return to "Speak" is exactly the state this screen's fault line exists to
   * replace.
   */
  {
    const { page } = await open();
    await page.evaluate(() => {
      window.__startError = 'no-speech';
      window.__startCount = 0;
    });
    const t0 = Date.now();
    await restartListening(page);
    await waitUntil(page, () => /heard nothing/i.test(document.querySelector('.rodgeTalkHead small')?.textContent ?? ''));
    const gaveUpAt = Date.now() - t0;
    const state = await rodgeState(page);
    /*
     * One check over three readings, because each alone passes for the wrong reason: the
     * sentence alone would pass on a microphone that gave up on the first try, the start
     * count alone on one that never retried, and the elapsed time says nothing at all about
     * what the person was told. Six restarts at 0, 250, 500, 1000, 2000 and 4000 ms is about
     * eight seconds; a loop with no backoff does the same six in no time whatsoever.
     */
    const gaveUp = /heard nothing/i.test(state.subtitle);
    check(
      'a recogniser that hears nothing on every start is retried with backoff, then given up on out loud',
      /*
       * The ceiling is derived, not picked. It was a hard-coded 8, which fitted the flow
       * where this block opened the microphone itself; the screen now opens listening, so
       * the restart that puts the fault in front of a real start costs an extra one and CI
       * saw 9. A number chosen to fit the last run is how a bound stops meaning anything.
       *
       * What this is actually about is backoff versus a spin: the cap plus the opening
       * start plus the restart is the honest expectation, and the margin covers the final
       * retry landing just before the give-up renders. A loop with no backoff does
       * hundreds in the same eight seconds, so the gap between pass and fail is enormous.
       */
      gaveUp &&
        gaveUpAt > 5_000 &&
        state.starts >= 2 &&
        state.starts <= MAX_RESTARTS_WITHOUT_RESULT + 4 &&
        state.mic === 'Speak',
      `after ${gaveUpAt} ms and ${state.starts} start(s) the button reads ${JSON.stringify(state.mic)} ` +
        `and the subtitle reads ${JSON.stringify(state.subtitle.slice(0, 120))}`,
    );
    await page.close();
  }

  /* --------------------------------- 3. a refused microphone says so, and can be tried again
   *
   * `not-allowed` is the one error with an action attached to it, and the action is not in
   * this page: it is in the address bar. Saying nothing leaves the button back on "Speak",
   * which is indistinguishable from the feature not existing and is what it was mistaken
   * for. The second press is the other half — a warning about a state the screen has left
   * is worse than none.
   */
  {
    const { page } = await open();
    await page.evaluate(() => {
      window.__startError = 'not-allowed';
    });
    await restartListening(page);
    await page.waitForTimeout(500);
    const refused = await rodgeState(page);
    // Allowed now, as it would be once the person has done what they were told.
    await page.evaluate(() => {
      window.__startError = null;
    });
    await ensureListening(page);
    await page.waitForTimeout(500);
    const retried = await rodgeState(page);
    check(
      'a blocked microphone says where to allow it and ends the exchange, and the next press clears the reason',
      /address bar/i.test(refused.subtitle) &&
        refused.mic === 'Speak' &&
        !refused.micOpen &&
        retried.mic === 'Listening' &&
        retried.micOpen &&
        !/address bar/i.test(retried.subtitle),
      `refused: button ${JSON.stringify(refused.mic)}, subtitle ${JSON.stringify(refused.subtitle.slice(0, 110))}; ` +
        `after pressing again: button ${JSON.stringify(retried.mic)}, subtitle ${JSON.stringify(retried.subtitle.slice(0, 110))}`,
    );
    await page.close();
  }

  /* ------------------------------------------------------------------------ 4. one exchange
   *
   * The four behaviours that only exist in sequence, driven in sequence: a sentence with a
   * breath in it becomes one answer, the microphone is shut for his turn, it comes back on
   * the deadline when synthesis never reports its end, and the next answer is taken without
   * another press. Pressing the button once is the whole point of the last of those.
   */
  {
    /*
     * Three replies for two answers. The first is spent on Rodge's own opening — he
     * speaks before anybody has said anything now — and a queue written for the screen
     * this replaced handed that greeting the reply meant for the first answer, shifting
     * every scripted line one turn early.
     */
    const { page, answers } = await open([
      { say: 'What are you building?', want: null, done: false },
      { say: 'Where is the site?', want: null, done: false },
      { say: 'How much of the hall is liquid cooled?', want: null, done: false },
    ]);
    await ensureListening(page);
    await page.waitForTimeout(250);

    /*
     * Two final results three hundred milliseconds apart, which is one sentence with a
     * breath in it. The recogniser returns a final result at every pause, and handing the
     * first on the instant it lands is how an interface talks over somebody: the screen this
     * replaces ended the whole session at that pause, so the second half was never heard.
     */
    await page.evaluate(() => window.__say('a new campus in Dubai'));
    await page.waitForTimeout(300);
    await page.evaluate(() => window.__say('with liquid cooling throughout'));
    await waitForValue(() => answers.length > 0, SETTLE_MS + 4_000);
    check(
      'two final results a breath apart are joined into one answer, not sent as two',
      answers.length === 1 &&
        /new campus in Dubai/.test(answers[0] ?? '') &&
        /liquid cooling throughout/.test(answers[0] ?? ''),
      `${answers.length} answer(s) reached the model: ${JSON.stringify(answers)}`,
    );

    /*
     * He is mid-line here, and the microphone has to be shut: an open one transcribes his
     * reply, so he answers his own question and the case fills with his own words. "In
     * conversation" rather than "Speak" is the other half — the exchange is still running
     * and asking for a press that is not needed would imply it had ended.
     */
    /*
     * Waited for, not guessed at. This read a moment chosen by a sleep, and once the
     * check above began waiting on the answer instead of sleeping past it, that moment
     * landed after the line had finished — so it reported "he is saying null" on a screen
     * doing exactly the right thing. A check about what holds WHILE he speaks has to be
     * taken while he is speaking, or it is a check about something else.
     */
    await waitUntil(page, () => typeof window.__utterance?.text === 'string', 8_000);
    const during = await rodgeState(page);
    check(
      'the microphone is shut while Rodge speaks, with the exchange still running',
      during.saying !== null && !during.micOpen && during.mic === 'In conversation',
      `he is saying ${JSON.stringify(during.saying)} with the microphone ${during.micOpen ? 'open' : 'shut'} ` +
        `and the button on ${JSON.stringify(during.mic)}`,
    );

    /*
     * Never released. Chromium does not reliably fire `onend` — a garbage-collected
     * utterance, a paused engine, an autoplay refusal — and while it has not, the only thing
     * that brings the microphone back is the deadline. Without it the button sits on "In
     * conversation" for good, which is the same symptom as a microphone that never opened
     * and is how this was found.
     *
     * Measured as a recogniser being STARTED again, not as the open flag reading true. The
     * first cut read the flag, and the break that leaves the microphone open through his
     * turn satisfied it in no time at all — the flag had never gone down, so a check about
     * a microphone coming back passed on one that had never left. It then stole the time
     * the next check needed and tripped that one too. A flag somebody else never cleared
     * is not evidence of anything.
     */
    await page.evaluate(() => {
      window.__startsWhenSending = window.__startCount;
    });
    const reopenedAt = await waitUntil(
      page,
      () => window.__startCount > window.__startsWhenSending && window.__micOpen === true,
      10_000,
    );
    const released = (await rodgeState(page)).finishes - during.finishes;
    check(
      'synthesis that never reports its end still gives the microphone back, on the deadline alone',
      reopenedAt !== null && released === 0,
      reopenedAt === null
        ? 'the microphone never came back in 10 s, so the exchange ended at his first reply'
        : `it came back after ${reopenedAt} ms, with ${released} utterance(s) released by hand rather than left to the deadline`,
    );

    /*
     * The second answer, on the one press from the top of this block. Asking for a press per
     * answer is a walkie-talkie, which is what the first version of this screen was and what
     * the hook's `flowing` exists to end.
     */
    await page.evaluate(() => window.__say('mostly liquid cooled, with air at the edges'));
    await waitForValue(() => answers.length > 1, SETTLE_MS + 4_000);
    check(
      'a second spoken answer is taken with no second press of the button',
      answers.length === 2 && /mostly liquid cooled/.test(answers[1] ?? ''),
      `${answers.length} answer(s) reached the model after a single press: ${JSON.stringify(answers)}`,
    );
    await page.close();
  }

  /* --------------------------------------- 5. a heard figure goes, and comes back spoken
   *
   * This check used to assert the opposite, and the product changed under it.
   *
   * A spoken answer carrying a figure was held in the composer for the person to read and
   * press Send on, because the recogniser confuses forty and fourteen and a figure nobody
   * read is the thing this product exists to prevent. That stopped the conversation on
   * almost every turn — it is a tool about megawatts — and stopping to reach for a key is
   * not something you can do in the middle of a spoken sentence.
   *
   * The guard moved rather than went. Rodge says figures now, and every figure he says is
   * checked against the case before it leaves the server, so he takes the number and reads
   * it back inside his next question. What this checks is therefore the whole loop: the
   * answer goes without a keypress, nothing is left stranded in the composer, and the
   * figure comes back in what he says. Reading it back is the only check there is, so a
   * reply that records a figure in silence is the failure worth catching.
   */
  {
    const { page, answers } = await open([
      { say: 'What are you building?', want: null, done: false },
      { say: 'Fourteen megawatts. Is it liquid cooled?', want: null, done: false },
    ]);
    await ensureListening(page);
    await page.waitForTimeout(250);
    await page.evaluate(() => window.__say('about fourteen megawatts of it'));
    // A positive assertion with a wait, where this was a negative one with a sleep. It
    // fails safe: if the answer never goes, the wait expires and the check reports it,
    // rather than a short sleep making an unsent answer look like a deliberate hold.
    await waitForValue(() => answers.length > 0, SETTLE_MS + 6_000);
    const after = await rodgeState(page);
    check(
      'a spoken figure is sent without a keypress, and read back in his reply',
      answers.length === 1 &&
        /fourteen megawatts/.test(answers[0] ?? '') &&
        (after.composer ?? '') === '' &&
        /fourteen megawatts/i.test(after.thread),
      `${answers.length} answer(s) reached the model ${JSON.stringify(answers)}; ` +
        `the composer holds ${JSON.stringify(after.composer)}; ` +
        `the thread ends ${JSON.stringify(after.thread.slice(-120))}`,
    );
    await page.close();
  }

  /* --------------------------------- 6. a reply with no sentence in it is not a blank screen
   *
   * `say` missing, not empty. A reply with no sentence in it reached `.trim()` inside an
   * effect and took the whole screen down with it, which is the one failure here a person
   * cannot work around — there is nothing left on screen to work around it with. Nothing to
   * say is not an error, and the thread above it is the record of what they had told him.
   */
  {
    /*
     * The greeting first, and the reply with no sentence in it second, so the sentence-less
     * one lands on an answer rather than on Rodge's opening.
     *
     * This is why the selftest could not catch the break. With one reply queued, the
     * opening turn consumed it: the screen met the sentence-less reply before anybody had
     * spoken, and the break that strips the screen fired while the harness was still
     * waiting for the screen to appear. The check then asserted a standing screen on a
     * build that takes it down and found one, because the taking-down had already
     * happened and been reverted by the next render. A break that fires at the wrong
     * moment is not a break.
     */
    const { page } = await open([
      { say: 'What are you building?', want: null, done: false },
      { want: null, done: false },
    ]);
    await ensureListening(page);
    await page.waitForTimeout(250);
    await page.evaluate(() => window.__say('a campus in Dubai, nothing fixed yet'));
    /*
     * The failure this guards is the screen going down, so that is what is waited for.
     * Sleeping a fixed stretch and then finding the screen still standing proves nothing
     * when the stretch was shorter than the render: this is the check the selftest missed
     * in CI, and it missed it by reading too early.
     */
    const fell = await waitUntil(page, () => document.querySelector('.rodgeTalk') === null, SETTLE_MS + 4_000);
    const after = await rodgeState(page);
    check(
      'a reply with no sentence in it leaves the screen, the composer and the thread standing',
      fell === null && after.onScreen && after.composer !== null && /campus in Dubai/.test(after.thread),
      after.onScreen
        ? `the composer is ${after.composer === null ? 'gone' : 'there'} and the thread ends ${JSON.stringify(after.thread.slice(-90))}`
        : 'the conversation screen is gone: a reply with no sentence in it took it down',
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
    await driveRodge(context);
  } finally {
    await browser.close();
  }

  console.log(`\nchecked ${checked.length} behaviours`);
  // 32 to 44 with the session checks, 44 to 50 with the resilience checks, 58 with the
  // long-reply checks, 60 with going back, 69 to 78 with the conversation screen. A short
  // run is not a clean run: the harness dying part way through used to look exactly like a
  // pass, because every check it had reached had reported ok.
  if (checked.length < 78) {
    console.log(`only ${checked.length} checks ran — a short run is not a clean run, and this audit is meant to make 78`);
    process.exit(1);
  }
  if (findings.length) {
    console.log(`\n${findings.length} finding(s):`);
    for (const f of findings) console.log(`  - ${f}`);
    process.exit(1);
  }
  console.log(
    'Rodge listens in red and speaks in green, its petals modulating a fifth either way and out of phase, ' +
      'it writes down what it says, and it will not apply a heard number unasked. On the screen the ' +
      'landing page opens, one press holds the microphone through silence and through his replies, ' +
      'and a figure waits to be read.',
  );
}

/**
 * Prove the checks discriminate.
 *
 * Each break names the one check it must trip. A count would not do: a break that takes
 * the panel down trips everything and says nothing about whether the colour checks work,
 * which is a mistake this repository has already made once in an audit selftest.
 *
 * A break is `[name, the check it must trip, what to break, which screen, an argument]`.
 * The screen defaults to the panel; `'rodge'` runs the conversation driver instead, and
 * only that one, because a break aimed at the conversation says nothing about the panel
 * and running both would double the time for no evidence. The argument is handed to the
 * break inside the page, which is how a break can be told a constant this file read off
 * the source rather than carrying a copy of it.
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
      'the exchange never begins, so the screen opens with the microphone shut',
      'the conversation is listening when it opens, with nothing pressed on this screen',
      () => {
        /*
         * THE SHIPPED DEFECT, planted. The screen used to arrive with `flowing` false, so
         * nothing reopened the microphone after Rodge's opening question and an answer
         * spoken to it was heard by nothing. Reported four times.
         *
         * Broken at the microphone rather than with a flag in the product: a seam that
         * only a test sets would be a second code path shipping to users, and this
         * repository does not carry those. Refusing the first `start()` of the session
         * reproduces it exactly — the exchange is running, and the microphone is not.
         */
        const install = setInterval(() => {
          const R = window.SpeechRecognition;
          if (!R || window.__startWrapped) return;
          const real = R.prototype.start;
          let first = true;
          R.prototype.start = function () {
            if (first) {
              first = false;
              return;
            }
            return real.call(this);
          };
          window.__startWrapped = true;
          clearInterval(install);
        }, 40);
      },
      // The check this is aimed at is on the conversation screen, not the panel. Without
      // this the break ran against a screen that never shows it, and "fired: nothing"
      // read as a break that did not take rather than one pointed at the wrong page.
      'rodge',
    ],
    [
      'the wake filter comes back, so speech is dropped unless it names him',
      'speech inside the exchange is taken without his name, instead of being discarded',
      () => {
        /*
         * The inverse of the break this replaces. That one removed an `armed` filter to
         * prove it existed; this one puts a filter back to prove it is gone. Inside an
         * exchange everything heard is an answer, and anything that reintroduces "say his
         * name first" is the defect that made the panel unusable to talk to.
         */
        const install = setInterval(() => {
          if (!window.__say || window.__sayWrapped) return;
          /*
           * Armed once the conversation is under way, not at page load.
           *
           * A wake filter in place from the first utterance drops the answers the earlier
           * checks need to set a case up, and the run died on a confirmation prompt that
           * never appeared — eleven checks fired and the one this break is aimed at was
           * never reached. A break that kills the run before its own check is useless:
           * "fired: nothing where it mattered" is indistinguishable from a break that did
           * not take. So it arms at the point the filter would actually be exercised.
           */
          if (document.querySelectorAll('.voiceTurn').length < 10) return;
          const real = window.__say;
          window.__say = (text) => {
            if (/rodge/i.test(text)) real(text);
          };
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

    /* ------------------------------------------------------- the conversation screen.
     * Nine breaks for the nine behaviours on the screen the landing page opens. None of
     * them needs a timer to install: the stub's init script runs before these do, so the
     * recogniser, `__say` and the synthesis are already there to wrap. Each is aimed at one
     * check, which on these failure paths means something concrete — a break that ended the
     * exchange early would trip every check after it and prove nothing about any of them,
     * so they bite on one page's scenario and leave the others untouched.
     */
    [
      'a bout of silence is treated as fatal, as the shipped screen treated every error',
      'bouts of silence: still listening, on a recogniser built afresh each time',
      () => {
        /*
         * The regression, at the seam a page script can reach: the commonest error in the
         * API arrives as one that means the microphone cannot run. `no-speech` comes after
         * a few seconds of quiet, and the screen that shipped ended the exchange on it, so
         * pausing to think before answering put the button back to "Speak" and the
         * conversation did not happen at all.
         */
        window.__noSpeech = () => {
          const r = window.__recognition;
          r.onerror?.({ error: 'network' });
          r.onend?.();
        };
      },
      'rodge',
    ],
    [
      'the microphone gives up on a run of silence without saying anything about it',
      'a recogniser that hears nothing on every start is retried with backoff, then given up on out loud',
      () => {
        /*
         * The stop without the reason, which is the state this screen's fault line exists
         * to replace: a button back on "Speak" and nothing to say why is indistinguishable
         * from the feature not being there.
         *
         * Only the giving-up sentence is taken. The blocked-microphone instruction shares
         * the element, and a break that emptied it outright would trip that check too and
         * stop telling us anything about either.
         */
        const hide = () => {
          document.querySelectorAll('.rodgeTalkHead small').forEach((el) => {
            if (/heard nothing/i.test(el.textContent ?? '')) el.textContent = '';
          });
        };
        const arm = setInterval(() => {
          if (!document.documentElement) return;
          clearInterval(arm);
          // An observer rather than a timer, so React re-inserting the sentence cannot win
          // a race against the read — the same trap the privacy break fell into.
          new MutationObserver(hide).observe(document.documentElement, {
            childList: true,
            subtree: true,
            characterData: true,
          });
          hide();
        }, 20);
      },
      'rodge',
    ],
    [
      'a blocked microphone is reported as ordinary silence, so nothing is said about it',
      'a blocked microphone says where to allow it and ends the exchange, and the next press clears the reason',
      () => {
        /*
         * The refusal arrives looking like a pause. This is what shipped and what `talk.ts`
         * records: a refused microphone put the button silently back to "Speak", which is
         * indistinguishable from the feature not existing and is what it was mistaken for.
         * The one error with an action attached to it becomes the one error nothing is said
         * about.
         */
        const was = window.SpeechRecognition;
        window.SpeechRecognition = class extends was {
          start() {
            if (window.__startError === 'not-allowed') {
              this.onerror?.({ error: 'no-speech' });
              this.onend?.();
              return;
            }
            super.start();
          }
        };
      },
      'rodge',
    ],
    [
      'the settle window is gone, so a breath mid-sentence sends half an answer',
      'two final results a breath apart are joined into one answer, not sent as two',
      (settleMs) => {
        /*
         * Every timer of exactly the settle length fires at once, which is the defect the
         * window answers: the recogniser returns a final result at every pause, and handing
         * the first on the instant it lands sends "a new campus in Dubai" while "with liquid
         * cooling throughout" is still being said — and that half arrives to a turn already
         * in flight.
         *
         * The length is handed in rather than written here. It is the only timer of its
         * length in the source, and a copy that drifted from `speech.ts` would not fail,
         * it would quietly cancel nothing and report a break that was never installed.
         */
        const real = window.setTimeout;
        window.setTimeout = (fn, delay, ...rest) =>
          delay === settleMs ? real(fn, 0, ...rest) : real(fn, delay, ...rest);
      },
      'rodge',
      SETTLE_MS,
    ],
    [
      'the microphone stays suspended for as long as synthesis has not reported its end',
      'synthesis that never reports its end still gives the microphone back, on the deadline alone',
      () => {
        /*
         * The symptom the deadline exists for, put where a page script can reach it: the
         * recogniser refuses to open while an utterance is still outstanding. In Chromium
         * that state is reached by the engine never firing `onend` at all — a
         * garbage-collected utterance, a paused engine, autoplay policy refusing the audio
         * — and while it lasts the button sits on "In conversation" for good, which is the
         * same symptom as a microphone that never opened.
         *
         * It bites on nothing else because the greeting's utterance is released as soon as
         * the screen opens, so every press in this audit happens with none outstanding.
         */
        const was = window.SpeechRecognition;
        window.SpeechRecognition = class extends was {
          start() {
            if (window.__utterance) return;
            super.start();
          }
        };
      },
      'rodge',
    ],
    [
      'what is heard after his first reply reaches the recogniser the screen has already abandoned',
      'a second spoken answer is taken with no second press of the button',
      () => {
        /*
         * The exchange ends at his first reply, which is what the screen this replaces did:
         * one recogniser per utterance and a press for every answer. Here the recogniser is
         * restarted as it should be and what is heard is delivered to the first one ever
         * built, whose run is over and whose callbacks therefore ignore it. The microphone
         * is open, the person speaks, and nothing happens — which is the report that
         * started all of this.
         */
        const real = window.__say;
        window.__say = (text) => {
          const first = window.__firstRecognition;
          if (first && first !== window.__recognition) {
            first.onresult?.({
              resultIndex: 0,
              results: { length: 1, 0: { length: 1, isFinal: true, 0: { transcript: text, confidence: 1 } } },
            });
            return;
          }
          real(text);
        };
      },
      'rodge',
    ],
    [
      'a spoken figure never reaches the model, as it did when it waited in the composer',
      'a spoken figure is sent without a keypress, and read back in his reply',
      () => {
        /*
         * The failure this break stands for changed when the product did.
         *
         * It used to undo the composer hold — whatever rested in the field was sent
         * straight on, so a misheard number entered the case unread. There is no hold any
         * more: the figure goes, and Rodge reading it back is the check. So the failure
         * worth catching is the other half, the one that would quietly restore the old
         * behaviour — an answer carrying a number that never leaves the browser.
         *
         * Dropped at the request rather than in the product, because no page script can
         * reach into the screen's own decision about what to send. A request that never
         * resolves is what a held answer looks like from outside.
         */
        const real = window.fetch;
        window.fetch = async (...args) => {
          const url = typeof args[0] === 'string' ? args[0] : (args[0]?.url ?? '');
          if (/\/api\/agent\/intake/.test(url)) {
            let said = '';
            try {
              said = String(JSON.parse(args[1]?.body ?? '{}').said ?? '');
            } catch {
              said = '';
            }
            // Only an answer with a figure in it, so the opening turn still arrives and
            // the screen reaches the state this is about.
            if (/\d|fourteen|forty|fifteen|fifty/i.test(said)) return new Promise(() => {});
          }
          return real(...args);
        };
      },
      'rodge',
    ],
    [
      'the microphone is left open while Rodge speaks, so he transcribes himself',
      'the microphone is shut while Rodge speaks, with the exchange still running',
      () => {
        /*
         * Aborting the recogniser no longer closes the microphone, which is the state the
         * screen believes it has reached when it shuts it for his turn. An open microphone
         * during his reply hears the reply: he answers his own question and the case fills
         * with his own words, none of which anybody said.
         */
        const was = window.SpeechRecognition;
        window.SpeechRecognition = class extends was {
          abort() {
            this.onend?.();
          }
        };
      },
      'rodge',
    ],
    [
      'a reply with no sentence in it takes the screen down',
      'a reply with no sentence in it leaves the screen, the composer and the thread standing',
      () => {
        /*
         * The crash happened inside an effect — `.trim()` on something that was not a
         * string — and no page script can reach into one. What it can do is take the screen
         * away on exactly the reply that used to do it, which is what the check has to
         * notice: there is nothing left on screen to work around it with, so this is the one
         * failure here a person cannot route around.
         */
        const real = window.fetch;
        window.fetch = async (...args) => {
          const response = await real(...args);
          const url = typeof args[0] === 'string' ? args[0] : (args[0]?.url ?? '');
          if (!/\/api\/agent\/intake/.test(url)) return response;
          let sayless = false;
          try {
            sayless = typeof JSON.parse(await response.clone().text())?.result?.say !== 'string';
          } catch {
            // An unreadable body is not the case this break is about.
            sayless = false;
          }
          if (sayless) {
            const strip = () => document.querySelectorAll('.rodgeTalk').forEach((el) => el.remove());
            new MutationObserver(strip).observe(document.documentElement, { childList: true, subtree: true });
            strip();
          }
          return response;
        };
      },
      'rodge',
    ],
  ];

  // SELFTEST_ONLY=<substring of a break's name> re-runs one break while it is being worked on.
  const only = process.env.SELFTEST_ONLY;
  const chosen = only ? breaks.filter(([name]) => name.includes(only)) : breaks;
  if (only) console.log(`SELFTEST_ONLY: ${chosen.length} of ${breaks.length} breaks`);
  let caught = 0;
  for (const [name, expect, breakIt, screen = 'panel', arg] of chosen) {
    const browser = await launchChromium();
    const context = await browser.newContext();
    await context.addInitScript(stubSpeech);
    await context.addInitScript(breakIt, arg);

    findings.length = 0;
    checked.length = 0;
    const say = console.log;
    console.log = () => {};
    try {
      if (screen === 'rodge') await driveRodge(context);
      else await drive(await context.newPage());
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
