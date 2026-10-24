import { describe, expect, it } from 'vitest';
import {
  closeMic,
  openTalk,
  stopsSpeech,
  toSpeak,
  toggleMic,
  toggleSpeech,
  type Support,
  type TalkState,
} from '../talk.js';

/**
 * Whether Rodge speaks, and whether the microphone is open.
 *
 * The Web Speech API has no headless implementation, so these are the decisions and
 * `useTalk.ts` is the binding. What cannot be asserted here — that a voice actually came out
 * of a speaker, that a recogniser heard a word — is stated as unverified rather than
 * implied by a passing test.
 */

const both: Support = { canListen: true, canSpeak: true, note: null };
const deaf: Support = { canListen: false, canSpeak: true, note: 'cannot transcribe' };
const mute: Support = { canListen: true, canSpeak: false, note: 'cannot speak' };
const neither: Support = { canListen: false, canSpeak: false, note: 'neither' };

describe('how the screen opens', () => {
  it('speaks by default, because a voice nobody finds is not a voice', () => {
    expect(openTalk(both, null).speaks).toBe(true);
  });

  it('remembers that somebody turned it off', () => {
    expect(openTalk(both, false).speaks).toBe(false);
    expect(openTalk(both, true).speaks).toBe(true);
  });

  /*
   * The rule the rest of this file exists to protect. Chromium streams the audio off the
   * device to transcribe it, so an unasked-for microphone is a disclosure of whatever is
   * being said in the room about somebody's deal.
   */
  it('never opens the microphone on its own', () => {
    expect(openTalk(both, null).mic).toBe('idle');
    expect(openTalk(both, true).mic).toBe('idle');
  });

  it('does not offer a microphone the browser does not have', () => {
    expect(openTalk(deaf, null).mic).toBe('unavailable');
    expect(openTalk(deaf, null).note).toBe('cannot transcribe');
  });

  it('does not promise speech the browser cannot produce', () => {
    expect(openTalk(mute, true).speaks).toBe(false);
    expect(openTalk(neither, true).speaks).toBe(false);
    expect(openTalk(neither, true).mic).toBe('unavailable');
  });
});

describe('the microphone', () => {
  const open = (): TalkState => toggleMic(openTalk(both, null));

  it('opens and shuts on a press', () => {
    expect(open().mic).toBe('listening');
    expect(toggleMic(open()).mic).toBe('idle');
  });

  it('cannot be opened when the browser has none', () => {
    expect(toggleMic(openTalk(deaf, null)).mic).toBe('unavailable');
  });

  /*
   * Called when a turn is sent, when a turn returns, and when the screen goes away. An open
   * microphone that outlives the moment somebody opened it is the failure worth engineering
   * against, and it is not one a person can see.
   */
  it('is shut by closeMic whatever else is happening', () => {
    expect(closeMic(open()).mic).toBe('idle');
  });

  it('leaves an unavailable microphone alone rather than calling it idle', () => {
    expect(closeMic(openTalk(deaf, null)).mic).toBe('unavailable');
  });
});

describe('what gets said out loud', () => {
  const on = openTalk(both, null);

  it('says the line', () => {
    expect(toSpeak(on, 'What are you building?', null)).toBe('What are you building?');
  });

  it('says nothing when speech is off', () => {
    expect(toSpeak(toggleSpeech(on), 'What are you building?', null)).toBeNull();
  });

  it('says nothing when there is nothing to say', () => {
    expect(toSpeak(on, '   ', null)).toBeNull();
  });

  /*
   * The one worth stating. A refusal leaves Rodge's question on screen unchanged, so a
   * render that re-spoke it would have him repeat himself at the person who has just failed
   * to answer it.
   */
  it('does not repeat a line it has already spoken', () => {
    expect(toSpeak(on, 'And the load?', 'And the load?')).toBeNull();
    expect(toSpeak(on, 'And the split?', 'And the load?')).toBe('And the split?');
  });

  /* Handed through the project's own reader, so a dash is a pause and N+1 is said aloud. */
  it('hands the text to the speech reader rather than the raw line', () => {
    expect(toSpeak(on, 'The topology is N+1 — comfortably', null)).not.toContain('—');
  });
});

describe('interrupting him', () => {
  /*
   * Every one of these, every time. Somebody who starts typing while Rodge is still talking
   * has heard enough, and a voice that talks over that is the most irritating thing a
   * speaking interface does.
   */
  it.each(['typed', 'sent', 'mic-opened', 'left'])('stops him when the person %s', (event) => {
    expect(stopsSpeech(event)).toBe(true);
  });

  it('is not stopped by something that is not an interruption', () => {
    expect(stopsSpeech('rendered')).toBe(false);
  });
});
