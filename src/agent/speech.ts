/*
 * The microphone and the speaker, and the one rule that makes them usable together.
 *
 * Everything here is a thin wrapper over two browser APIs. It is thin on purpose: this repo
 * has no jsdom, so nothing in this file can be covered by the suite, and the right size for
 * an untestable module is small enough to read in one sitting. The decisions worth having
 * are in `speechText`, which is pure and is tested.
 *
 * **Ducking is the rule.** Continuous recognition hears everything, including the synthesiser
 * sitting next to it. Left alone the agent transcribes its own answer, treats it as the next
 * thing the reader said, and talks to itself until somebody closes the tab. So the microphone
 * is stopped before a sentence is spoken and started again after — not muted, stopped, because
 * a muted stream still ends the recognition session on its own timer.
 *
 * **Barge-in, and why ducking is still the fallback.** Leaving the microphone open while the
 * synthesiser talks is the only way to interrupt it by voice, and doing so means the recogniser
 * hands back the agent's own sentence as the reader's next utterance. Two things stop that. The
 * capture asks for acoustic echo cancellation, which helps where the platform routes synthesis
 * through the browser's render path or the reader is on headphones — and often does nothing,
 * because `speechSynthesis` is usually rendered by the operating system, outside the signal the
 * canceller has a reference for. So the mechanism that has to hold is `echo.ts`, at the text
 * layer, where we know exactly what the agent is saying. Where neither the track overload nor
 * the microphone is available, the channel falls back to stopping the microphone as before: a
 * surface that cannot be interrupted by voice, rather than one that interrupts itself.
 *
 * **Where the audio goes.** Chrome and Edge both send microphone audio to a vendor service to
 * transcribe it; neither has an on-device mode. That is a disclosure the surface has to make
 * rather than a detail to bury here, and it is why nothing in this app requires voice — the
 * text composer stays equal and the microphone is off until it is asked for.
 */

import { createEchoGuard } from './echo.js';
import { pickVoice, type VoiceTier } from './voicePick.js';
import { sentences } from './phrasing.js';
import type { LocalStatus } from './onDevice.js';
import { createCollector } from './utterance.js';

