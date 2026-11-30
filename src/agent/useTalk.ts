import { useCallback, useEffect, useRef, useState } from 'react';
import { SPEECH_LANG, SPEECH_PITCH, SPEECH_RATE, chunkForSpeech, pickVoice, type VoiceLike } from './speech.js';
import { detectSupport } from './useVoice.js';
import {
  closeMic,
  endFlow,
  openTalk,
  reopenMic,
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
}

export function useTalk(
  line: string,
  /** What was heard, and whether the exchange should send it rather than hold it. */
  onHeard: (text: string, andSend: boolean) => void,
): Talk {
  const [state, setState] = useState<TalkState>(() => openTalk(detectSupport(), remembered()));
  const spoken = useRef<string | null>(null);
  const recogniser = useRef<{ stop: () => void; abort: () => void } | null>(null);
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

  /* Speaking. Chunked, because long utterances are cut off mid-word by some engines. */
  useEffect(() => {
    const say = toSpeak(state, line, spoken.current);
    if (say === null) return;
    spoken.current = line.trim();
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
        // The microphone reopens when he stops talking, never before: an open one would
        // transcribe him and answer his own question.
        if (index === chunks.length - 1) utterance.onend = () => setState(reopenMic);
        synth.speak(utterance);
      });
    } catch {
      // A voice that fails is not a conversation that fails; the line is on screen.
    }
  }, [line, state]);

  /*
   * The same turn-taking when he is not speaking. With the voice off there is no utterance
   * to end, so the exchange would stall after one answer waiting for a cue that never comes.
   */
  useEffect(() => {
    if (state.speaks || !line.trim()) return;
    setState(reopenMic);
  }, [line, state.speaks]);

  /* Listening. Opened only by a press, and shut by anything that ends the moment. */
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
          onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
          onerror: (() => void) | null;
          onend: (() => void) | null;
          start: () => void;
          stop: () => void;
          abort: () => void;
        })
      | undefined;
    if (!Recogniser) return;

    const it = new Recogniser();
    it.lang = SPEECH_LANG;
    it.continuous = false;
    it.interimResults = false;
    it.onresult = (event) => {
      const text = Array.from({ length: event.results.length }, (_, i) => event.results[i]?.[0]?.transcript ?? '')
        .join(' ')
        .trim();
      // Sent when it is words, held in the composer when a figure is in it. The API
      // mishears numbers, and a figure nobody read before it was sent is the thing this
      // project exists to prevent.
      if (text) heard.current(text, toSend(live.current, text) === 'send');
    };
    // A failure ends the exchange: reopening over a recogniser that just broke is how a
    // microphone runs away, and a button still showing "listening" over a dead one is a lie
    // about privacy. A clean finish only shuts the microphone — his reply reopens it.
    it.onerror = () => setState(endFlow);
    it.onend = () => setState(closeMic);
    recogniser.current = it;
    try {
      it.start();
    } catch {
      setState(endFlow);
    }
    return () => {
      it.abort();
      recogniser.current = null;
    };
  }, [state.mic]);

  /* Whatever happens, the microphone does not outlive the screen. */
  useEffect(() => () => recogniser.current?.abort(), []);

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

  return { ...state, toggleSpeaking, toggleListening, hush };
}
