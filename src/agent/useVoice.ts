import { useCallback, useEffect, useRef, useState } from 'react';
import type { VoiceState } from './voice.js';
import { closesSession, wakeIn } from './wake.js';
import {
  MAX_RESTARTS_WITHOUT_RESULT,
  SPEECH_LANG,
  SPEECH_PITCH,
  SPEECH_RATE,
  chunkForSpeech,
  forSpeech,
  pickVoice,
  restartDelayMs,
  speechWatchdogMs,
  type VoiceLike,
} from './speech.js';

/**
 * The browser half of talking to Rodge. Deliberately thin.
 *
 * Everything that can be reasoned about — what a sentence means, what may be said back,
 * what a reply may contain — is in `voice.ts` and is tested without a browser. What is
 * here is the part that cannot be: the Web Speech API, which has no headless
 * implementation, so it is kept as small as possible and every decision it makes is
 * handed outward rather than taken here.
 *
 * **Three things about this API that are worth knowing before trusting it.**
 *
 * 1. Recognition is not local. Chrome streams the audio to Google's servers to transcribe
 *    it; the browser does not do it on the device. For a tool holding commercial figures
 *    that is a disclosure, not a footnote, so the panel says it on screen before the
 *    microphone is ever opened. Synthesis is local and sends nothing.
 *
 * 2. Support is uneven. `SpeechRecognition` is Chromium and Safari, prefixed, and absent
 *    from Firefox. `speechSynthesis` is near-universal. So this reports the two
 *    capabilities separately rather than one "voice works" flag, because a reader on
 *    Firefox can still be spoken to and should be told exactly which half is missing.
 *
 * 3. It will mishear numbers. "Forty" and "fourteen" are routinely confused. Nothing in
 *    this file tries to correct for that; the read-back-and-confirm step in `voice.ts`
 *    is what makes it safe, and it is not optional.
 *
 * **The session, and why the microphone is now held open.**
 *
 * It used to open on a click and close after one sentence, which is the cheapest privacy
 * position available and makes the feature unusable for somebody whose hands are on a
 * drawing. So a click now opens a SESSION, and within it:
 *
 * - `engaged` — Rodge is in conversation. Everything heard goes to him.
 * - `armed` — the microphone is open but only an utterance that addresses him by name,
 *   with a request tone, is acted on. Everything else is dropped the instant it is
 *   transcribed: not shown, not stored, not put in the transcript, not handed onward.
 * - `off` — the microphone is closed.
 *
 * A click opens the session already engaged, because somebody who pressed the button is
 * plainly addressing him and should not have to say his name as well. After each reply it
 * falls back to `armed`. A close phrase, the button, or IDLE_CLOSE_MS of nothing addressed
 * to him takes it to `off`.
 *
 * The microphone cannot be opened by a keyword, and no arrangement of this file could
 * change that: hearing the keyword requires it to be open already, and the browser
 * additionally refuses to open one without a user gesture. Opening is always a click.
 *
 * **Rodge is suspended while he speaks, rather than filtered.** A continuous recogniser
 * with a speaker playing into it transcribes the synthesised reply, reads it as a new
 * utterance and answers itself, forever. Ignoring results while speaking would still leave
 * the audio going to Google to be transcribed first. So the recogniser is aborted when he
 * starts speaking and restarted when he stops, which costs nothing and sends nothing.
 */

/**
 * How long the microphone stays open with nothing addressed to Rodge.
 *
 * Thirty seconds, chosen by the person whose microphone it is. The timer is reset by
 * arming, by a wake, by an utterance while engaged, and when a reply finishes speaking —
 * so it measures silence towards Rodge, not silence in the room. `estimated`: a judgement
 * about how long an open microphone should sit unattended, not a measurement.
 */
export const IDLE_CLOSE_MS = 30_000;

