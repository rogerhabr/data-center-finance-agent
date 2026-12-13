import { MAX_RESTARTS_WITHOUT_RESULT, forSpeech } from './speech.js';

/**
 * Whether Rodge speaks, and whether he is listening.
 *
 * The decisions only. The Web Speech API has no headless implementation, so everything that
 * can be reasoned about lives here and is tested without a browser; `useTalk.ts` is the
 * binding and holds no judgement of its own. That split is the one `voice.ts` and
 * `useVoice.ts` already keep, and it is why the last screen's logic being inside the
 * component was worth noting as a defect rather than a shortcut.
 *
 * This is push to talk, and then it takes turns. The panel this replaces listened for a wake
 * word and held a session open through phases — armed, engaged, idle-closing — which is a
 * hands-free model for somebody across the room. A person at a keyboard still wants to open
 * the microphone deliberately, and to be certain it is shut the rest of the time.
 *
 * But pressing it again for every single answer is not a conversation, and that is what the
 * first version of this asked for. So one press starts an exchange: the microphone shuts
 * while Rodge talks — otherwise he transcribes himself — and reopens when he is done, until
 * the person stops it, leaves, or something fails. `flowing` is that exchange, and it is
 * never begun by anything but a press.
 *
 * What is heard still does not go straight out as an answer whenever a figure is in it.
 * Chromium mishears numbers — forty and fourteen routinely — and a figure nobody read before
 * it was sent is the thing this project exists to prevent. Words are sent; numbers wait to be
 * looked at. That split is the whole of `toSend`.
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
  /**
   * Why the microphone stopped, when it stopped for a reason worth saying, or null.
   *
   * Separate from `note`, which is what this browser cannot do and is true all session.
   * This is what just went wrong and is cleared by the next press. A refused microphone
   * used to put the button silently back to "Speak", which is indistinguishable from the
   * feature not existing — and is what it was mistaken for.
   */
  fault: string | null;
  /**
   * Whether an exchange is running — the microphone reopens itself after each of his
   * lines. Begun only by a press, ended by a press, a departure or a failure. A shut
   * microphone with `flowing` still true is the ordinary state while he is talking.
   */
  flowing: boolean;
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
    // Never remembered, unlike speech. A preference that silently reopens a microphone on a
    // later visit is the thing a person cannot see, and the one worth refusing to build.
    flowing: false,
    note: support.note,
    fault: null,
  };
}

/** What a press of the speaker control does. */
export function toggleSpeech(state: TalkState): TalkState {
  return { ...state, speaks: !state.speaks };
}

/**
 * What a press of the microphone does. Never opens one that is not available.
 *
 * A press is the only thing that begins an exchange, and a press while it is running ends
 * it — somebody reaching for the button mid-conversation is stopping, not pausing.
 */
