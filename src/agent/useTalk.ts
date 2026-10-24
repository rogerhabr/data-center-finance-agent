import { useCallback, useEffect, useRef, useState } from 'react';
import { SPEECH_LANG, SPEECH_PITCH, SPEECH_RATE, chunkForSpeech, pickVoice, type VoiceLike } from './speech.js';
import { detectSupport } from './useVoice.js';
import { closeMic, openTalk, toSpeak, toggleMic, toggleSpeech, type TalkState } from './talk.js';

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
 * corrects for that, and nothing should: a transcript lands in the composer for the person
 * to read and correct before it is sent, rather than being sent on their behalf.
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

export function useTalk(line: string, onHeard: (text: string) => void): Talk {
  const [state, setState] = useState<TalkState>(() => openTalk(detectSupport(), remembered()));
  const spoken = useRef<string | null>(null);
  const recogniser = useRef<{ stop: () => void; abort: () => void } | null>(null);
  // Held in a ref as well as in state so the recogniser's callbacks, which are created once,
  // always reach the current handler rather than the one captured when it started.
  const heard = useRef(onHeard);
  heard.current = onHeard;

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
      for (const chunk of chunkForSpeech(say)) {
        const utterance = new SpeechSynthesisUtterance(chunk);
        utterance.lang = SPEECH_LANG;
        utterance.rate = SPEECH_RATE;
        utterance.pitch = SPEECH_PITCH;
        if (voice) utterance.voice = voice as unknown as SpeechSynthesisVoice;
        synth.speak(utterance);
      }
    } catch {
      // A voice that fails is not a conversation that fails; the line is on screen.
    }
  }, [line, state]);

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
      // Into the composer, never straight out as an answer: this API mishears numbers, and
      // a figure nobody read before it was sent is the thing this project exists to prevent.
      if (text) heard.current(text);
    };
    // A failure and a finish are the same outcome here — the microphone is shut either way,
    // and a button still showing "listening" over a dead recogniser is a lie about privacy.
    it.onerror = () => setState(closeMic);
    it.onend = () => setState(closeMic);
    recogniser.current = it;
    try {
      it.start();
    } catch {
      setState(closeMic);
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