/** The constructor is not in TypeScript's DOM lib, though the result types are. */
interface Recognition extends EventTarget {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  maxAlternatives: number;
  /** Chrome 135 added the track overload; without it recognition opens its own capture. */
  start(audioTrack?: MediaStreamTrack): void;
  stop(): void;
  abort(): void;
  onresult: ((event: { resultIndex: number; results: SpeechRecognitionResultList }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  onstart: (() => void) | null;
  onaudiostart: (() => void) | null;
  onsoundstart: (() => void) | null;
  onspeechstart: (() => void) | null;
  onspeechend: (() => void) | null;
  /** Chrome's on-device switch. Absent on builds without it; see `canProcessLocally`. */
  processLocally?: boolean;
}

interface RecognitionCtor {
  new (): Recognition;
  /** Chrome's on-device model query. `langs` is required; the call throws without it. */
  available?: (opts: { langs: string[]; processLocally: boolean }) => Promise<LocalStatus>;
  /** Fetches the model. Resolves false where it cannot be had. */
  install?: (opts: { langs: string[]; processLocally: boolean }) => Promise<boolean>;
}

function recognitionCtor(): RecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export interface VoiceSupport {
  /** Dictation is available. False on Firefox and in any non-browser context. */
  listen: boolean;
  /** Synthesis is available. Far more widely than dictation. */
  speak: boolean;
}

export function voiceSupport(): VoiceSupport {
  return {
    listen: recognitionCtor() !== null,
    speak: typeof window !== 'undefined' && typeof window.speechSynthesis !== 'undefined',
  };
}

/**
 * Whether this build has the on-device switch at all.
 *
 * Read off the prototype rather than an instance, because assigning `processLocally` to a
 * build that does not have it quietly creates an ordinary property — which would then read
 * back as true and be taken for a working local engine. That is precisely the false claim
 * `onDevice.ts` exists to make impossible, so it must not be let in here either.
 */
export function canProcessLocally(): boolean {
  const Ctor = recognitionCtor();
  return Ctor !== null && 'processLocally' in Ctor.prototype;
}

/** What Chrome says about a local model for this language. */
export async function localStatus(lang: string): Promise<LocalStatus> {
  const Ctor = recognitionCtor();
  if (!Ctor?.available || !canProcessLocally()) return 'unavailable';
  try {
    return await Ctor.available({ langs: [lang], processLocally: true });
  } catch {
    return 'unavailable';
  }
}

/** Fetch the local model. The reader has to have asked: this downloads. */
export async function installLocal(lang: string): Promise<boolean> {
  const Ctor = recognitionCtor();
  if (!Ctor?.install || !canProcessLocally()) return false;
  try {
    return await Ctor.install({ langs: [lang], processLocally: true });
  } catch {
    return false;
  }
}

/*
 * The four states, and why there are four rather than three.
 *
 * `armed` and `listening` are kept apart because this stylesheet already decided they must
 * be — the tokens are still here, with their measurements, from the assistant that was
 * removed from this app: "the difference between 'open' and 'recording what you say' is the
 * entire privacy position of that design". That is right, and it is a distinction the API
 * can actually make: recognition runs continuously, but it reports when it has started
 * hearing words, and only then is anything being taken down as text.
 *
 * What it does NOT mean is that `armed` keeps the audio on the machine. Chrome and Edge
 * stream the microphone to a vendor service the whole time recognition is running. The
 * distinction is about transcription, the disclosure at the top of this file is about
 * transmission, and conflating them would be the kind of reassuring half-truth that makes a
 * privacy indicator worse than none.
 */
export type VoiceState = 'idle' | 'armed' | 'listening' | 'speaking';

/** One language for recognition, synthesis and the model query, so the three cannot drift. */
export const VOICE_LANG = 'en-GB';

export interface VoiceHandlers {
  /** A finished utterance. The only thing that should ever be acted on. */
  onHeard: (utterance: string) => void;
  /** The running guess, for showing the reader what is being heard before it commits. */
  onHearing?: (partial: string) => void;
  onState?: (state: VoiceState) => void;
  /** Said to the reader, so a dead microphone is never silent failure. */
  onTrouble?: (message: string) => void;
  /** A line that could not be played to the end: the voice was refused, or never finished. */
  onUnheard?: (text: string, why: string) => void;
  /**
   * Which voice was found, and whether it is any good.
   *
   * Reported rather than inferred: the failure this exists for is the machine that has only
   * the old formant voices, where everything works and simply sounds wrong. Null means the
   * voice is fine and there is nothing to say.
   */
  onVoiceNotice?: (notice: string | null, tier: VoiceTier) => void;
}

/**
 * Whether the microphone stays open while the agent speaks.
 *
 * `full` is barge-in: say something and the sentence stops. `half` is the fallback, where the
 * microphone is stopped for the duration and only the on-screen control can interrupt.
 */
export type Duplex = 'full' | 'half';

/**
 * What the engine has actually reported, for the person holding the phone to read out.
 *
 * Every number is a count of events the engine fired, not a belief of the channel's. The
 * line exists because three screenshots in a row showed a red face over an engine nobody
 * could see into; this is the instrument.
 */
export interface VoiceDiagnostics {
  /** Times the engine was asked to start. */
  asked: number;
  /** Times it confirmed (`onstart`). */
  started: number;
  /** Times it reported audio flowing (`onaudiostart`), any sound, and speech. */
  audio: number;
  sound: number;
  speech: number;
  /** Result events, and how many carried a final segment. */
  results: number;
  finals: number;
  /** Sessions that started, held the microphone and heard nothing within the allowance. */
  deaf: number;
  lastError: string | null;
  /** Whether this page holds a capture of its own beside the engine. */
  captureHeld: boolean;
  duplex: Duplex;
  running: boolean;
  /** Seconds since the last ask, or null before the first. */
  sinceAskS: number | null;
  /** The browser synthesiser's own flags this instant, where it exists. */
  synth: { speaking: boolean; pending: boolean; paused: boolean } | null;
  /** The natural voice's audio element this instant: position and length in seconds. */
  player: { paused: boolean; at: number; length: number } | null;
  /**
   * The last events, oldest first, each as "<seconds since the channel was made>s <event>".
   * Counts say how many; the trail says in what order. The instrument for a sequence nobody
   * can see from a screenshot of counts alone.
   */
  trail: string[];
}

export interface VoiceChannel {
  readonly support: VoiceSupport;
  /** Which mode the channel settled into, known only once listening has started. */
  duplex: () => Duplex;
  diagnostics: () => VoiceDiagnostics;
  /** Keep the microphone closed between the sentences of one reply; false re-arms it. */
  hold: (on: boolean) => void;
  /**
   * Whether recognition is running on this machine. Observed from a start the engine
   * accepted, never from the preference — see `onDevice.ts` for why that distinction is the
   * whole point.
   */
  onDevice: () => boolean;
  /**
   * Ask for local recognition from now on. Restarts the session, and a session that cannot
   * honour it stops with an error rather than quietly going back to the vendor.
   */
  preferLocal: (want: boolean) => void;
  listening: () => boolean;
  listen: () => void;
  hush: () => void;
  /** Queue a sentence. Cancels nothing; call `silence` first to interrupt. */
  /** Speak with the browser's own synthesiser. Resolves when the line has finished or been cut. */
  say: (text: string) => Promise<void>;
  /** Play synthesised audio for `text`. Same bookkeeping as `say`; the audio is the only difference. */
  play: (text: string, audio: Blob) => Promise<void>;
  /**
   * Prime the audio element inside a user gesture. iOS refuses to start audio that was not
   * begun by a tap, but allows an element that was once started by one to be reused, so the
   * tap that turns the voice on primes the element every later line plays through.
   */
  unlock: () => void;
  silence: () => void;
  dispose: () => void;
}

/** What a recognition error means to somebody who is not holding the spec. */
const TROUBLE: Record<string, string> = {
  'not-allowed': 'The microphone is blocked for this site. Allow it in the address bar and try again.',
  'service-not-allowed': 'The browser would not start its speech service.',
  'audio-capture': 'No microphone was found.',
  network: 'Speech recognition needs the network and could not reach it.',
};

/** Errors that are how the API says "nothing happened", not that something went wrong. */
const BENIGN: ReadonlySet<string> = new Set(['no-speech', 'aborted']);

/** A WAV of `ms` of silence at 8 kHz, as a data URL: finite, so the element that plays it ends. */
export function silentWav(ms: number): string {
  const rate = 8000;
  const samples = Math.max(1, Math.round((rate * ms) / 1000));
  const bytes = new Uint8Array(44 + samples * 2);
  const view = new DataView(bytes.buffer);
  const ascii = (at: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) bytes[at + i] = text.charCodeAt(i);
  };
  ascii(0, 'RIFF');
  view.setUint32(4, 36 + samples * 2, true);
  ascii(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  ascii(36, 'data');
  view.setUint32(40, samples * 2, true);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return `data:audio/wav;base64,${btoa(binary)}`;
}

/** How long a line may take to play before it is given up on: a slow reading pace plus a margin. */
export const LINE_CHARS_PER_SECOND = 12;
export const LINE_GRACE_MS = 4_000;
export const LINE_CEILING_MS = 24_000;
export function lineAllowanceMs(text: string): number {
  return Math.min(LINE_CEILING_MS, LINE_GRACE_MS + Math.ceil((text.length / LINE_CHARS_PER_SECOND) * 1000));
}

export function createVoice(handlers: VoiceHandlers, lang = VOICE_LANG, startLocal = false): VoiceChannel {
  const support = voiceSupport();
  const Ctor = recognitionCtor();

  /* What the reader has asked for, as against what the API is doing this instant. */
  let wanted = false;
  let speaking = false;
  /** The last voice notice given, so a per-sentence check is not a per-sentence message. */
  let lastNotice: string | null | undefined;
  let hearing = false;
  let disposed = false;
  let recognition: Recognition | null = null;
  let capture: MediaStream | null = null;
  /** One plain retry after the engine refuses to open a microphone beside ours. */
  let retriedPlain = false;
  let track: MediaStreamTrack | null = null;
  let duplex: Duplex = 'half';
  let wantLocal = startLocal && canProcessLocally();
  let onDevice = false;
  const guard = createEchoGuard();
  /** Whoever is waiting for the line in progress to end; resolved by `done` and by a cut. */
  let waiting: Array<() => void> = [];
  const resolveWaiting = () => {
    const w = waiting;
    waiting = [];
    for (const r of w) r();
  };
  const awaitEnd = () => new Promise<void>((r) => waiting.push(r));
  /*
   * Every line is watched to its end. On an iPhone a browser-synthesiser utterance queued
   * outside a tap, or in silent mode, can neither start nor end: `speaking` stayed true, the
   * face said "Speaking" over silence for as long as he cared to look, and nothing followed.
   * The allowance is the sentence at a slow reading pace plus a margin; past it the line is
   * cut, counted, reported, and the conversation moves on.
   */
  let lineWatchdog: ReturnType<typeof setTimeout> | null = null;
  const clearLineWatchdog = () => {
    if (lineWatchdog !== null) clearTimeout(lineWatchdog);
    lineWatchdog = null;
  };
  const watchLine = (text: string, by: 'synth' | 'player', cut: () => void) => {
    clearLineWatchdog();
    lineWatchdog = setTimeout(() => {
      lineWatchdog = null;
      if (disposed || !speaking) return;
      mark(`${by}-stuck`);
      cut();
      handlers.onUnheard?.(text, by === 'synth' ? 'the browser voice never finished' : 'the audio never finished');
      endLine();
    }, lineAllowanceMs(text));
  };
  /** The one audio element every neural line plays through; created by `unlock`. */
  let player: HTMLAudioElement | null = null;
  let playingUrl: string | null = null;
  /*
   * A tenth of a second of silence, as a WAV. The primer used to be a zero-length clip, and
   * a zero-length clip never ends: the element sat "playing 0.0/0.0s" for the whole first
   * arm, the audio session stayed with it, and two seconds after the recogniser opened the
   * microphone it lost it (`audio-capture`) — the red face that heard nothing, until a second
   * tap, which found the element no longer paused and so did not prime it again.
   */
  const SILENCE = silentWav(100);
  let primed = false;
  const dropUrl = () => {
    if (playingUrl) URL.revokeObjectURL(playingUrl);
    playingUrl = null;
  };

  /**
   * A capture the canceller has had a chance to work on.
   *
   * Asked for even though it frequently cannot cancel synthesised speech, because where it can
   * it is free, and because owning the stream is what lets the track be handed to recognition
   * instead of letting it open a second, unprocessed one.
   */
  /*
   * Only where the track overload can exist. The overload cannot be read off the function,
   * so the modern Chrome surface (`processLocally`, added alongside it) stands in for it.
   * Safari has neither, and on an iPhone a capture opened beside the running engine left the
   * engine with no audio: red face, orange dot, and nothing heard. A capture that no engine
   * can take is only a second claim on the one microphone.
   */
  const overloadPossible = canProcessLocally();

  const acquire = async (): Promise<void> => {
    if (track || !overloadPossible || !navigator.mediaDevices?.getUserMedia) return;
    try {
      capture = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      track = capture.getAudioTracks()[0] ?? null;
    } catch {
      /* Denied or no device. Recognition will ask for itself and report its own refusal. */
      capture = null;
      track = null;
    }
  };

  const release = () => {
    capture?.getTracks().forEach((t) => t.stop());
    capture = null;
    track = null;
  };

  const announce = (state: VoiceState) => handlers.onState?.(state);

  /*
   * Segments are gathered into a sentence and handed over after a quiet gap, not at the
   * first final result: Safari finalises on a breath, and acting on "Build a 50 me" stopped
   * the microphone for the answer while the rest of the sentence was still being said.
   */
  const collector = createCollector({
    onUtterance: (utterance) => {
      if (speaking) stopSpeaking();
      handlers.onHeard(utterance);
    },
    onGuess: (guess) => handlers.onHearing?.(guess),
  });

  /*
   * Whether the engine has confirmed a session is running: set by `onstart`, cleared by
   * `onend` and by an error. "Armed" is announced from this and from nothing else. It used
   * to be announced on asking the engine to start, and on an iPhone the ask was silently
   * refused: the face drew red over a microphone that was shut.
   */
  let running = false;
  /** A reply is between sentences: do not re-arm until it is over. */
  let held = false;
  /** A start has been asked for and the engine has not yet confirmed it. */
  let pendingStart = false;
  let watchdog: ReturnType<typeof setTimeout> | null = null;
  const madeAt = Date.now();
  const TRAIL_MAX = 14;
  const trail: string[] = [];
  const mark = (event: string) => {
    trail.push(`${Math.round((Date.now() - madeAt) / 1000)}s ${event}`);
    if (trail.length > TRAIL_MAX) trail.shift();
  };
  const diag = { asked: 0, started: 0, audio: 0, sound: 0, speech: 0, results: 0, finals: 0, deaf: 0, lastError: null as string | null, lastAskAt: null as number | null };

  const settle = () => {
    if (disposed) return;
    if (speaking || (held && wanted)) return announce('speaking');
    if (!wanted || !running) return announce('idle');
    announce(hearing ? 'listening' : 'armed');
  };

  const clearWatchdog = () => {
    if (watchdog !== null) clearTimeout(watchdog);
    watchdog = null;
  };

  let deafWatch: ReturnType<typeof setTimeout> | null = null;
  /** Fresh sessions started in a row without a sound being heard. */
  let deafRuns = 0;
  const clearDeaf = () => {
    if (deafWatch !== null) clearTimeout(deafWatch);
    deafWatch = null;
  };

  /*
   * Let the current engine instance go. It is never started again.
   *
   * iOS 27 broke the restart: once the page has played audio through an element - every
   * natural-voice line does - a recogniser that is started again opens the microphone and
   * delivers nothing: no sound, no result, no error, and no end (WebKit bugs 321436 and
   * 326069). The recording that found it here was one question spoken, then a red face over
   * an open microphone for thirty-four seconds. A new instance after the line is the
   * workaround that held for the reporters of 321436, so every start is a new instance, and
   * the old one is detached before it is dropped: its handlers are cleared and it is checked
   * against the current instance besides, because an end arriving late from a dropped
   * session would otherwise mark the new one stopped and start the dead one again.
   */
  const discard = () => {
    const old = recognition;
    clearDeaf();
    if (!old) return;
    recognition = null;
    old.onstart = null;
    old.onaudiostart = null;
    old.onsoundstart = null;
    old.onresult = null;
    old.onspeechstart = null;
    old.onspeechend = null;
    old.onerror = null;
    old.onend = null;
    try {
      old.abort();
    } catch {
      /* Already gone. */
    }
    if (running) {
      /* Its end will not be seen: what it held is handed over now, as an end would. */
      running = false;
      hearing = false;
      collector.ended();
    }
  };

  /** If the engine has not confirmed a start within this long, it is not going to. Estimated. */
  /*
   * A hidden page lets the microphone go. The restart after every session end kept asking
   * for it while the owner was in another app: the orange dot stayed on over his inbox. On
   * return the voice is re-armed if it was wanted when the page went; the watchdog reports
   * an engine that will not start from there.
   */
  let pausedByHide = false;
  const onHidden = () => {
    if (disposed || !wanted) return;
    mark('hide');
    pausedByHide = true;
    wanted = false;
    clearWatchdog();
    discard();
    release();
    settle();
  };
  const onShown = () => {
    if (disposed || !pausedByHide) return;
    mark('show');
    pausedByHide = false;
    wanted = true;
    restart();
  };
  const onVisibility = () => {
    if (typeof document === 'undefined') return;
    if (document.visibilityState === 'hidden') onHidden();
    else onShown();
  };
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onHidden);
  }

