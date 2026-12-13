import { describe, expect, it } from 'vitest';
import { MAX_RESTARTS_WITHOUT_RESULT, SETTLE_MS, restartDelayMs } from '../speech.js';
import {
  GAVE_UP_NOTE,
  beginFlow,
  closeMic,
  closesTalk,
  endFlow,
  faultedFlow,
  gaveUp,
  holdsFigure,
  micFault,
  openTalk,
  reopenMic,
  resumesAfterEnd,
  resumesListening,
  stopsSpeech,
  toSend,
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

/**
 * Turn-taking. One press starts an exchange; his answers reopen the microphone so a
 * conversation does not cost a press per turn. The guard that survives it is the one that
 * matters: a figure is never sent before somebody has read it.
 */
describe('an exchange', () => {
  const open = () => openTalk({ canListen: true, canSpeak: true, note: null }, null);

  it('does not begin on its own', () => {
    expect(open().flowing).toBe(false);
    expect(open().mic).toBe('idle');
  });

  it('begins on a press and ends on the next one', () => {
    const started = toggleMic(open());
    expect(started.flowing).toBe(true);
    expect(started.mic).toBe('listening');
    const stopped = toggleMic(started);
    expect(stopped.flowing).toBe(false);
    expect(stopped.mic).toBe('idle');
  });

  it('survives the microphone shutting between turns', () => {
    // He cannot talk over an open microphone or he transcribes himself, so it shuts for
    // every one of his lines — and the exchange has to outlive that.
    const between = closeMic(toggleMic(open()));
    expect(between.mic).toBe('idle');
    expect(between.flowing).toBe(true);
    expect(resumesListening(between)).toBe(true);
    expect(reopenMic(between).mic).toBe('listening');
  });

  it('does not survive a failure or a departure', () => {
    const broken = endFlow(toggleMic(open()));
    expect(broken.mic).toBe('idle');
    expect(broken.flowing).toBe(false);
    expect(resumesListening(broken)).toBe(false);
    expect(reopenMic(broken).mic).toBe('idle');
  });

  it('stops when pressed mid-turn, while he is the one talking', () => {
    // The microphone is shut at that instant, but the person is stopping the conversation,
    // not asking to open it a moment early.
    const whileHeTalks = closeMic(toggleMic(open()));
    const stopped = toggleMic(whileHeTalks);
    expect(stopped.flowing).toBe(false);
    expect(stopped.mic).toBe('idle');
  });

  it('never reopens a microphone the browser does not have', () => {
    const none = openTalk({ canListen: false, canSpeak: true, note: 'no recogniser' }, null);
    expect(toggleMic(none).flowing).toBe(false);
    expect(resumesListening({ ...none, flowing: true })).toBe(false);
  });

  it('never reopens one that is already open', () => {
    const listening = toggleMic(open());
    expect(resumesListening(listening)).toBe(false);
  });
});

describe('what may be sent without being read', () => {
  const exchange: TalkState = { speaks: true, mic: 'idle', flowing: true, note: null, fault: null };

  /*
   * These two used to assert the opposite, and the change is the point.
   *
   * A spoken answer carrying a figure was held in the composer for the person to read and
   * press Send on. It stopped the conversation on almost every turn — this is a tool about
   * megawatts — and spoken aloud that is worse than typing, because continuing a sentence
   * meant stopping, looking down and reaching for a key.
   *
   * The protection was right; the mechanism belonged to a version of Rodge that could not
   * say a number out loud, where putting it in a box was the only way to let anybody check
   * it. He reads every figure back now, in the turn he records it, and every figure he says
   * is checked against the case before it leaves the server. The check moved into the
   * conversation rather than being dropped.
   */
  it('sends an answer carrying a figure, because the read-back is the check now', () => {
    for (const said of ['14 MW', 'about 9.5 megawatts', 'tariff is 0.078']) {
      // Still recognised as carrying a figure — `holdsFigure` has other callers and the
      // recogniser still confuses forty and fourteen. It no longer stops the turn.
      expect(holdsFigure(said)).toBe(true);
      expect(toSend(exchange, said)).toBe('send');
    }
  });

  it('sends the words the recogniser confuses, rather than stopping on them', () => {
    expect(holdsFigure('forty megawatts')).toBe(true);
    expect(holdsFigure('fourteen megawatts')).toBe(true);
    for (const said of ['a hundred racks', 'two phases', 'half the hall', 'twenty per cent']) {
      expect(toSend(exchange, said)).toBe('send');
    }
  });

  it('still refuses to answer for somebody outside an exchange, figure or not', () => {
    // The rule that did NOT change, and the one that was never about figures: a single
    // press to dictate is not permission to send on somebody's behalf.
    const pressed = { ...exchange, flowing: false };
    expect(toSend(pressed, 'fourteen megawatts')).toBe('hold');
    expect(toSend(pressed, 'a new campus in Dubai')).toBe('hold');
  });

  it('sends plain description, which is most of a conversation', () => {
    for (const said of [
      'a new campus in Dubai',
      'liquid-cooled racks, high density',
      'I have a site and a budget',
      'help me size the debt',
    ]) {
      expect(holdsFigure(said)).toBe(false);
      expect(toSend(exchange, said)).toBe('send');
    }
  });

  it('sends nothing at all outside an exchange', () => {
    // A single press to dictate is not permission to answer on somebody's behalf.
    const pressed = { ...exchange, flowing: false };
    expect(toSend(pressed, 'a new campus in Dubai')).toBe('hold');
  });

  it('holds silence rather than sending an empty turn', () => {
    expect(toSend(exchange, '   ')).toBe('hold');
  });

  it('is not fooled by case or punctuation', () => {
    expect(holdsFigure('FORTY megawatts.')).toBe(true);
    expect(holdsFigure('Fourteen, roughly')).toBe(true);
  });

  it('does not hold a word that merely contains a number', () => {
    // "Phoney" carries "one", "often" carries "ten". A hold on every such word would make
    // the guard noise and teach people to ignore it.
    expect(holdsFigure('phoney')).toBe(false);
    expect(holdsFigure('often')).toBe(false);
    expect(holdsFigure('tonal')).toBe(false);
  });
});

/*
 * The defect this answers, stated plainly because the tests above all passed while it
 * shipped: a press of Speak put the button back to "Speak" within seconds, before a word
 * had been said, and the conversation was reported as not existing at all.
 *
 * Nothing here was wrong. The decisions were never asked. `useTalk.ts` ended the exchange
 * on any error from the recogniser, and the commonest error by far is `no-speech`, which
 * Chromium raises after a few seconds of quiet. Every one of these is a rule that file
 * now reads instead of deciding for itself.
 */
describe('a recogniser that stops', () => {
  const listening = (): TalkState => toggleMic(openTalk(both, null));

  it('treats silence as ordinary, because pausing to think is not a failure', () => {
    expect(micFault('no-speech')).toBe('ignore');
  });

  it('treats a recogniser we stopped ourselves as ordinary', () => {
    // Every teardown aborts. Reporting those would make the screen cry wolf at itself.
    expect(micFault('aborted')).toBe('ignore');
  });

  it('stops for the faults that mean the microphone cannot run', () => {
    for (const error of ['not-allowed', 'service-not-allowed', 'audio-capture', 'network']) {
      expect(micFault(error)).toBe('stop');
    }
  });

  it('stops for an error it has never heard of, rather than looping on it', () => {
    expect(micFault('some-new-chromium-error')).toBe('stop');
    expect(micFault(undefined)).toBe('stop');
  });

  it('ends the exchange and says what to do about a refused microphone', () => {
    const blocked = faultedFlow(listening(), 'not-allowed');
    expect(blocked.flowing).toBe(false);
    expect(blocked.mic).toBe('idle');
    // The action, not the error code: this is the one fault the person can actually fix.
    expect(blocked.fault).toContain('address bar');
  });

  it('names the error it does not recognise rather than inventing a cause', () => {
    expect(faultedFlow(listening(), 'weird-thing').fault).toContain('weird-thing');
  });

  it('clears the last fault when the microphone is pressed again', () => {
    const blocked = faultedFlow(listening(), 'not-allowed');
    expect(blocked.fault).not.toBeNull();
    expect(toggleMic(blocked).fault).toBeNull();
    expect(toggleMic(blocked).mic).toBe('listening');
  });

  it('opens with no fault, because nothing has gone wrong yet', () => {
    expect(openTalk(both, null).fault).toBeNull();
  });
});

describe('a line with no sentence in it', () => {
  it('is nothing to say, not a crash', () => {
    // Found by driving the screen with a reply that carried no sentence: `.trim()` threw
    // inside the speaking effect and took the whole screen with it, which is the one
    // failure here a person cannot work around — there is nothing left to work around with.
    const speaking = openTalk(both, true);
    expect(toSpeak(speaking, undefined as unknown as string, null)).toBeNull();
    expect(toSpeak(speaking, null as unknown as string, null)).toBeNull();
    expect(toSpeak(speaking, '   ', null)).toBeNull();
  });

  it('still speaks a line that is there', () => {
    // The guard above is worthless if it also swallows the ordinary case.
    expect(toSpeak(openTalk(both, true), 'What is the IT load?', null)).not.toBeNull();
  });
});

describe('a recogniser that ends itself mid-exchange', () => {
  const inFlow = (): TalkState => toggleMic(openTalk(both, null));

  it('is started again, which is the whole of holding a microphone open', () => {
    // Chromium ends a continuous session on its own — a silence, a service timeout, a
    // network blip. Inside an exchange none of those is the end of anything.
    expect(resumesAfterEnd(inFlow(), 0)).toBe(true);
    expect(resumesAfterEnd(inFlow(), 5)).toBe(true);
  });

  it('is not started again once the exchange is over', () => {
    expect(resumesAfterEnd(endFlow(inFlow()), 0)).toBe(false);
  });

  it('gives up after a run of restarts with nothing heard', () => {
    // A recogniser that cannot run would otherwise be restarted forever against a remote
    // service. Six is the cap `speech.ts` already set for the panel this replaced.
    expect(MAX_RESTARTS_WITHOUT_RESULT).toBe(6);
    expect(resumesAfterEnd(inFlow(), MAX_RESTARTS_WITHOUT_RESULT)).toBe(false);
    expect(resumesAfterEnd(inFlow(), MAX_RESTARTS_WITHOUT_RESULT - 1)).toBe(true);
  });

  it('says it gave up rather than closing without a word', () => {
    const quiet = gaveUp(inFlow());
    expect(quiet.flowing).toBe(false);
    expect(quiet.mic).toBe('idle');
    expect(quiet.fault).toBe(GAVE_UP_NOTE);
    expect(quiet.fault).toContain('Press Speak');
  });

  it('waits longer before each restart, and never longer than four seconds', () => {
    // A failing recogniser restarted with no pause is a tight loop against a service.
    expect(restartDelayMs(0)).toBe(0);
    const delays = [1, 2, 3, 4, 5, 6].map(restartDelayMs);
    for (let i = 1; i < delays.length; i += 1) expect(delays[i]).toBeGreaterThanOrEqual(delays[i - 1]!);
    expect(Math.max(...delays)).toBeLessThanOrEqual(4_000);
  });

  it('settles a phrase before handing it on, so a pause does not cut a sentence in half', () => {
    // The other half of the defect: a recogniser that ended at the first pause sent
    // "a new campus in Dubai" and never heard "about twelve megawatts".
    expect(SETTLE_MS).toBeGreaterThan(500);
    expect(SETTLE_MS).toBeLessThan(2_000);
  });
});

describe('beginning an exchange on his turn', () => {
  const can: Support = { canListen: true, canSpeak: true, note: null };

  it('starts the exchange with the microphone still shut, because he is about to speak', () => {
    const begun = beginFlow(openTalk(can, true));
    expect(begun.flowing).toBe(true);
    // The point of the pair: flowing, not listening. An open microphone here would
    // transcribe his opening question and answer it.
    expect(begun.mic).toBe('idle');
  });

  it('opens the microphone as soon as his opening line ends, with no press at all', () => {
    const begun = beginFlow(openTalk(can, true));
    expect(resumesListening(begun)).toBe(true);
    expect(reopenMic(begun).mic).toBe('listening');
  });

  /*
   * The defect this exists for. The screen used to open with `flowing` false, so nothing
   * reopened the microphone after his question and an answer spoken out loud reached
   * nothing. Pinned as the state the screen must not open in.
   */
  it('is required for a reply to reopen anything: without it his line ends on a shut microphone', () => {
    const idle = openTalk(can, true);
    expect(idle.flowing).toBe(false);
    expect(resumesListening(idle)).toBe(false);
    expect(reopenMic(idle).mic).toBe('idle');
  });

  it('never begins one on a browser that cannot listen', () => {
    const cannot = beginFlow(openTalk({ canListen: false, canSpeak: true, note: 'no' }, true));
    expect(cannot.flowing).toBe(false);
    expect(cannot.mic).toBe('unavailable');
  });

  it('leaves an exchange that is already running exactly as it is', () => {
    const live = toggleMic(openTalk(can, true));
    expect(live.mic).toBe('listening');
    expect(beginFlow(live)).toBe(live);
  });

  it('clears a fault from last time, which is not a warning about the exchange just started', () => {
    const faulted = faultedFlow(toggleMic(openTalk(can, true)), 'network');
    expect(faulted.fault).not.toBeNull();
    expect(beginFlow(faulted).fault).toBeNull();
  });
});

/*
 * Moved here from `wake.test.ts` when the wake word went.
 *
 * The rest of that file tested addressing Rodge by name before each question, which the
 * panel no longer asks for and which was the reason its microphone behaved nothing like
 * the intake screen's. This is the part that survived, because closing the microphone by
 * saying so is a command rather than an address.
 */
describe('closing the microphone by saying so', () => {
  it('closes on the phrases that mean it, with or without the name', () => {
    for (const said of [
      'Rodge, stand down',
      'stand down',
      'stop listening',
      'stop the mic',
      'close the mic',
      'mute the mic',
      'mute yourself',
      'go to sleep',
      'dismissed',
    ]) {
      expect(closesTalk(said), said).toBe(true);
    }
  });

  /*
   * Finishing is not a microphone command. "That's all" and "we're done" reach the
   * grammar, which asks which stage to open and closes the panel behind him. Pinned, so
   * nobody puts them back here.
   */
  it('leaves finishing to the grammar: "that\'s all" and "we\'re done" are not microphone commands', () => {
    for (const said of ["that's all", 'that is all', "we're done", 'nothing else', "I'm done"]) {
      expect(closesTalk(said), said).toBe(false);
    }
  });

  /*
   * The whole point of keeping it. Inside an exchange everything heard is sent to Rodge as
   * an answer, so without this the sentence "stop listening" is answered rather than
   * obeyed — which is the worst possible response to somebody asking for the microphone
   * to be shut.
   */
  it('does not close on ordinary speech, or on an answer that happens to mention stopping', () => {
    for (const said of [
      'what is the capex?',
      'Rodge, set the gearing to 60',
      'stop the chiller',
      'all of the load is liquid cooled',
      'we are done with the cost basis stage',
      'thirty megawatts',
    ]) {
      expect(closesTalk(said), said).toBe(false);
    }
  });
});