export function toggleMic(state: TalkState): TalkState {
  if (state.mic === 'unavailable') return state;
  // A press during an exchange stops it, whether or not the microphone happens to be open
  // at that instant. Between turns it is shut while he talks, and somebody reaching for the
  // button then means stop — not "open it again a moment early".
  if (state.flowing) return endFlow(state);
  // Whatever went wrong last time is now last time's business. Leaving it up beside a live
  // microphone would be a warning about a state the screen is no longer in.
  return { ...state, mic: 'listening', flowing: true, fault: null };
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
 * Begin an exchange on HIS turn, without opening the microphone yet.
 *
 * For a screen whose whole purpose is a conversation, reached by pressing a button that
 * says so. "Build it with Rodge" is the press: asking somebody to press a second one,
 * labelled "Speak", before anything they say is heard is the defect this answers — Rodge
 * asked his opening question and then waited, and a person who speaks into that gets no
 * response at all. Reported four times, each time as "it does not leave the mic open".
 *
 * The microphone stays SHUT here even so, because he is about to speak and an open one
 * transcribes him and answers his own question. `reopenMic` opens it the moment his
 * opening line ends, which is the same turn-taking every later answer uses — so there is
 * one rule for when the microphone opens, not two.
 *
 * Still never on a page load alone. This is reached only by a deliberate press on the
 * previous screen, and the browser's own permission prompt is the other half of that
 * consent. An exchange already running is left exactly as it is.
 */
export function beginFlow(state: TalkState): TalkState {
  if (state.mic === 'unavailable' || state.flowing) return state;
  return { ...state, flowing: true, mic: 'idle', fault: null };
}

/**
 * Shut the microphone and end the exchange with it.
 *
 * The difference from `closeMic` is the whole point of having both: shutting the microphone
 * between turns is normal and the exchange survives it, but a failure, a departure or a
 * press is a decision to stop, and reopening after one of those would be the runaway
 * microphone this design refuses.
 */
export function endFlow(state: TalkState): TalkState {
  return { ...closeMic(state), flowing: false };
}

/**
 * Whether the microphone should reopen now that he has finished a line.
 *
 * Only inside an exchange, only when the browser can listen, and never over a microphone
 * that is somehow already open.
 */
export function resumesListening(state: TalkState): boolean {
  return state.flowing && state.mic === 'idle';
}

export function reopenMic(state: TalkState): TalkState {
  return resumesListening(state) ? { ...state, mic: 'listening' } : state;
}

/**
 * What an error from the recogniser means for the exchange.
 *
 * This is the defect that made the conversation look like it did not exist. Every error
 * ended the exchange, and the commonest error by far is `no-speech`, which Chromium
 * raises after a few seconds of quiet — so pressing the button and pausing to think
 * before speaking put the button straight back to "Speak". A person doing that twice
 * concludes, correctly on the evidence, that nothing is listening.
 *
 *  - `ignore` — ordinary. Silence, or a recogniser we stopped ourselves. `onend` follows
 *    and the microphone is reopened; nothing is said about it because nothing happened.
 *  - `stop` — the microphone cannot run. Ending the exchange is right, and so is saying
 *    why, because every one of these has an action attached to it.
 */
export function micFault(error: string | undefined): 'ignore' | 'stop' {
  return error === 'no-speech' || error === 'aborted' ? 'ignore' : 'stop';
}

/** What to tell somebody whose microphone just stopped, in words they can act on. */
export function faultNote(error: string | undefined): string {
  if (error === 'not-allowed' || error === 'service-not-allowed') {
    return 'The browser blocked the microphone. Allow it for this site from the address bar, then press Speak again.';
  }
  if (error === 'audio-capture') {
    return 'No microphone was found. Check the device, then press Speak again.';
  }
  if (error === 'network') {
    return 'Transcription needs the network and could not reach it. Press Speak to try again, or type instead.';
  }
  return `The microphone stopped${error ? `: ${error}` : ''}. Press Speak to start again, or type instead.`;
}

/** End the exchange and say why. */
export function faultedFlow(state: TalkState, error: string | undefined): TalkState {
  return { ...endFlow(state), fault: faultNote(error) };
}

/**
 * Whether a recogniser that has just ended itself should be started again.
 *
 * A continuous recogniser ends on its own routinely — a long silence, Chromium's own
 * service timeout, a network blip — and inside an exchange none of those is the end of
 * anything. But restarting one that cannot run is a tight loop against a remote service,
 * so restarts with nothing heard in between are counted and capped. Anything heard at all
 * resets the count, because a recogniser that produced a result is working.
 */
export function resumesAfterEnd(state: TalkState, silentRestarts: number): boolean {
  return state.flowing && silentRestarts < MAX_RESTARTS_WITHOUT_RESULT;
}

/** Why the microphone gave up after a run of silence, said plainly. */
export const GAVE_UP_NOTE =
  'The microphone heard nothing for a while and has been closed. Press Speak to open it again.';

/** End the exchange after a run of silence, with that said rather than implied. */
export function gaveUp(state: TalkState): TalkState {
  return { ...endFlow(state), fault: GAVE_UP_NOTE };
}

/**
 * Words that carry a figure even with no digit in them.
 *
 * Deliberately broad. A false hold costs one keypress; a false send puts a number nobody
 * read into a commercial case, and the two are not comparable.
 */
const FIGURE_WORDS = [
  'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen',
  'nineteen', 'twenty', 'thirty', 'forty', 'fourty', 'fifty', 'sixty', 'seventy', 'eighty',
  'ninety', 'hundred', 'thousand', 'million', 'billion', 'half', 'quarter', 'dozen',
  'percent', 'per cent', 'point',
];

const FIGURE_PATTERN = new RegExp(`\\d|\\b(${FIGURE_WORDS.join('|')})\\b`, 'i');

/** Whether a transcript carries a figure, and so has to be read before it is sent. */
export function holdsFigure(text: string): boolean {
  return FIGURE_PATTERN.test(text);
}

/**
 * What to do with something heard.
 *
 * WHAT THIS USED TO DO, AND WHY IT STOPPED. Anything carrying a figure was held in the
 * composer for the person to read and press Send on. The recogniser confuses forty and
 * fourteen, and a figure nobody read before it was recorded is the thing this project
 * exists to prevent — so a conversation about megawatts stopped dead on almost every
 * turn, waiting for a keypress. Spoken out loud it is worse than typing, because you have
 * to stop talking, look down, and reach for a key to continue a sentence.
 *
 * The protection was right and the mechanism was wrong, and it was wrong because of a
 * limitation that no longer exists: when it was written Rodge could not say a number at
 * all, so the only way to let somebody check a figure was to put it in a box in front of
 * them. He can say figures now, and every figure he says is checked against the case
 * before it leaves the server. So the check moves into the conversation — he takes the
 * figure, records it, and reads it back in the same breath as his next question — and a
 * mishearing is caught by ear, out loud, and corrected by speaking. Which is both more
 * agentic and a better guard: a held transcript proves somebody looked at a box, and a
 * read-back proves they heard the number that was actually written down.
 *
 * Outside an exchange nothing is ever sent on somebody's behalf. That has not changed and
 * is not about figures: a single press to dictate is not permission to answer for
 * someone.
 */
export function toSend(state: TalkState, text: string): 'send' | 'hold' {
  const said = text.trim();
  if (!said) return 'hold';
  return state.flowing ? 'send' : 'hold';
}

/**
 * What to say out loud for a line, or null for nothing.
 *
 * Null when speech is off, when there is nothing to say, and — the one worth stating —
 * when the line is the same one already spoken. A refusal leaves Rodge's question on
 * screen unchanged, and a render that re-spoke it would have him repeat himself at the
 * person who just failed to answer it.
 *
 * The line is typed as a string and arrives as whatever the server sent. A reply with no
 * sentence in it reached `.trim()` here, inside an effect, and took the whole screen down
 * with it — the one failure in this file a person cannot work around, because there is
 * nothing left on screen to work around it with. Nothing to say is not an error.
 */
export function toSpeak(state: TalkState, line: string, lastSpoken: string | null): string | null {
  if (!state.speaks) return null;
  const text = typeof line === 'string' ? line.trim() : '';
  if (!text || text === lastSpoken) return null;
  return forSpeech(text);
}

/**
 * The phrases that mean "shut the microphone", whoever they were aimed at.
 *
 * This came out of `wake.ts` when the wake word went, and it is the one thing in that file
 * worth keeping. The wake word was an address — a name to say before every question, which
 * is the opposite of a conversation — but closing the microphone by saying so is not an
 * address, it is a command, and it is the only command whose failure a person genuinely
 * minds. Without it, somebody who says "stop listening" has that sentence sent to Rodge as
 * though it were an answer, which is both wrong and alarming.
 *
 * Finishing is deliberately not here. "That's all" and "we're done" reach the grammar,
 * which asks which stage to open and closes the panel behind him.
 */
const CLOSES =
  /\b(stand down|stop listening|stop the mic|close the mic|mute the mic|mute yourself|go to sleep|sleep now|dismissed)\b/i;

/**
 * Whether this utterance means "close the microphone" rather than being an answer.
 *
 * No name required, deliberately. A person who wants the microphone shut should not have
 * to get a name recognised first.
 */
export function closesTalk(said: string): boolean {
  return CLOSES.test(said);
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