  const START_WATCHDOG_MS = 4_000;
  const watchStart = () => {
    diag.asked += 1;
    diag.lastAskAt = Date.now();
    mark('ask');
    pendingStart = true;
    clearWatchdog();
    watchdog = setTimeout(() => {
      watchdog = null;
      if (disposed || running || !wanted || speaking) return;
      wanted = false;
      discard();
      release();
      handlers.onTrouble?.('The microphone did not start. Tap to try again.');
      settle();
    }, START_WATCHDOG_MS);
  };

  const build = (): Recognition | null => {
    if (!Ctor) return null;
    const next = new Ctor();
    next.continuous = true;
    next.interimResults = true;
    next.maxAlternatives = 1;
    next.lang = lang;
    if (canProcessLocally()) next.processLocally = wantLocal;

    /*
     * The one place `onDevice` is allowed to become true.
     *
     * Chrome refuses a start it cannot honour instead of falling back, so a session that
     * asked to be local and then started is local. Nothing else is evidence of that, and
     * nothing else sets this.
     */
    /* Events from an instance that has been let go are nobody's business: see `discard`. */
    const stale = () => recognition !== next;

    next.onstart = () => {
      if (stale()) return;
      running = true;
      pendingStart = false;
      diag.started += 1;
      mark('start');
      clearWatchdog();
      onDevice = wantLocal && canProcessLocally();
      collector.session();
      armDeaf();
      settle();
    };

    next.onaudiostart = () => {
      if (stale()) return;
      diag.audio += 1;
      mark('audio');
    };
    next.onsoundstart = () => {
      if (stale()) return;
      diag.sound += 1;
      mark('sound');
      heard();
    };

    next.onresult = (event) => {
      if (stale()) return;
      heard();
      diag.results += 1;
      const segments = [];
      let partial = '';
      for (let i = 0; i < event.results.length; i += 1) {
        const result = event.results[i];
        const said = (result[0]?.transcript ?? '').trim();
        /* The agent hearing itself. Blanked, not dropped, so the list keeps its indices. */
        const text = said && guard.isEcho(said) ? '' : said;
        segments.push({ text, final: result.isFinal });
        if (result.isFinal) diag.finals += 1;
        else partial += ` ${text}`;
      }
      collector.results(segments);
      if (diag.results === 1 || segments.some((g) => g.final)) mark(`result ${diag.results}/${diag.finals}`);
      const guess = partial.trim();
      /*
       * Interrupting on the guess rather than on the finished sentence.
       *
       * A final result arrives a second or more after somebody stops talking, and an agent
       * that keeps speaking for that second has not really been interrupted. So the sentence
       * is cut as soon as the running guess is something the agent is not itself saying. Two
       * words are required because a single stray syllable is the shape a missed echo takes,
       * and the cost of being wrong here is the agent stopping when it should not have.
       */
      if (speaking && guess && !guard.isEcho(guess) && guess.split(/\s+/).length >= 2) {
        stopSpeaking();
      }
    };

    /* Words have started arriving: this is the state the stylesheet calls `listen`. */
    next.onspeechstart = () => {
      if (stale()) return;
      hearing = true;
      diag.speech += 1;
      mark('speech');
      heard();
      settle();
    };
    next.onspeechend = () => {
      if (stale()) return;
      mark('speech-end');
      hearing = false;
      collector.speechEnd();
      settle();
    };

    next.onerror = (event) => {
      if (stale()) return;
      onDevice = false;
      running = false;
      diag.lastError = event.error;
      mark(`error ${event.error}`);
      clearWatchdog();
      clearDeaf();
      /*
       * The engine opened the microphone and then lost it. Where this page holds a capture,
       * Safari ignored the track argument and the capture is in the way: give it back. Where
       * it holds none (an iPhone), the loss was the primer's or the first session's, and the
       * second start has always worked; it used to take a second tap, now it takes none.
       * Either way: start once more, plainly, and report only a second loss.
       */
      if (event.error === 'audio-capture' && !retriedPlain) {
        retriedPlain = true;
        duplex = 'half';
        release();
        try {
          next.start();
          watchStart();
          return;
        } catch {
          /* Fall through to the report. */
        }
      }
      /*
       * A local session that cannot start does NOT quietly become a remote one. Somebody
       * who asked for on-device did so to keep the audio in the room, and sending it to a
       * vendor instead because the model was missing is the exact harm the option exists to
       * avoid. Voice stops, and says why.
       */
      if (wantLocal && !BENIGN.has(event.error)) {
        wanted = false;
        handlers.onTrouble?.(
          'On-device recognition could not start, and audio was not sent anywhere instead. ' +
            'Turn off “Keep audio on this device” to use the browser’s speech service.',
        );
        settle();
        return;
      }
      if (BENIGN.has(event.error)) return;
      /*
       * Any other error means the session is not taking words down, so the channel stops
       * claiming it is: `wanted` goes false, the device is given back, and the state settles
       * to idle. Before this, "No microphone was found" was shown under a microphone the
       * face still drew as open.
       */
      wanted = false;
      discard();
      release();
      handlers.onTrouble?.(TROUBLE[event.error] ?? `The microphone stopped: ${event.error}.`);
      settle();
    };

    /*
     * Chrome ends a continuous session on its own after a stretch of quiet. Restarting is
     * what "continuous" has to mean here, and it is guarded on `wanted` so a stop asked for
     * by the reader — or by ducking — is not immediately undone.
     */
    next.onend = () => {
      if (stale()) return;
      mark('end');
      hearing = false;
      running = false;
      clearDeaf();
      collector.ended();
      /*
       * The end that follows an error arrives after the retry has already asked for a start;
       * asking again would throw.
       */
      if (pendingStart) return;
      /* In full duplex a lapsed session is restarted even mid-sentence: that is the point. */
      if (disposed || !wanted || ((speaking || held) && duplex === 'half')) {
        settle();
        return;
      }
      /* A lapsed instance is not started again; a new one is. See `discard`. */
      restart();
    };

    return next;
  };

