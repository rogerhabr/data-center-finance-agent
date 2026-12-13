import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  SETTLE_MS,
  SPEECH_LANG,
  SPEECH_PITCH,
  SPEECH_RATE,
  chunkForSpeech,
  detectSupport,
  forSpeech,
  pickVoice,
  restartDelayMs,
  speechWatchdogMs,
  type VoiceLike,
} from './speech.js';
import {
  beginFlow,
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
import { closeQueue, drained, openQueue, queued, spokeOne, type SpeakQueue } from './speakQueue.js';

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
 * corrects for that, and nothing should. Inside an exchange everything heard is sent, and
 * the guard against a misheard figure is in the conversation rather than in the microphone:
 * Rodge reads each figure back in the turn he records it, so a mishearing is caught by ear
 * and corrected by speaking. `toSend` makes that call, not this file.
 *
 * **Two screens, one microphone.** The intake conversation hands over Rodge's current line
 * as a prop and this says it; the Rodge panel's replies arrive from a parser, a workbook
 * and a model call, so it calls `say` instead. Before that existed the panel ran its own
 * recogniser with a wake word and a thirty-second idle close — which is why fixing this
 * one four times over never changed what the panel did.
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
  /** Whether he is mid-sentence. For showing; nothing decides anything from it. */
  talking: boolean;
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
  /**
   * Say a line now, rather than handing one over to be said.
   *
   * For a conversation whose replies arrive asynchronously and cannot be held in a prop.
   * Reopens the microphone when he finishes, exactly as the declarative route does, so
   * both routes take turns the same way. Nothing to say reopens it immediately.
   */
  say: (text: string) => void;
  /**
   * An answer that arrives a sentence at a time. `open` before the first sentence, `add`
   * each one as it arrives, `close` once nothing more is coming, whatever the reason. The
   * microphone reopens when the answer is closed and the last sentence has been spoken.
   */
  stream: { open: () => void; add: (sentence: string) => void; close: () => void };
  /** A turn that ended without a word: the microphone comes back anyway. */
  settle: () => void;
  /**
   * End the exchange and shut the microphone, whatever state it is in.
   *
   * Distinct from `toggleListening` because a toggle is only safe when you know what it is
   * toggling: called to shut a microphone that happened to be shut already, it opens one.
   * The panel closing on "I'm done" is exactly that case.
   */
  stop: () => void;
  /**
   * Begin an exchange on his turn, for a screen that is a conversation from the moment it
   * opens. The microphone opens when his first line ends, not before. Idempotent.
   */
  begin: () => void;
}

