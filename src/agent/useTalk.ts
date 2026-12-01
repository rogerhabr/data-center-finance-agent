import { useCallback, useEffect, useRef, useState } from 'react';
import {
  SETTLE_MS,
  SPEECH_LANG,
  SPEECH_PITCH,
  SPEECH_RATE,
  chunkForSpeech,
  pickVoice,
  restartDelayMs,
  speechWatchdogMs,
  type VoiceLike,
} from './speech.js';
import { detectSupport } from './useVoice.js';
import {
  closeMic,
  endFlow,
  faultedFlow,
  gaveUp,
  openTalk,
  reopenMic,
  resumesAfterEnd,
  micFault,
  toSend,
  toSpeak,
  toggleMic,
  toggleSpeech,
  type TalkState,
} from './talk.js';

/**
 * The browser half of speaking and listening, and nothing else.
 *
 * Every decision is in `talk.ts` and tested without a browser; what is here is the part that
 * cannot be — the Web Speech API, which has no headless implementation. So this is kept as
 * small as it can be and takes no view of its own.
 *
 * **Two things worth knowing before trusting it.** Recognition is not local: Chromium
 * streams the audio to a server to transcribe it, which for a tool holding somebody's
 * commercial figures is a disclosure rather than a footnote — so the microphone opens only
 * on a press and the screen says so. Synthesis is local and sends nothing.
 *
 * **And it mishears numbers.** "Forty" and "fourteen" are routinely confused. Nothing here
 * corrects for that, and nothing should. Inside an exchange a transcript with no figure in
 * it is sent, so the conversation flows; one with a figure lands in the composer to be read
 * first. `toSend` makes that call, not this file.
 */

const REMEMBER = 'rodge.speaks';

/** What the person chose last time, or null if they have never chosen. */
function remembered(): boolean | null {
  try {
    const raw = window.localStorage.getItem(REMEMBER);
    return raw === null ? null : raw === 'true';
  } catch {
    // Private windows and blocked storage throw. A forgotten preference is not a failure.
    return null;
  }
}

export interface Talk extends TalkState {
  /** Turn speech on or off, and remember it. Stops him mid-sentence when turned off. */
  toggleSpeaking: () => void;
  /** Open or shut the microphone. */
  toggleListening: () => void;
  /** Stop him talking now. Safe to call when he is not. */
  hush: () => void;
  /**
   * Shut the microphone for a turn, leaving the exchange running so his reply reopens it.
   *
   * The microphone is now held open across pauses, so something has to shut it when an
   * answer goes — otherwise he transcribes his own reply and answers his own question.
   * Sending is that something, whether the answer was spoken or typed, which is why this
   * is on the interface rather than hidden inside the recogniser's own callback.
   */
  pause: () => void;
}