  const startListening = () => {
    if (disposed || !wanted) return;
    /* In half duplex the microphone is stopped for the sentence; in full it never stops. */
    if (speaking && duplex === 'half') return;
    /* A session that is running, or has been asked for, is the state we wanted. */
    if (running || pendingStart) {
      settle();
      return;
    }
    discard();
    recognition = build();
    if (!recognition) return;
    try {
      /*
       * The track overload is what makes full duplex possible: without it recognition opens
       * its own capture, which no canceller has touched. Detected by trying it — the overload
       * is optional, so its absence cannot be read off the function.
       */
      if (track && track.readyState === 'live') {
        recognition.start(track);
        duplex = 'full';
      } else {
        recognition.start();
        duplex = 'half';
      }
      watchStart();
    } catch (error) {
      if (error instanceof TypeError && track) {
        /* The overload is not here. Half duplex, and the capture is of no further use. */
        duplex = 'half';
        release();
        try {
          recognition.start();
          watchStart();
        } catch {
          /* Already running, which is the state we wanted. */
        }
      }
      /* Any other throw is "already running", which is also the state we wanted. */
    }
    settle();
  };

  /** A stopped or lapsed session is let go and a fresh one asked for. Never the same instance twice. */
  const restart = () => {
    discard();
    startListening();
  };

