import { describe, expect, it } from 'vitest';
import {
  GREETINGS,
  WAKE_NAMES,
  addressesRodge,
  carriesRequestTone,
  closesSession,
  wakeIn,
} from '../wake.js';

describe('waking Rodge', () => {
  it('wakes on the name with a question, and hands back the question alone', () => {
    const w = wakeIn('Rodge, what is the capex?');
    expect(w).not.toBeNull();
    expect(w!.bare).toBe(false);
    expect(w!.request).toBe('what is the capex?');
  });

  it('wakes on an instruction as well as a question', () => {
    expect(wakeIn('Rodge, set the gearing to 60 percent')!.request).toBe(
      'set the gearing to 60 percent',
    );
    expect(wakeIn('Rodge build me a model')!.request).toBe('build me a model');
  });

  /*
   * The name as the recogniser actually returns it.
   *
   * "Rodge" is not in any browser's language model, so matching only the spelling makes
   * the wake word fail most of the time and read as a broken microphone rather than a
   * grammar that did not match.
   */
  it('wakes on the mis-hearings the recogniser really produces', () => {
    for (const name of ['Rodge', 'Roger', 'Rodger', 'Rog', 'Ridge', 'Rouge', 'Raj']) {
      const w = wakeIn(`${name}, what is the minimum DSCR?`);
      expect(w, name).not.toBeNull();
      expect(w!.request, name).toBe('what is the minimum DSCR?');
    }
  });

  it('strips a greeting in front of the name', () => {
    for (const lead of ['Hey Rodge', 'OK Rodge', 'Okay Rodge', 'Hi Rodge', 'Hello Rodge', 'Yo Rodge']) {
      expect(wakeIn(`${lead}, what is the PUE?`)!.request, lead).toBe('what is the PUE?');
    }
  });

  it('accepts the name at the end of the sentence too', () => {
    expect(wakeIn('what is the equity IRR, Rodge?')!.request).toBe('what is the equity IRR?');
    expect(wakeIn('give me the capex, Rodge')!.request).toBe('give me the capex');
  });

  it('treats a bare address as a wake with nothing to answer', () => {
    for (const bare of ['Rodge', 'Rodge?', 'Hey Rodge', 'Rodge!']) {
      const w = wakeIn(bare);
      expect(w, bare).not.toBeNull();
      expect(w!.bare, bare).toBe(true);
      expect(w!.request, bare).toBe('');
    }
  });

  it('takes a question mark as a request tone even with no question word', () => {
    const w = wakeIn('Rodge, the tariff?');
    expect(w).not.toBeNull();
    expect(w!.request).toBe('the tariff?');
  });
});

describe('not waking Rodge', () => {
  /*
   * The half of the brief that does the work. "Any sentence containing Rodge" on its own
   * would wake on somebody being discussed, which in a room with two people in it is the
   * difference between a feature and a liability.
   */
  it('does not wake when the name is mentioned rather than addressed', () => {
    for (const said of [
      'I was on a call with Roger yesterday',
      'Roger from the M&E team sent the drawings',
      'Rodge and I went through the BOQ',
    ]) {
      expect(wakeIn(said), said).toBeNull();
    }
  });

  /*
   * Talking ABOUT Rodge to somebody else, using the very words he answers to.
   *
   * This is the case the vocative rule exists for, and the only thing that rejects it:
   * the name is mid-sentence, and the sentence is a textbook imperative with a wh-word
   * in it, so every other test in this file passes it. An earlier draft of these tests
   * listed "tell Roger the drawings arrived" and then skipped it with a comment calling
   * it ambiguous — and deleting the vocative check survived every remaining assertion.
   * Which is what skipping the hard case always buys.
   */
  it('does not wake when somebody is told to tell Rodge something', () => {
    for (const said of [
      'tell Roger what the capex is',
      'tell Roger the drawings arrived',
      'ask Roger to set the gearing',
      'show Roger how the model works',
      'can you give Roger the price',
    ]) {
      expect(wakeIn(said), said).toBeNull();
    }
  });

  it('does not wake on a request that never names him', () => {
    for (const said of [
      'what is the capex?',
      'set the gearing to 60 percent',
      'build me a model',
      'how much is the tariff',
    ]) {
      expect(wakeIn(said), said).toBeNull();
    }
  });

  it('does not wake on ordinary speech', () => {
    for (const said of [
      'the chiller plant is on the roof',
      'we need another two megawatts',
      '',
      '   ',
      'shall we break for lunch',
    ]) {
      expect(wakeIn(said), said).toBeNull();
    }
  });

  /*
   * The near-miss that drove where the request test is applied.
   *
   * "a message from Roger is attached" contains the name and contains "is", so testing
   * the request tone against the WHOLE sentence woke on it. The tone is therefore tested
   * against what remains once the address is removed — and here the address is mid
   * sentence, so nothing is removed and "is attached" is what has to fail.
   */
  it('does not wake because a request word happened to sit beside the name', () => {
    expect(wakeIn('a message from Roger is attached')).toBeNull();
    expect(wakeIn('Roger was in the meeting')).toBeNull();
  });

  /*
   * The punctuation split, from both sides.
   *
   * A leading name with no comma is genuinely ambiguous — "Roger is in the meeting" and
   * "Rodge is the capex priced" are the same shape — so an unpunctuated address has to
   * earn it with a wh-word or an imperative. These four are the cases that forced that
   * rule, and they are asserted in both directions so that loosening it fails here.
   */
  it('needs a strong request when the name is not set off by punctuation', () => {
    // Statements about a person: name, then a copula. No comma, no wh-word, no verb.
    expect(wakeIn('Roger is in the meeting')).toBeNull();
    expect(wakeIn('Roger was in the meeting')).toBeNull();

    // The same copula, but genuinely addressed — the comma settles it.
    expect(wakeIn('Rodge, is the capex priced?')).not.toBeNull();
    expect(wakeIn('Rodge, was the gearing 60?')).not.toBeNull();
  });

  it('still wakes without punctuation when the request is unmistakable', () => {
    for (const said of [
      'Rodge what is the capex',
      'Rodge build me a model',
      'Rodge show me the DSCR',
      'Rodge set the gearing to 60',
    ]) {
      expect(wakeIn(said), said).not.toBeNull();
    }
  });

  /*
   * Words the recogniser can reach from the same sounds that are too ordinary to claim.
   * Each of these is a word somebody could say about a building, so none of them is a
   * name — and that is a decision worth a test, because adding one later would silently
   * widen what the microphone acts on.
   */
  it('does not treat ordinary near-neighbours of the name as the name', () => {
    for (const said of [
      'dodge the column',
      'the lodge is next door',
      'put it in the garage',
      'there is a roach problem',
    ]) {
      expect(addressesRodge(said), said).toBe(false);
      expect(wakeIn(`${said}, what is the capex?`), said).toBeNull();
    }
  });
});

