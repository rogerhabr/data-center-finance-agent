import { describe, expect, it } from 'vitest';
import { pickVoice, type VoiceLike } from '../voicePick.js';

const v = (name: string, lang = 'en-US', localService = true, dflt = false): VoiceLike => ({
  name, lang, localService, default: dflt,
});

/** What a Windows 11 machine with Chrome actually reports, in the order it reports it. */
const WINDOWS_11: VoiceLike[] = [
  v('Microsoft David - English (United States)', 'en-US', true, true),
  v('Microsoft Zira - English (United States)'),
  v('Microsoft Mark - English (United States)'),
  v('Microsoft Aria Online (Natural) - English (United States)', 'en-US', false),
  v('Microsoft Jenny Online (Natural) - English (United States)', 'en-US', false),
  v('Google US English', 'en-US', false),
  v('Microsoft Hazel - English (United Kingdom)', 'en-GB'),
];

describe('choosing a voice', () => {
  /*
   * The whole point. David is first in the list and is the browser's default, so "the first
   * voice whose language matches" picked him every time — which is the owner's complaint
   * about the old assistant, in one line of code.
   */
  it('does not take the robot just because it is first and default', () => {
    const chosen = pickVoice(WINDOWS_11, 'en-US');
    expect(chosen.voice?.name).toMatch(/Natural/);
    expect(chosen.tier).toBe('neural');
    expect(chosen.notice).toBeNull();
  });

  it('drives a natural voice at its own pace and quickens only a synthetic one', () => {
    expect(pickVoice(WINDOWS_11, 'en-US').rate).toBe(1);
    expect(pickVoice([v('Microsoft David - English (United States)')], 'en-US').rate).toBe(1.05);
  });

  it('says so when the machine has nothing better than a formant voice', () => {
    const chosen = pickVoice([v('Microsoft David - English (United States)'), v('Microsoft Zira - English (United States)')], 'en-US');
    expect(chosen.tier).toBe('legacy');
    expect(chosen.notice).toContain('natural voices');
  });

  /*
   * A neural voice of the wrong language is worse than a synthetic one of the right language:
   * an Italian voice reading "DSCR" is unintelligible however well it is rendered.
   */
  it('never leaves the language for a better voice', () => {
    const chosen = pickVoice([
      v('Microsoft Elsa Online (Natural) - Italian (Italy)', 'it-IT', false),
      v('Microsoft David - English (United States)'),
    ], 'en-US');
    expect(chosen.voice?.lang).toBe('en-US');
  });

  it('prefers the asked-for region but accepts the language', () => {
    const gb = pickVoice([v('Google UK English Female', 'en-GB', false), v('Google US English', 'en-US', false)], 'en-GB');
    expect(gb.voice?.lang).toBe('en-GB');
    const anyEnglish = pickVoice([v('Google US English', 'en-US', false)], 'en-GB');
    expect(anyEnglish.voice?.lang).toBe('en-US');
  });

  it('hands back to the browser when the language is not installed at all', () => {
    const chosen = pickVoice([v('Microsoft Elsa - Italian (Italy)', 'it-IT')], 'en-US');
    expect(chosen.voice).toBeNull();
    expect(chosen.tier).toBe('none');
    expect(chosen.notice).toContain('No en-US voice');
  });

  it('says nothing at all before the browser has announced its voices', () => {
    // getVoices() is empty until the voiceschanged event on Chrome; that is not a fault.
    expect(pickVoice([], 'en-US').notice).toBeNull();
  });

  it('is stable when two voices score the same', () => {
    const list = [v('Microsoft Bravo Online (Natural)', 'en-US', false), v('Microsoft Alpha Online (Natural)', 'en-US', false)];
    expect(pickVoice(list, 'en-US').voice?.name).toBe(pickVoice([...list].reverse(), 'en-US').voice?.name);
  });
});