  /*
   * A session that starts, holds the microphone and hears nothing at all.
   *
   * That is the shape of the iOS failure above when the fresh instance is not enough (WebKit
   * 326069: on some iOS 27 builds every session after the first opens the microphone to
   * silence), and nothing in the API reports it: no error, no end. So a session that has
   * started and, within the allowance, reported no sound, no speech and no result is dropped
   * and a fresh one started; after a run of them the voice stops and says so, rather than
   * sitting red over an open microphone for as long as anybody cares to look. A sound resets
   * the run, because a person who is thinking is not a microphone that is deaf. While the
   * agent is speaking, or a reply is held, silence is expected and the watch is re-armed.
   */
  /** Estimated: how long a started session may hear nothing before it is taken for deaf. */
  const DEAF_MS = 8_000;
  /** Estimated: fresh sessions tried in a row, hearing nothing, before the voice stops and says so. */
  const DEAF_REBUILDS = 3;
  const heard = () => {
    clearDeaf();
    deafRuns = 0;
  };
  const onDeaf = () => {
    deafWatch = null;
    if (disposed || !wanted || !running) return;
    if (speaking || held) return armDeaf();
    diag.deaf += 1;
    mark('deaf');
    if (deafRuns >= DEAF_REBUILDS) {
      deafRuns = 0;
      wanted = false;
      discard();
      release();
      handlers.onTrouble?.('The microphone is open but nothing is being heard. Tap to try again.');
      settle();
      return;
    }
    deafRuns += 1;
    restart();
  };
  function armDeaf() {
    clearDeaf();
    deafWatch = setTimeout(onDeaf, DEAF_MS);
  }

