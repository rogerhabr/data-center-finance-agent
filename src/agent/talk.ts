import { forSpeech } from './speech.js';

/**
 * Whether Rodge speaks, and whether he is listening.
 *
 * The decisions only. The Web Speech API has no headless implementation, so everything that
 * can be reasoned about lives here and is tested without a browser; `useTalk.ts` is the
 * binding and holds no judgement of its own. That split is the one `voice.ts` and
 * `useVoice.ts` already keep, and it is why the last screen's logic being inside the
 * component was worth noting as a defect rather than a shortcut.
 *
 * This is push to talk. The panel this replaces listened for a wake word and held a session
 * open through phases — armed, engaged, idle-closing — which is a hands-free model for
 * somebody across the room. A person at a keyboard, mid-sentence about their own project,
 * wants a button that listens while they hold it and stops when they are done, and wants to
 * be certain the microphone is shut the rest of the time.
 */

export type MicState =
  /** The browser cannot transcribe. The button is not shown. */
  | 'unavailable'
  /** Shut. */
  | 'idle'
  /** Open and transcribing. */
  | 'listening';

export interface TalkState {
  /** Whether Rodge reads his lines out loud. The person's choice, remembered. */
  speaks: boolean;
  mic: MicState;
  /** What the browser cannot do, in words, or null when it can do both. */
  note: string | null;
}

export interface Support {
  canListen: boolean;
  canSpeak: boolean;
  note: string | null;
}

/**
 * The state a screen opens in.
 *
 * Speech follows the person's remembered preference and defaults ON, because this is the
 * voice half of a conversation and a feature that must be discovered before it exists is
 * one most people never find. The microphone defaults SHUT and is never opened by anything
 * but a press: a tool holding somebody's commercial figures does not open a microphone on
 * its own, and Chromium's recogniser streams the audio off the device to transcribe it.
 */
export function openTalk(support: Support, remembered: boolean | null): TalkState {
  return {
    speaks: support.canSpeak && (remembered ?? true),
    mic: support.canListen ? 'idle' : 'unavailable',
    note: support.note,
  };
}

/** What a press of the speaker control does. */
export function toggleSpeech(state: TalkState): TalkState {
  return { ...state, speaks: !state.speaks };
}

/** What a press of the microphone does. Never opens one that is not available. */
export function toggleMic(state: TalkState): TalkState {
  if (state.mic === 'unavailable') return state;
  return { ...state, mic: state.mic === 'listening' ? 'idle' : 'listening' };
}

/**
 * The one thing that must hold however the rest behaves: the microphone is shut whenever
 * the screen is not actively listening on purpose.
 *
 * Called when a turn is sent, when the screen goes away, and when a turn comes back. An open
 * microphone that outlives the moment somebody opened it is the failure worth engineering
 * against, and it is not one a person can see.
 */
export function closeMic(state: TalkState): TalkState {
  return state.mic === 'listening' ? { ...state, mic: 'idle' } : state;
}

/**
 * What to say out loud for a line, or null for nothing.
 *
 * Null when speech is off, when there is nothing to say, and — the one worth stating —
 * when the line is the same one already spoken. A refusal leaves Rodge's question on
 * screen unchanged, and a render that re-spoke it would have him repeat himself at the
 * person who just failed to answer it.
 */
export function toSpeak(state: TalkState, line: string, lastSpoken: string | null): string | null {
  if (!state.speaks) return null;
  const text = line.trim();
  if (!text || text === lastSpoken) return null;
  return forSpeech(text);
}

/**
 * Whether an interruption should stop him mid-sentence.
 *
 * It should, every time. Somebody who starts typing or opens the microphone while Rodge is
 * still talking has decided they have heard enough, and a voice that talks over that is the
 * single most irritating thing a speaking interface does.
 */
export const INTERRUPTS: readonly string[] = ['typed', 'sent', 'mic-opened', 'left'];

export function stopsSpeech(event: string): boolean {
  return INTERRUPTS.includes(event);
}