/**
 * How long a conversation stays open without needing his name again.
 *
 * Falling back to `armed` the moment Rodge finished a sentence made `engaged` a state that
 * lasted exactly one utterance, and it made a guided interview impossible: Rodge asks
 * "what is the IT load", the answer is "forty-eight megawatts", and that has no name in it
 * and no request tone, so the armed filter would have thrown away the answer to his own
 * question. The browser harness found it as a dictated change that never became a pending
 * confirmation.
 *
 * So engagement decays on a pause rather than on a reply. Speak within this window and you
 * are still talking to him; pause longer and the microphone goes back to needing his name,
 * which is what keeps room conversation out. `estimated`: a judgement about the length of
 * a natural gap between turns, not a measurement. Twenty seconds, from twelve: the owner
 * asked for patience (2026-10-18), and a figure is often looked up before it is said.
 */
export const ENGAGE_HOLD_MS = 20_000;

/** Where the session is. Distinct from `VoiceState`, which is what the mark is doing. */
export type SessionPhase = 'off' | 'armed' | 'engaged';

/* The API is not in TypeScript's DOM library, so the shape used here is declared. */
interface SpeechRecognitionAlternative {
  transcript: string;
  confidence: number;
}
interface SpeechRecognitionResult {
  readonly length: number;
  isFinal: boolean;
  [index: number]: SpeechRecognitionAlternative;
}
interface SpeechRecognitionResultList {
  readonly length: number;
  [index: number]: SpeechRecognitionResult;
}
interface SpeechRecognitionEventLike extends Event {
  resultIndex: number;
  results: SpeechRecognitionResultList;
}
interface SpeechRecognitionErrorEventLike extends Event {
  error: string;
  message?: string;
}
interface SpeechRecognitionLike extends EventTarget {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  onstart: (() => void) | null;
}
type RecognitionConstructor = new () => SpeechRecognitionLike;

/** What this browser can actually do, measured rather than assumed. */
export interface VoiceSupport {
  /** Speech to text. Chromium and Safari, prefixed; absent in Firefox. */
  canListen: boolean;
  /** Text to speech. Near-universal. */
  canSpeak: boolean;
  /** Said on screen when either is missing. */
  note: string | null;
}

export function detectSupport(w: typeof globalThis & Record<string, unknown> = globalThis as never): VoiceSupport {
  const canListen = Boolean(w.SpeechRecognition ?? w.webkitSpeechRecognition);
  const canSpeak = typeof w.speechSynthesis !== 'undefined';
  if (canListen && canSpeak) return { canListen, canSpeak, note: null };
  if (!canListen && canSpeak) {
    return {
      canListen,
      canSpeak,
      note: 'This browser cannot transcribe speech, so Rodge can answer out loud but cannot hear you. Type instead, or use Chrome or Edge. Firefox has no speech recognition.',
    };
  }
  if (canListen && !canSpeak) {
    return {
      canListen,
      canSpeak,
      note: 'This browser cannot speak, so Rodge will answer in writing. Everything it would have said appears in the transcript.',
    };
  }
  return {
    canListen,
    canSpeak,
    note: 'This browser supports neither speech recognition nor speech synthesis. The conversation works as text.',
  };
}

export interface VoiceHandlers {
  /** A finished utterance. Interim results never reach this. */
  onHeard: (said: string) => void;
  /**
   * Is Rodge waiting on an answer? While he is, the conversation does not decay to
   * needing his name: a question he asked is not a pause, however long the person takes
   * over it. Roger answered the electrical question after reading its options and was
   * not heard, because the hold had run out. The idle close still bounds the microphone.
   */
  holdsOpen?: () => boolean;
}

export interface VoiceControls {
  state: VoiceState;
  /** Where the session is: closed, open-and-waiting-for-the-name, or in conversation. */
  phase: SessionPhase;
  support: VoiceSupport;
  /** What is being heard right now, before it is final. For showing, never for acting on. */
  interim: string;
  /** Why voice is blocked, when it is. */
  problem: string | null;
  /** Open the session. Must be called from a user gesture; the browser requires one. */
  listen: () => void;
  /** Close the microphone outright. */
  stopListening: () => void;
  say: (text: string) => void;
  hush: () => void;
  /** Back to listening after a turn that spoke nothing, so the mark cannot stay on thinking. */
  settle: () => void;
}