  /**
   * Begin listening: the engine is asked now, inside whatever tap brought us here, and the
   * processed capture for full duplex is acquired afterwards for the session's next start.
   *
   * It was the other way round, and on an iPhone that meant the ask came after an awaited
   * permission call, when the tap no longer counted, and was silently refused. Recognition
   * restarts after every spoken line in half duplex, so the capture, once had, is in use
   * within a turn wherever the engine takes it.
   */
  const beginListening = () => {
    startListening();
    void acquire();
  };

  /** Cut the sentence in progress and let the guard know the agent has stopped. */
  function stopSpeaking() {
    if (player && !player.paused) {
      player.pause();
      player.currentTime = 0;
    }
    dropUrl();
    if (support.speak) window.speechSynthesis.cancel();
    clearLineWatchdog();
    mark('cut');
    speaking = false;
    held = false;
    guard.finished();
    settle();
    resolveWaiting();
  }

  /** What every spoken line does before a sound is made, whichever voice makes it. */
  const beginLine = (text: string, by: 'natural' | 'browser') => {
    mark(`say ${by} ${text.trim().split(/\s+/).length}w`);
    speaking = true;
    hearing = false;
    guard.spoke(text);
    if (duplex === 'half') recognition?.stop();
    announce('speaking');
  };

  /** What every spoken line does when its sound has stopped. */
  const endLine = () => {
    clearLineWatchdog();
    mark('said');
    speaking = false;
    guard.finished();
    if (wanted && duplex === 'half' && !held) restart();
    else settle();
    resolveWaiting();
  };