export function useTalk(
  line: string,
  /** What was heard, and whether the exchange should send it rather than hold it. */
  onHeard: (text: string, andSend: boolean) => void,
): Talk {
  const [state, setState] = useState<TalkState>(() => openTalk(detectSupport(), remembered()));
  const spoken = useRef<string | null>(null);
  const recogniser = useRef<{ stop: () => void; abort: () => void } | null>(null);
  /** The deadline on his finishing, when Chromium does not report it. */
  const watchdog = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Held in a ref as well as in state so the recogniser's callbacks, which are created once,
  // always reach the current handler rather than the one captured when it started.
  const heard = useRef(onHeard);
  heard.current = onHeard;
  // The recogniser's callbacks close over the state they were built with. Decisions that
  // depend on the live state read it through here instead.
  const live = useRef(state);
  live.current = state;

  const hush = useCallback(() => {
    try {
      window.speechSynthesis?.cancel();
    } catch {
      // Nothing to cancel, or no synthesis at all.
    }
  }, []);

  /*
   * Speaking. Chunked, because long utterances are cut off mid-word by some engines.
   *
   * The microphone reopens when he stops talking and not before — an open one transcribes
   * him and answers his own question — so his finishing is the cue the whole exchange
   * turns on. And in Chromium that cue is not reliable: `onend` does not fire for an
   * utterance the engine has garbage-collected, for a paused engine, or when autoplay
   * policy refuses the audio outright. When it does not fire, the microphone stays shut
   * for good and the button sits on "In conversation" forever, which is the same symptom
   * as never having opened and was found exactly that way.
   *
   * So the cue has a deadline. `speechWatchdogMs` is what `useVoice.ts` used for this and
   * is already tested; what is new is only that this path now uses it too.
   */
  useEffect(() => {
    const say = toSpeak(state, line, spoken.current);
    if (say === null) return;
    spoken.current = typeof line === 'string' ? line.trim() : '';
    // Held across runs of this effect, not inside one. It depends on `state`, so it reruns
    // on every mic transition and would otherwise clear its own deadline on the way past —
    // leaving exactly the stuck microphone it is here to prevent.
    const finished = () => {
      if (watchdog.current) clearTimeout(watchdog.current);
      watchdog.current = null;
      setState(reopenMic);
    };
    try {
      const synth = window.speechSynthesis;
      if (!synth) return;
      synth.cancel();
      const voice = pickVoice((synth.getVoices?.() ?? []) as unknown as VoiceLike[], SPEECH_LANG);
      const chunks = chunkForSpeech(say);
      chunks.forEach((chunk, index) => {
        const utterance = new SpeechSynthesisUtterance(chunk);
        utterance.lang = SPEECH_LANG;
        utterance.rate = SPEECH_RATE;
        utterance.pitch = SPEECH_PITCH;
        if (voice) utterance.voice = voice as unknown as SpeechSynthesisVoice;
        if (index === chunks.length - 1) {
          utterance.onend = finished;
          // An utterance that failed is one that has finished. Waiting out the watchdog
          // after an error the engine already reported is dead air for no reason.
          utterance.onerror = finished;
        }
        synth.speak(utterance);
      });
      if (watchdog.current) clearTimeout(watchdog.current);
      watchdog.current = setTimeout(finished, speechWatchdogMs(say, SPEECH_RATE));
    } catch {
      // A voice that fails is not a conversation that fails; the line is on screen and
      // the microphone must still come back, or the failure is permanent.
      finished();
    }
  }, [line, state]);

  /*
   * The same turn-taking when he is not speaking. With the voice off there is no utterance
   * to end, so the exchange would stall after one answer waiting for a cue that never comes.
   */
  useEffect(() => {
    if (state.speaks || !(typeof line === 'string' && line.trim())) return;
    setState(reopenMic);
  }, [line, state.speaks]);

  /*
   * Listening. Opened only by a press, and then held open until something ends it.
   *
   * The version this replaces ran one recogniser per utterance with `continuous` off and
   * treated every error as the end of the exchange. Both are wrong in the same direction,
   * and together they made the microphone close almost immediately, every time:
   *
   *  - Chromium raises `no-speech` after a few seconds of quiet, so pausing to think
   *    before answering ended the exchange before a word was said.
   *  - A recogniser that is not continuous ends at the first pause inside a sentence, so
   *    a thought with a comma in it was cut in half and the second half went nowhere.
   *
   * So: one continuous recogniser, restarted when it ends itself, silence tolerated up to
   * a cap, and only the errors that mean the microphone cannot run end anything. What is
   * heard settles for `SETTLE_MS` before it is handed on, so a pause mid-sentence joins
   * the clauses instead of sending the first one.
   */
  useEffect(() => {
    if (state.mic !== 'listening') {
      recogniser.current?.abort();
      recogniser.current = null;
      return;
    }
    const w = window as unknown as Record<string, unknown>;
    const Recogniser = (w.SpeechRecognition ?? w.webkitSpeechRecognition) as
      | (new () => {
          lang: string;
          continuous: boolean;
          interimResults: boolean;
          onresult:
            | ((e: {
                resultIndex?: number;
                results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal?: boolean }>;
              }) => void)
            | null;
          onerror: ((e: { error?: string }) => void) | null;
          onend: (() => void) | null;
          start: () => void;
          stop: () => void;
          abort: () => void;
        })
      | undefined;
    if (!Recogniser) return;

    // Owned by this run of the effect. Once it is torn down its recogniser's callbacks are
    // a dead object's opinions about a microphone that is already shut, and acting on one
    // is how a closed microphone reopens itself.
    let dead = false;
    let restartTimer: ReturnType<typeof setTimeout> | null = null;
    let settleTimer: ReturnType<typeof setTimeout> | null = null;
    let silentRestarts = 0;
    let pendingText = '';

    const clear = () => {
      if (restartTimer) clearTimeout(restartTimer);
      if (settleTimer) clearTimeout(settleTimer);
      restartTimer = null;
      settleTimer = null;
    };

    /** Hand on what has settled, and shut the microphone if it is going out as an answer. */
    const handOn = () => {
      settleTimer = null;
      const text = pendingText.trim();
      pendingText = '';
      if (dead || !text) return;
      // Sent when it is words, held in the composer when a figure is in it. The API
      // mishears numbers, and a figure nobody read before it was sent is the thing this
      // project exists to prevent.
      const andSend = toSend(live.current, text) === 'send';
      if (andSend) {
        // Shut before the answer goes, not after his reply arrives: an open microphone
        // during his turn transcribes him and answers his own question.
        dead = true;
        clear();
        recogniser.current?.abort();
        recogniser.current = null;
        setState(closeMic);
      }
      heard.current(text, andSend);
    };

    const build = () => {
      const it = new Recogniser();
      it.lang = SPEECH_LANG;
      it.continuous = true;
      it.interimResults = false;
      it.onresult = (event) => {
        if (dead) return;
        // Only what is new. A continuous session's `results` holds everything it has heard
        // since it started, so re-reading the whole array resends the conversation.
        const from = typeof event.resultIndex === 'number' ? event.resultIndex : 0;
        let said = '';
        for (let i = from; i < event.results.length; i += 1) {
          said += `${event.results[i]?.[0]?.transcript ?? ''} `;
        }
        said = said.trim();
        if (!said) return;
        // It produced a result, so it is working, whatever it did before.
        silentRestarts = 0;
        pendingText = pendingText ? `${pendingText} ${said}` : said;
        if (settleTimer) clearTimeout(settleTimer);
        settleTimer = setTimeout(handOn, SETTLE_MS);
      };
      it.onerror = (event) => {
        if (dead) return;
        // Silence and a recogniser we stopped ourselves are ordinary; `onend` follows and
        // puts it back. Anything else means the microphone cannot run, and is said.
        if (micFault(event?.error) === 'ignore') return;
        dead = true;
        clear();
        setState((s) => faultedFlow(s, event?.error));
      };
      it.onend = () => {
        if (dead) return;
        if (resumesAfterEnd(live.current, silentRestarts)) {
          const delay = restartDelayMs(silentRestarts);
          silentRestarts += 1;
          if (restartTimer) clearTimeout(restartTimer);
          restartTimer = setTimeout(() => {
            restartTimer = null;
            if (!dead) build();
          }, delay);
          return;
        }
        dead = true;
        clear();
        // Anything pending is still the person's words, so it goes to the composer rather
        // than being dropped along with the session.
        if (pendingText.trim()) heard.current(pendingText.trim(), false);
        pendingText = '';
        // Two ways to get here. The exchange is over — a press, a departure — and the
        // microphone simply follows it shut; or it is still running and the recogniser has
        // ended this many times with nothing heard, which is a microphone that is not
        // working and is worth saying rather than leaving as an unexplained stop.
        setState((s) => (s.flowing ? gaveUp(s) : closeMic(s)));
      };
      recogniser.current = it;
      try {
        it.start();
      } catch {
        dead = true;
        clear();
        setState(endFlow);
      }
    };

    build();
    return () => {
      dead = true;
      clear();
      recogniser.current?.abort();
      recogniser.current = null;
    };
  }, [state.mic]);

  /* Whatever happens, neither the microphone nor a pending deadline outlives the screen. */
  useEffect(
    () => () => {
      recogniser.current?.abort();
      if (watchdog.current) clearTimeout(watchdog.current);
      watchdog.current = null;
    },
    [],
  );

  const toggleSpeaking = useCallback(() => {
    setState((s) => {
      const next = toggleSpeech(s);
      if (!next.speaks) hush();
      try {
        window.localStorage.setItem(REMEMBER, String(next.speaks));
      } catch {
        // Not remembering is survivable; refusing to turn it off would not be.
      }
      return next;
    });
  }, [hush]);

  const toggleListening = useCallback(() => {
    // Opening the microphone is an interruption: he stops talking.
    hush();
    setState(toggleMic);
  }, [hush]);

  const pause = useCallback(() => setState(closeMic), []);

  return { ...state, toggleSpeaking, toggleListening, hush, pause };
}