export function useVoice({ onHeard, holdsOpen }: VoiceHandlers): VoiceControls {
  const [state, setState] = useState<VoiceState>('off');
  const [phase, setPhase] = useState<SessionPhase>('off');
  const [interim, setInterim] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [support] = useState<VoiceSupport>(() => detectSupport());

  const recognition = useRef<SpeechRecognitionLike | null>(null);
  const heard = useRef(onHeard);
  heard.current = onHeard;
  const waiting = useRef(holdsOpen);
  waiting.current = holdsOpen;
  /** The voices the browser has announced; see `say`. */
  const voices = useRef<readonly VoiceLike[]>([]);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.speechSynthesis === 'undefined') return undefined;
    const synth = window.speechSynthesis;
    const read = () => {
      const list = synth.getVoices?.() ?? [];
      if (list.length) voices.current = list;
    };
    read();
    synth.addEventListener?.('voiceschanged', read);
    return () => synth.removeEventListener?.('voiceschanged', read);
  }, []);
  /**
   * Set while Rodge is speaking, so the recogniser is not restarted into its own voice.
   *
   * Without it a continuous session transcribes the synthesised reply, interprets that as
   * a new utterance, and answers itself — which it will do forever.
   */
  const speaking = useRef(false);

  /*
   * The phase is held in a ref as well as in state, because every recogniser callback is
   * a closure created when the recogniser was built and would otherwise read whatever the
   * phase was at that moment. A stale `armed` here means an utterance meant for Rodge is
   * silently dropped, which is the failure nobody can see.
   */
  const phaseRef = useRef<SessionPhase>('off');
  const idleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Set while the recogniser is deliberately down so Rodge can speak without hearing himself. */
  const suspended = useRef(false);
  /**
   * Consecutive restarts with nothing heard in between, and the timer for the next one.
   *
   * A continuous recogniser ends itself routinely and is restarted; that is healthy while
   * results arrive. A recogniser that errors, ends and is restarted at once, over and over,
   * is the loop this counts: each restart waits longer than the last, and after
   * `MAX_RESTARTS_WITHOUT_RESULT` the session closes with a reason instead of spinning.
   */
  const restartsWithoutResult = useRef(0);
  const restartTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** The watchdog that reopens the microphone if synthesis never reports its own end. */
  const speakWatchdog = useRef<ReturnType<typeof setTimeout> | null>(null);

  const setPhaseBoth = useCallback((next: SessionPhase) => {
    phaseRef.current = next;
    setPhase(next);
  }, []);

  /** Close the microphone and forget the session. The one place that tears it all down. */
  const closeSession = useCallback(
    (reason: 'user' | 'idle' | 'spoken') => {
      if (idleTimer.current) clearTimeout(idleTimer.current);
      idleTimer.current = null;
      if (holdTimer.current) clearTimeout(holdTimer.current);
      holdTimer.current = null;
      if (restartTimer.current) clearTimeout(restartTimer.current);
      restartTimer.current = null;
      if (speakWatchdog.current) clearTimeout(speakWatchdog.current);
      speakWatchdog.current = null;
      restartsWithoutResult.current = 0;
      suspended.current = false;
      setPhaseBoth('off');
      const r = recognition.current;
      recognition.current = null;
      r?.abort();
      setInterim('');
      setState('off');
      if (reason === 'idle') {
        setProblem(
          `The microphone closed itself after ${IDLE_CLOSE_MS / 1000} seconds with nothing ` +
            'addressed to Rodge. Press Talk to open it again.',
        );
      }
    },
    [setPhaseBoth],
  );

  /*
   * Restart the countdown to closing.
   *
   * Called on arming, on a wake, on an utterance while engaged, and when a reply finishes
   * speaking — so what it measures is silence TOWARDS Rodge rather than silence in the
   * room. A conversation held near the microphone that never mentions him does not extend
   * it, and a long answer does not eat it: `pauseClocks` stops both while he speaks.
   */
  const touch = useCallback(() => {
    if (idleTimer.current) clearTimeout(idleTimer.current);
    idleTimer.current = setTimeout(() => closeSession('idle'), IDLE_CLOSE_MS);

    /*
     * Engagement decays separately, and sooner. Two clocks rather than one because they
     * answer different questions: how long a conversation stays open without his name,
     * and how long a microphone stays open at all.
     *
     * Not while a question is open: Rodge asked, so the next thing said is the answer,
     * and the hold is re-armed rather than let decay. The idle close is untouched.
     */
    if (holdTimer.current) clearTimeout(holdTimer.current);
    const hold = () => {
      holdTimer.current = setTimeout(() => {
        if (phaseRef.current !== 'engaged') return;
        if (waiting.current?.()) {
          hold();
          return;
        }
        setPhaseBoth('armed');
        setState((current) => (current === 'listening' ? 'armed' : current));
      }, ENGAGE_HOLD_MS);
    };
    hold();
  }, [closeSession, setPhaseBoth]);

  /*
   * Stop both clocks while Rodge speaks.
   *
   * They measure silence towards him, and there is none while he is talking: the person
   * is listening. Both used to keep counting from the person's last utterance, so a reply
   * longer than the hold dropped the conversation back to needing his name, and one longer
   * than the idle window closed the microphone — in the middle of the sentence that asked
   * the next question. The split read-back runs to about two hundred words, well past
   * both, so the electrical question that follows it was asked into a closed microphone
   * and "two N" was never heard. `finish` and `hush` start them again through `touch`.
   */
  const pauseClocks = useCallback(() => {
    if (idleTimer.current) clearTimeout(idleTimer.current);
    idleTimer.current = null;
    if (holdTimer.current) clearTimeout(holdTimer.current);
    holdTimer.current = null;
  }, []);

  const openRecogniser = useRef<() => void>(() => {});

  const listen = useCallback(() => {
    if (!support.canListen) {
      setProblem(support.note);
      setState('blocked');
      return;
    }
    /*
     * A click is always an address. Somebody who pressed the button is talking to Rodge
     * and should not have to say his name as well, so the session opens already engaged
     * and falls back to `armed` once he has replied.
     */
    setPhaseBoth('engaged');
    touch();
    if (recognition.current) return;
    openRecogniser.current();
  }, [support, setPhaseBoth, touch]);

  /** Build and start the recogniser. Separate from `listen` so it can be restarted. */
  const open = useCallback(() => {
    if (recognition.current) return;
    if (!support.canListen) return;

    const Ctor = ((globalThis as never as Record<string, unknown>).SpeechRecognition ??
      (globalThis as never as Record<string, unknown>).webkitSpeechRecognition) as RecognitionConstructor;
    const r = new Ctor();
    r.lang = 'en-GB';
    /*
     * Continuous, now that there is a session to hold open.
     *
     * This is the line that carries the privacy cost of the whole feature, and what pays
     * for it is `wake.ts`: while the phase is `armed`, an utterance that does not address
     * Rodge is discarded in `onresult` below without being shown, stored or handed on.
     */
    r.continuous = true;
    r.interimResults = true;
    r.maxAlternatives = 1;

    r.onstart = () => {
      setProblem(null);
      setState(phaseRef.current === 'engaged' ? 'listening' : 'armed');
    };

    r.onresult = (event) => {
      // Rodge is talking. Anything arriving now is his own voice coming back.
      if (speaking.current) return;

      let finalText = '';
      let pending = '';
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const result = event.results[i];
        const text = result[0]?.transcript ?? '';
        if (result.isFinal) finalText += text;
        else pending += text;
      }

      /*
       * Interim text is shown only in conversation.
       *
       * While armed, the room is being transcribed and none of it is Rodge's business, so
       * putting it on screen would be the one place this feature leaked what it heard.
       */
      setInterim(phaseRef.current === 'engaged' ? pending : '');

      const said = finalText.trim();
      if (!said) return;
      setInterim('');
      // Something was heard, so the recogniser is working: the restart count starts over.
      restartsWithoutResult.current = 0;

      if (closesSession(said)) {
        closeSession('spoken');
        return;
      }

      if (phaseRef.current === 'engaged') {
        touch();
        setState('thinking');
        heard.current(said);
        return;
      }

      const wake = wakeIn(said);
      // Armed, and not addressed. Dropped here, before anything can see it.
      if (!wake) return;

      setPhaseBoth('engaged');
      touch();
      if (wake.bare) {
        // Called for, with nothing asked yet. Answer the way a person would.
        setState('listening');
        return;
      }
      setState('thinking');
      heard.current(wake.request);
    };

    r.onerror = (event) => {
      // `no-speech` and `aborted` are ordinary: somebody pressed the button and said
      // nothing, or stopped it. Reporting those as failures would make the panel cry wolf.
      if (event.error === 'no-speech' || event.error === 'aborted') {
        setState('off');
        return;
      }
      setProblem(
        event.error === 'not-allowed' || event.error === 'service-not-allowed'
          ? 'The microphone was refused. Allow it for this site in the browser address bar, then press Talk again.'
          : `The recogniser stopped: ${event.error}.`,
      );
      setState('blocked');
    };

    r.onend = () => {
      recognition.current = null;
      /*
       * A continuous recogniser still ends on its own — a network blip, a long silence,
       * Chrome's own service timeout. While the session is open that is not the end of
       * anything, so it is restarted. Without this the microphone appears to work and
       * then quietly stops, which is worse than never having opened.
       */
      if (phaseRef.current !== 'off' && !suspended.current) {
        const attempt = restartsWithoutResult.current;
        if (attempt >= MAX_RESTARTS_WITHOUT_RESULT) {
          setProblem(
            `The recogniser stopped ${attempt} times in a row without hearing anything, so the ` +
              'microphone has been closed rather than restarted again. Check the connection and press Talk.',
          );
          setState('blocked');
          closeSession('user');
          return;
        }
        restartsWithoutResult.current = attempt + 1;
        const delay = restartDelayMs(attempt);
        if (restartTimer.current) clearTimeout(restartTimer.current);
        restartTimer.current = setTimeout(() => {
          restartTimer.current = null;
          if (phaseRef.current !== 'off' && !suspended.current) openRecogniser.current();
        }, delay);
        return;
      }
      setState((current) => (current === 'listening' || current === 'armed' ? 'off' : current));
    };

    recognition.current = r;
    try {
      r.start();
    } catch (error) {
      recognition.current = null;
      setProblem(`The microphone could not be opened: ${(error as Error).message}`);
      setState('blocked');
    }
  }, [support, closeSession, touch, setPhaseBoth]);

  openRecogniser.current = open;

  const stopListening = useCallback(() => {
    closeSession('user');
  }, [closeSession]);

  const say = useCallback(
    (text: string) => {
      if (!support.canSpeak || !text.trim()) {
        // Nothing to speak with, or nothing to say. The transcript still carries it, so
        // the reply is not lost — it is just not audible.
        setState('off');
        return;
      }
      // Anything already queued is abandoned. A reply to the previous question arriving
      // after the next one has been asked is worse than silence.
      window.speechSynthesis.cancel();
      if (speakWatchdog.current) clearTimeout(speakWatchdog.current);
      speakWatchdog.current = null;
      // From here until `finish`, nothing the clocks measure is happening.
      pauseClocks();
      /*
       * Slightly under the default rate.
       *
       * These sentences are mostly figures, and a listener has to hold a number while the
       * next clause arrives. `estimated`: a judgement about listening to money, not a
       * measurement — the default 1.0 sounded hurried on "two hundred and forty-seven
       * million dollars" and this is the slowest setting that does not sound laboured.
       */
      const rate = SPEECH_RATE;
      /*
       * In chunks, on sentence boundaries. Chromium stops an utterance after roughly
       * fifteen seconds, and his longer answers — the split note runs to five sentences —
       * were being cut off mid-figure. Each chunk is its own utterance; the microphone
       * comes down on the first and back up after the last. The text is the spoken form:
       * dashes as pauses, arrangements and units in words, acronyms spelled.
       */
      const chunks = chunkForSpeech(forSpeech(text));
      /*
       * From the list the browser announced, not the one it returns on demand.
       *
       * Chromium's `getVoices()` is empty until `voiceschanged` has fired, and the first
       * reply often came before that: no voice was chosen and the platform's default
       * spoke — on Windows, a SAPI voice, which is the metallic one Roger heard. The
       * list is read at mount and kept up to date by the event; the on-demand read is
       * the fallback when nothing has been announced.
       */
      const announced = voices.current.length ? voices.current : (window.speechSynthesis.getVoices?.() ?? []);
      const voice = pickVoice(announced);
      const onFirstStart = () => {
        speaking.current = true;
        /*
         * Take the microphone down rather than ignore what it hears.
         *
         * Filtering would still send Rodge's own voice to Google to be transcribed before
         * anything decided to drop it. Aborting sends nothing, and it is the difference
         * between a feature that answers itself in a loop and one that does not.
         */
        if (recognition.current) {
          suspended.current = true;
          const r = recognition.current;
          recognition.current = null;
          r.abort();
        }
        setState('speaking');
      };
      let finished = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        if (speakWatchdog.current) clearTimeout(speakWatchdog.current);
        speakWatchdog.current = null;
        speaking.current = false;
        suspended.current = false;
        /*
         * Still in conversation, not back to needing his name.
         *
         * He has just answered, so the next thing said is overwhelmingly likely to be said
         * to him — a follow-up, or the answer to a question he asked. Engagement is given
         * up on a pause instead, by the hold clock in `touch`. Both clocks restart here so
         * a long spoken answer does not count against either window.
         */
        if (phaseRef.current !== 'off') {
          touch();
          setState(phaseRef.current === 'engaged' ? 'listening' : 'armed');
          openRecogniser.current();
          return;
        }
        setState('off');
      };
      chunks.forEach((chunk, i) => {
        const utterance = new SpeechSynthesisUtterance(chunk);
        utterance.lang = SPEECH_LANG;
        utterance.rate = rate;
        utterance.pitch = SPEECH_PITCH;
        if (voice) utterance.voice = voice as SpeechSynthesisVoice;
        if (i === 0) utterance.onstart = onFirstStart;
        if (i === chunks.length - 1) {
          utterance.onend = finish;
          utterance.onerror = finish;
        }
        window.speechSynthesis.speak(utterance);
      });
      /*
       * The watchdog. `onend` is not guaranteed in Chromium — an utterance the engine has
       * let go of, or a paused engine, never reports — and while it has not, the
       * microphone stays suspended and Rodge appears to have frozen after speaking. So the
       * microphone comes back when the words should have finished, whether or not the
       * engine said so.
       */
      speakWatchdog.current = setTimeout(finish, speechWatchdogMs(text, rate));
    },
    [support, pauseClocks, touch],
  );

  /**
   * Back to listening after a turn that spoke nothing.
   *
   * `onresult` sets `thinking` before handing the utterance on, and only `say` ever
   * cleared it — so a turn that ended without a reply (a handoff to the panel, an
   * utterance the grammar read as nothing) left the mark thinking for good while the
   * microphone was in fact open. That is the stall Roger described. Anything that
   * finishes a turn without speaking calls this instead.
   */
  const settle = useCallback(() => {
    if (speaking.current) return;
    if (phaseRef.current === 'off') {
      setState('off');
      return;
    }
    touch();
    setState(phaseRef.current === 'engaged' ? 'listening' : 'armed');
  }, [touch]);

  const hush = useCallback(() => {
    if (support.canSpeak) window.speechSynthesis.cancel();
    speaking.current = false;
    suspended.current = false;
    // Silencing him does not close the session or end the conversation; it stops a sentence.
    if (phaseRef.current !== 'off') {
      touch();
      setState(phaseRef.current === 'engaged' ? 'listening' : 'armed');
      openRecogniser.current();
      return;
    }
    setState('off');
  }, [support, setPhaseBoth, touch]);

  /*
   * Leaving the page must close the microphone and stop the voice.
   *
   * A panel closed mid-sentence otherwise keeps talking, and on a single-page app the
   * recogniser survives the component that opened it. Both are the kind of thing that is
   * merely annoying in testing and unacceptable in front of an audience.
   */
  useEffect(
    () => () => {
      if (idleTimer.current) clearTimeout(idleTimer.current);
      idleTimer.current = null;
      phaseRef.current = 'off';
      if (holdTimer.current) clearTimeout(holdTimer.current);
      holdTimer.current = null;
      recognition.current?.abort();
      recognition.current = null;
      if (typeof window !== 'undefined' && typeof window.speechSynthesis !== 'undefined') {
        window.speechSynthesis.cancel();
      }
    },
    [],
  );

  return { state, phase, support, interim, problem, listen, stopListening, say, hush, settle };
}