  const unlock = () => {
    if (disposed || typeof Audio === 'undefined') return;
    if (!player) {
      player = new Audio();
      player.preload = 'auto';
    }
    if (!primed) {
      primed = true;
      const element = player;
      element.src = SILENCE;
      /* Play inside the tap, which is what unlocks the element, and stop at once: the
       * microphone must not share the audio session with it for longer than that. */
      void element
        .play()
        .then(() => {
          element.pause();
          element.currentTime = 0;
        })
        .catch(() => {
          primed = false;
        });
    }
    /*
     * The browser's own synthesiser is NOT primed here. An empty utterance used to be queued
     * inside the tap so that iOS would allow the first fallback line. On an iPhone that
     * utterance never ended: it sat pending, the queue behind it never spoke (the silence
     * after a question), and the audio session it held left the recogniser with no audio
     * (the red face that heard nothing). The natural voice plays through the element above,
     * which is primed; the fallback voice's first line on iOS is the lesser loss.
     */
  };

  const play = (text: string, audio: Blob): Promise<void> => {
    if (disposed || !text.trim() || typeof Audio === 'undefined') return Promise.resolve();
    if (!player) {
      player = new Audio();
      player.preload = 'auto';
    }
    beginLine(text, 'natural');
    dropUrl();
    playingUrl = URL.createObjectURL(audio);
    const done = () => {
      if (!speaking) return;
      dropUrl();
      endLine();
    };
    player.onended = done;
    player.onerror = () => {
      mark('player-error');
      done();
    };
    player.src = playingUrl;
    const ended = awaitEnd();
    const element = player;
    watchLine(text, 'player', () => {
      element.pause();
      element.currentTime = 0;
    });
    void player.play().catch(() => {
      /* Refused: the element was never unlocked by a tap, or the page is not allowed to play. */
      mark('player-refused');
      handlers.onUnheard?.(text, 'the audio was refused');
      done();
    });
    return ended;
  };