/*
 * A property the implementation leans on, asserted rather than assumed.
 *
 * `wakeIn` tests the request tone against the request with the address removed, not
 * against the whole utterance. Mutation testing could not tell those two apart and was
 * right not to: they are identical for as long as no name and no greeting is itself a
 * tone word. That is an equivalent mutant, not a missing test — so what is checked here
 * is the property that keeps it equivalent. Add "go" to the name list and this fails,
 * which is the moment somebody needs to be told.
 */
describe('the address can never be what satisfies the request tone', () => {
  it('has no name that is also a request word', () => {
    for (const name of WAKE_NAMES) expect(carriesRequestTone(name), name).toBe(false);
  });

  it('has no greeting that is also a request word', () => {
    for (const greeting of GREETINGS) expect(carriesRequestTone(greeting), greeting).toBe(false);
  });

  it('would notice if one became one', () => {
    // The guard on the guard: if `carriesRequestTone` stopped matching anything, the two
    // assertions above would pass vacuously and prove nothing.
    expect(carriesRequestTone('what')).toBe(true);
    expect(carriesRequestTone('build')).toBe(true);
    expect(carriesRequestTone('is')).toBe(true);
  });
});

describe('closing the microphone', () => {
  it('closes on the phrases that mean it, with or without the name', () => {
    for (const said of [
      'Rodge, stand down',
      'stand down',
      'stop listening',
      'stop the mic',
      'close the mic',
      'go to sleep',
      'dismissed',
    ]) {
      expect(closesSession(said), said).toBe(true);
    }
  });

  /*
   * Finishing is not a microphone command. "That's all" and "we're done" used to shut the
   * microphone here in silence; they now reach the grammar, which asks which stage to
   * open and closes the panel behind him. Pinned, so nobody puts them back here.
   */
  it('leaves finishing to the grammar: "that\'s all" and "we\'re done" do not close the microphone here', () => {
    for (const said of ["that's all", 'that is all', "we're done", 'nothing else', "I'm done"]) {
      expect(closesSession(said), said).toBe(false);
    }
  });

  /*
   * Addressing is optional for closing, deliberately, and this is the test that says so.
   * A user who wants the microphone shut should not have to get the name recognised
   * first: it is the one command where a missed match has a cost the user actually
   * cares about.
   */
  it('closes without the name, because that is the one command that must not miss', () => {
    expect(closesSession('stop listening')).toBe(true);
    expect(addressesRodge('stop listening')).toBe(false);
  });

  it('does not close on ordinary speech or on a request', () => {
    for (const said of [
      'what is the capex?',
      'Rodge, set the gearing to 60',
      'stop the chiller',
      'all of the load is liquid cooled',
      'we are done with the cost basis stage',
    ]) {
      expect(closesSession(said), said).toBe(false);
    }
  });
});