export function useTalk(
  line: string,
  /** What was heard, and whether the exchange should send it rather than hold it. */
  onHeard: (text: string, andSend: boolean) => void,
): Talk {
  const [state, setState] = useState<TalkState>(() => openTalk(detectSupport(), remembered()));
  /**
   * Whether he is mid-sentence right now.
   *
   * Not in `TalkState`, because nothing in `talk.ts` decides anything from it: it is an
   * observation about the speech engine, for a screen that wants to show he is talking.
   * The corner mark is the reason it exists — a mark that cannot distinguish "speaking"
   * from "waiting" is the one thing it is on screen to do.
   */
  const [talking, setTalking] = useState(false);
  const spoken = useRef<string | null>(null);
  /**
   * The voice list, kept from the event rather than asked for when it is needed.
   *
   * `speechSynthesis.getVoices()` returns an empty array on the first call in Chromium and
   * fills in later, announcing it with `voiceschanged`. Reading it at the moment of
   * speaking therefore gets nothing on the first utterance and often on every utterance,
   * `pickVoice` returns null, and the browser speaks in its own default — which is the flat
   * robotic one this project went to some trouble to avoid.
   *
   * `useVoice` kept the list from the event and chose from it. `useTalk` was written from
   * `useVoice` and did not, so every line Rodge has spoken since the conversation was
   * rebuilt has been in the default voice. Nothing failed, which is why it went unnoticed:
   * a voice that is merely wrong sounds like a voice.
   */
  const voices = useRef<readonly VoiceLike[]>([]);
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

  /* Taken at mount and kept current, so the first utterance has a voice to choose from. */
  useEffect(() => {
    const synth = window.speechSynthesis;
    if (!synth) return;
    const take = () => {
      const list = (synth.getVoices?.() ?? []) as unknown as VoiceLike[];
      // Only ever replaced by a longer list. Chromium empties it again on some
      // navigations, and a list that can be lost is one the next utterance speaks without.
      if (list.length >= voices.current.length) voices.current = list;
    };
    take();
    synth.addEventListener?.('voiceschanged', take);
    return () => synth.removeEventListener?.('voiceschanged', take);
  }, []);

  const hush = useCallback(() => {
    try {
      window.speechSynthesis?.cancel();
    } catch {
      // Nothing to cancel, or no synthesis at all.
    }
  }, []);

  /*
   * Saying one line out loud, and reopening the microphone when he is done.
   *
   * Chunked, because long utterances are cut off mid-word by some engines.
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
  const utter = useCallback((say: string) => {
    // Held in a ref across calls, not inside one: the declarative effect below depends on
    // `state` and reruns on every mic transition, and a deadline scoped to one run would
    // clear its own on the way past — leaving exactly the stuck microphone it prevents.
    const finished = () => {
      if (watchdog.current) clearTimeout(watchdog.current);
      watchdog.current = null;
      setTalking(false);
      setState(reopenMic);
    };
    try {
      const synth = window.speechSynthesis;
      // No synthesis at all. He has finished by definition, and the microphone must come
      // back regardless, or a browser that cannot speak is one the exchange stalls on.
      if (!synth) {
        finished();
        return;
      }
      synth.cancel();
      const voice = pickVoice(voices.current, SPEECH_LANG);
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
      setTalking(true);
      if (watchdog.current) clearTimeout(watchdog.current);
      watchdog.current = setTimeout(finished, speechWatchdogMs(say, SPEECH_RATE));
    } catch {
      // A voice that fails is not a conversation that fails; the line is on screen and
      // the microphone must still come back, or the failure is permanent.
      finished();
    }
  }, []);

  /*
   * The declarative route: a screen that holds Rodge's current line hands it over and this
   * says it once. `toSpeak` refuses a repeat, which is what makes a re-render harmless.
   */
  useEffect(() => {
    const say = toSpeak(state, line, spoken.current);
    if (say === null) return;
    spoken.current = typeof line === 'string' ? line.trim() : '';
    utter(say);
  }, [line, state, utter]);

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
      // Sent inside an exchange, and only inside one: a single press to dictate is not
      // permission to answer on somebody's behalf. The figure guard is the read-back in
      // the reply, not a hold here.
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

  /*
   * The imperative route, for a conversation whose replies arrive rather than being held.
   *
   * The intake screen owns Rodge's current line and hands it over as a prop, and the
   * effect above says it. The Rodge panel does not work that way: its replies come from a
   * parser, a workbook index and a model call, each landing whenever it lands, and the
   * hook that drives them has always spoken by calling a function. Giving it one here is
   * what let that panel join this loop instead of keeping a second microphone of its own —
   * which is the defect this change exists to remove.
   *
   * Nothing to say still reopens the microphone. A turn that spoke nothing is still a turn
   * that ended, and the alternative is an exchange that stalls on silence.
   */
  const say = useCallback(
    (text: string) => {
      const said = typeof text === 'string' ? text.trim() : '';
      spoken.current = said || spoken.current;
      if (!said || !live.current.speaks) {
        setState(reopenMic);
        return;
      }
      utter(forSpeech(said));
    },
    [utter],
  );

  /** His turn ended without a word. The microphone comes back; the mark stops thinking. */
  const queue = useRef<SpeakQueue>(closeQueue(openQueue()));
  const queuedText = useRef('');
  // Which answer an utterance belongs to. Cancelling the last answer fires its utterances'
  // error handlers after the next answer has opened; they must not count against it.
  const generation = useRef(0);
  const finishStream = useCallback(() => {
    if (!drained(queue.current)) return;
    if (watchdog.current) clearTimeout(watchdog.current);
    watchdog.current = null;
    setTalking(false);
    setState(reopenMic);
  }, []);

  const streamOpen = useCallback(() => {
    hush();
    generation.current += 1;
    queue.current = openQueue();
    queuedText.current = '';
  }, [hush]);

  const streamAdd = useCallback(
    (sentence: string) => {
      const text = typeof sentence === 'string' ? forSpeech(sentence.trim()) : '';
      spoken.current = sentence;
      if (!text || !live.current.speaks || queue.current.closed) return;
      const synth = window.speechSynthesis;
      if (!synth) return;
      const voice = pickVoice(voices.current, SPEECH_LANG);
      const mine = generation.current;
      try {
        for (const chunk of chunkForSpeech(text)) {
          const utterance = new SpeechSynthesisUtterance(chunk);
          utterance.lang = SPEECH_LANG;
          utterance.rate = SPEECH_RATE;
          utterance.pitch = SPEECH_PITCH;
          if (voice) utterance.voice = voice as unknown as SpeechSynthesisVoice;
          let counted = true;
          const done = () => {
            if (!counted || mine !== generation.current) return;
            counted = false;
            queue.current = spokeOne(queue.current);
            finishStream();
          };
          utterance.onend = done;
          utterance.onerror = done;
          queue.current = queued(queue.current);
          synth.speak(utterance);
        }
      } catch {
        return;
      }
      setTalking(true);
      // One watchdog for everything queued so far: a synthesiser that never reports the
      // end of an utterance must not hold the microphone shut for good.
      queuedText.current = `${queuedText.current} ${text}`;
      if (watchdog.current) clearTimeout(watchdog.current);
      watchdog.current = setTimeout(() => {
        queue.current = { ...queue.current, pending: 0 };
        finishStream();
      }, speechWatchdogMs(queuedText.current, SPEECH_RATE));
    },
    [finishStream],
  );

  const streamClose = useCallback(() => {
    queue.current = closeQueue(queue.current);
    finishStream();
  }, [finishStream]);

  const stream = useMemo(() => ({ open: streamOpen, add: streamAdd, close: streamClose }), [streamOpen, streamAdd, streamClose]);

  const settle = useCallback(() => {
    setTalking(false);
    setState(reopenMic);
  }, []);

  const stop = useCallback(() => setState(endFlow), []);

  const begin = useCallback(() => setState(beginFlow), []);

  return { ...state, talking, toggleSpeaking, toggleListening, hush, pause, say, stream, settle, stop, begin };
}