  const say = (text: string): Promise<void> => {
    if (disposed || !support.speak || !text.trim()) return Promise.resolve();
    /*
     * The guard is told before a word is played, because recognition can return the opening
     * of the sentence before this function has finished running. Half duplex stops the
     * microphone outright; full duplex leans on the guard instead.
     */
    beginLine(text, 'browser');

    /*
     * Spoken a sentence at a time, not all at once.
     *
     * One utterance for the whole line is read as one breath: the question, the reason and
     * the figure all run together at a constant rate, which is most of what makes a synth
     * sound like a synth rather than somebody talking. The browser queues utterances and
     * leaves a small natural gap between them, so splitting on sentence ends buys real
     * pacing for nothing - and `done` already waits for the whole queue before handing the
     * microphone back, so barge-in is unaffected.
     */
    const said = sentences(text);
    const utterance = new SpeechSynthesisUtterance(said[0]);
    utterance.lang = lang;
    /*
     * Which voice, decided in `voicePick` rather than here.
     *
     * This took the first voice whose language matched. On Windows that is Microsoft David or
     * Zira — the SAPI5 formant voices — because they are first in the list AND the browser's
     * default, while the same machine usually carries Microsoft's neural voices unasked for.
     * That one line is the whole of the owner's "it does not sound human". The ranking is pure
     * and tested, which this file cannot be; the rate now follows the voice, since a neural
     * voice carries its own prosody and is hurt by being driven at 1.05.
     */
    const chosen = pickVoice(window.speechSynthesis.getVoices(), lang);
    if (chosen.voice) utterance.voice = chosen.voice as SpeechSynthesisVoice;
    utterance.rate = chosen.rate;
    utterance.pitch = chosen.pitch;
    if (chosen.notice !== lastNotice) {
      lastNotice = chosen.notice;
      /* Said once, on the surface, so a machine with only David on it is a visible fact
       * rather than a silent disappointment. */
      handlers.onVoiceNotice?.(chosen.notice, chosen.tier);
    }

    const done = () => {
      /* Only the last sentence in the queue hands the microphone back. */
      if (window.speechSynthesis.speaking || window.speechSynthesis.pending) return;
      endLine();
    };
    const ended = awaitEnd();
    utterance.onend = done;
    utterance.onerror = (e: unknown) => {
      mark(`synth-error ${(e as { error?: string })?.error ?? ''}`.trim());
      done();
    };

    watchLine(text, 'synth', () => window.speechSynthesis.cancel());
    window.speechSynthesis.speak(utterance);
    /*
     * The rest of the sentences, each with the same voice and the same `done`, which already
     * refuses to hand the microphone back while anything is still speaking or pending. The
     * comment on `done` always said "only the last sentence in the queue" - until now there
     * was only ever one.
     */
    for (const rest of said.slice(1)) {
      const next = new SpeechSynthesisUtterance(rest);
      next.lang = lang;
      if (chosen.voice) next.voice = chosen.voice as SpeechSynthesisVoice;
      next.rate = chosen.rate;
      next.pitch = chosen.pitch;
      next.onend = done;
      next.onerror = done;
      window.speechSynthesis.speak(next);
    }
    return ended;
  };

  return {
    support,
    duplex: () => duplex,
    diagnostics: () => ({
      asked: diag.asked,
      started: diag.started,
      audio: diag.audio,
      sound: diag.sound,
      speech: diag.speech,
      results: diag.results,
      finals: diag.finals,
      deaf: diag.deaf,
      lastError: diag.lastError,
      captureHeld: capture !== null,
      duplex,
      running,
      sinceAskS: diag.lastAskAt === null ? null : Math.round((Date.now() - diag.lastAskAt) / 1000),
      synth: support.speak
        ? { speaking: window.speechSynthesis.speaking, pending: window.speechSynthesis.pending, paused: window.speechSynthesis.paused }
        : null,
      player: player
        ? { paused: player.paused, at: Number.isFinite(player.currentTime) ? player.currentTime : 0, length: Number.isFinite(player.duration) ? player.duration : 0 }
        : null,
      trail: [...trail],
    }),
    listening: () => wanted,
    hold: (on) => {
      if (held === on) return;
      held = on;
      if (!on && wanted && !speaking && duplex === 'half') restart();
      else settle();
    },
    listen: () => {
      wanted = true;
      deafRuns = 0;
      beginListening();
    },
    onDevice: () => onDevice,
    preferLocal: (want) => {
      wantLocal = want && canProcessLocally();
      onDevice = false;
      /* The flag is read when a session is built, so the old one has to go. */
      discard();
      if (wanted) beginListening();
      else settle();
    },
    hush: () => {
      wanted = false;
      held = false;
      pausedByHide = false;
      hearing = false;
      onDevice = false;
      clearWatchdog();
      collector.clear();
      discard();
      /* Give the device back: an open microphone nobody asked for is the thing to avoid. */
      release();
      guard.clear();
      settle();
    },
    say,
    play,
    unlock,
    silence: stopSpeaking,
    dispose: () => {
      disposed = true;
      wanted = false;
      onDevice = false;
      clearWatchdog();
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibility);
        window.removeEventListener('pagehide', onHidden);
      }
      discard();
      release();
      guard.clear();
      if (support.speak) window.speechSynthesis.cancel();
      if (player) {
        player.pause();
        player = null;
      }
      dropUrl();
      resolveWaiting();
    },
  };
}
