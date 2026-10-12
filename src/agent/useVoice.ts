import { useCallback, useEffect, useRef, useState } from 'react';
import type { VoiceState } from './voice';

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
 */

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
}

export interface VoiceControls {
  state: VoiceState;
  support: VoiceSupport;
  /** What is being heard right now, before it is final. For showing, never for acting on. */
  interim: string;
  /** Why voice is blocked, when it is. */
  problem: string | null;
  listen: () => void;
  stopListening: () => void;
  say: (text: string) => void;
  hush: () => void;
}

export function useVoice({ onHeard }: VoiceHandlers): VoiceControls {
  const [state, setState] = useState<VoiceState>('off');
  const [interim, setInterim] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [support] = useState<VoiceSupport>(() => detectSupport());

  const recognition = useRef<SpeechRecognitionLike | null>(null);
  const heard = useRef(onHeard);
  heard.current = onHeard;
  /**
   * Set while Rodge is speaking, so the recogniser is not restarted into its own voice.
   *
   * Without it a continuous session transcribes the synthesised reply, interprets that as
   * a new utterance, and answers itself — which it will do forever.
   */
  const speaking = useRef(false);

  const listen = useCallback(() => {
    if (!support.canListen) {
      setProblem(support.note);
      setState('blocked');
      return;
    }
    if (recognition.current) return;

    const Ctor = ((globalThis as never as Record<string, unknown>).SpeechRecognition ??
      (globalThis as never as Record<string, unknown>).webkitSpeechRecognition) as RecognitionConstructor;
    const r = new Ctor();
    r.lang = 'en-GB';
    // One utterance at a time. Continuous recognition keeps the microphone open between
    // sentences, which is both a privacy cost nobody asked for and the thing that makes a
    // recogniser hear the room. Press to talk, release to send.
    r.continuous = false;
    r.interimResults = true;
    r.maxAlternatives = 1;

    r.onstart = () => {
      setProblem(null);
      setState('listening');
    };

    r.onresult = (event) => {
      let finalText = '';
      let pending = '';
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const result = event.results[i];
        const text = result[0]?.transcript ?? '';
        if (result.isFinal) finalText += text;
        else pending += text;
      }
      setInterim(pending);
      if (finalText.trim()) {
        setInterim('');
        setState('thinking');
        heard.current(finalText.trim());
      }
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
      // Back to off unless something else has already moved it on — a final result sets
      // `thinking` and the reply sets `speaking`, and neither should be undone by the
      // recogniser closing afterwards.
      setState((current) => (current === 'listening' ? 'off' : current));
    };

    recognition.current = r;
    try {
      r.start();
    } catch (error) {
      recognition.current = null;
      setProblem(`The microphone could not be opened: ${(error as Error).message}`);
      setState('blocked');
    }
  }, [support]);

  const stopListening = useCallback(() => {
    recognition.current?.stop();
    recognition.current = null;
    setInterim('');
    setState((current) => (current === 'listening' ? 'off' : current));
  }, []);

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
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = 'en-GB';
      /*
       * Slightly under the default rate.
       *
       * These sentences are mostly figures, and a listener has to hold a number while the
       * next clause arrives. `estimated`: a judgement about listening to money, not a
       * measurement — the default 1.0 sounded hurried on "two hundred and forty-seven
       * million dollars" and this is the slowest setting that does not sound laboured.
       */
      utterance.rate = 0.95;
      utterance.onstart = () => {
        speaking.current = true;
        setState('speaking');
      };
      const finish = () => {
        speaking.current = false;
        setState('off');
      };
      utterance.onend = finish;
      utterance.onerror = finish;
      window.speechSynthesis.speak(utterance);
    },
    [support],
  );

  const hush = useCallback(() => {
    if (support.canSpeak) window.speechSynthesis.cancel();
    speaking.current = false;
    setState('off');
  }, [support]);

  /*
   * Leaving the page must close the microphone and stop the voice.
   *
   * A panel closed mid-sentence otherwise keeps talking, and on a single-page app the
   * recogniser survives the component that opened it. Both are the kind of thing that is
   * merely annoying in testing and unacceptable in front of an audience.
   */
  useEffect(
    () => () => {
      recognition.current?.abort();
      recognition.current = null;
      if (typeof window !== 'undefined' && typeof window.speechSynthesis !== 'undefined') {
        window.speechSynthesis.cancel();
      }
    },
    [],
  );

  return { state, support, interim, problem, listen, stopListening, say, hush };
}
