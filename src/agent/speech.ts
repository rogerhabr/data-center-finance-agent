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
 * **Barge-in matters more than it sounds.** A surface you cannot interrupt is one you wait
 * for, and waiting is the thing a voice front door is supposed to remove. Saying anything new
 * cancels what is being spoken.
 *
 * **Where the audio goes.** Chrome and Edge both send microphone audio to a vendor service to
 * transcribe it; neither has an on-device mode. That is a disclosure the surface has to make
 * rather than a detail to bury here, and it is why nothing in this app requires voice — the
 * text composer stays equal and the microphone is off until it is asked for.
 */

/** The constructor is not in TypeScript's DOM lib, though the result types are. */
interface Recognition extends EventTarget {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  maxAlternatives: number;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((event: { resultIndex: number; results: SpeechRecognitionResultList }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  onstart: (() => void) | null;
  onspeechstart: (() => void) | null;
  onspeechend: (() => void) | null;
}

type RecognitionCtor = new () => Recognition;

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

export interface VoiceHandlers {
  /** A finished utterance. The only thing that should ever be acted on. */
  onHeard: (utterance: string) => void;
  /** The running guess, for showing the reader what is being heard before it commits. */
  onHearing?: (partial: string) => void;
  onState?: (state: VoiceState) => void;
  /** Said to the reader, so a dead microphone is never silent failure. */
  onTrouble?: (message: string) => void;
}

export interface VoiceChannel {
  readonly support: VoiceSupport;
  listening: () => boolean;
  listen: () => void;
  hush: () => void;
  /** Queue a sentence. Cancels nothing; call `silence` first to interrupt. */
  say: (text: string) => void;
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

export function createVoice(handlers: VoiceHandlers, lang = 'en-GB'): VoiceChannel {
  const support = voiceSupport();
  const Ctor = recognitionCtor();

  /* What the reader has asked for, as against what the API is doing this instant. */
  let wanted = false;
  let speaking = false;
  let hearing = false;
  let disposed = false;
  let recognition: Recognition | null = null;

  const announce = (state: VoiceState) => handlers.onState?.(state);

  const settle = () => {
    if (disposed) return;
    if (speaking) return announce('speaking');
    if (!wanted) return announce('idle');
    announce(hearing ? 'listening' : 'armed');
  };

  const build = (): Recognition | null => {
    if (!Ctor) return null;
    const next = new Ctor();
    next.continuous = true;
    next.interimResults = true;
    next.maxAlternatives = 1;
    next.lang = lang;

    next.onresult = (event) => {
      let partial = '';
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const result = event.results[i];
        const said = result[0]?.transcript ?? '';
        if (result.isFinal) {
          const utterance = said.trim();
          if (utterance) handlers.onHeard(utterance);
        } else {
          partial += said;
        }
      }
      handlers.onHearing?.(partial.trim());
    };

    /* Words have started arriving: this is the state the stylesheet calls `listen`. */
    next.onspeechstart = () => {
      hearing = true;
      settle();
    };
    next.onspeechend = () => {
      hearing = false;
      settle();
    };

    next.onerror = (event) => {
      if (BENIGN.has(event.error)) return;
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') wanted = false;
      handlers.onTrouble?.(TROUBLE[event.error] ?? `The microphone stopped: ${event.error}.`);
      settle();
    };

    /*
     * Chrome ends a continuous session on its own after a stretch of quiet. Restarting is
     * what "continuous" has to mean here, and it is guarded on `wanted` so a stop asked for
     * by the reader — or by ducking — is not immediately undone.
     */
    next.onend = () => {
      hearing = false;
      if (disposed || speaking || !wanted) {
        settle();
        return;
      }
      try {
        next.start();
      } catch {
        wanted = false;
        settle();
      }
    };

    return next;
  };

  const startListening = () => {
    if (disposed || !wanted || speaking) return;
    recognition ??= build();
    if (!recognition) return;
    try {
      recognition.start();
    } catch {
      /* Already running: the API throws rather than no-op, and that is the state we wanted. */
    }
    settle();
  };

  const say = (text: string) => {
    if (disposed || !support.speak || !text.trim()) return;
    speaking = true;
    hearing = false;
    /* Stop, not pause: a running session would transcribe the next sentence as an answer. */
    recognition?.stop();
    announce('speaking');

    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = lang;
    utterance.rate = 1.05;
    /*
     * Region is a preference, language is the requirement.
     *
     * A Windows machine commonly ships en-US voices and nothing else, so matching the full
     * tag finds nothing and silently leaves the browser to choose — which is the right
     * outcome but reached by accident. Asked for properly: the exact region if it is here,
     * otherwise any voice of the same language, otherwise the default.
     */
    const family = lang.split('-')[0];
    const voices = window.speechSynthesis.getVoices();
    const voice = voices.find((v) => v.lang === lang) ?? voices.find((v) => v.lang.startsWith(family));
    if (voice) utterance.voice = voice;

    const done = () => {
      /* Only the last sentence in the queue hands the microphone back. */
      if (window.speechSynthesis.speaking || window.speechSynthesis.pending) return;
      speaking = false;
      if (wanted) startListening();
      else settle();
    };
    utterance.onend = done;
    utterance.onerror = done;

    window.speechSynthesis.speak(utterance);
  };

  return {
    support,
    listening: () => wanted,
    listen: () => {
      wanted = true;
      startListening();
    },
    hush: () => {
      wanted = false;
      hearing = false;
      recognition?.stop();
      settle();
    },
    say,
    silence: () => {
      if (!support.speak) return;
      window.speechSynthesis.cancel();
      speaking = false;
      settle();
    },
    dispose: () => {
      disposed = true;
      wanted = false;
      recognition?.abort();
      recognition = null;
      if (support.speak) window.speechSynthesis.cancel();
    },
  };
}
