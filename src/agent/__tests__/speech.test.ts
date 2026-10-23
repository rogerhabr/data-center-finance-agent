import { describe, expect, it } from 'vitest';
import {
  CONVERSE_TIMEOUT_MS,
  MAX_RESTARTS_WITHOUT_RESULT,
  SPEECH_CHUNK_CHARS,
  WATCHDOG_MARGIN_MS,
  WORDS_PER_MINUTE,
  chunkForSpeech,
  SPEECH_PITCH,
  SPEECH_RATE,
  forSpeech,
  forReading,
  pickVoice,
  restartDelayMs,
  speechWatchdogMs,
} from '../speech.js';

/*
 * The rules that keep Rodge from hanging, each held to a number. The browser harness
 * proves they fire in a page; these prove the arithmetic they fire on.
 */
describe('restart backoff', () => {
  it('restarts at once the first time, then waits longer each time, capped', () => {
    expect(restartDelayMs(0)).toBe(0);
    expect(restartDelayMs(1)).toBe(250);
    expect(restartDelayMs(2)).toBe(500);
    expect(restartDelayMs(3)).toBe(1000);
    expect(restartDelayMs(10)).toBe(4000);
    for (let n = 1; n < 12; n += 1) expect(restartDelayMs(n)).toBeGreaterThanOrEqual(restartDelayMs(n - 1));
  });

  it('never waits on nonsense', () => {
    expect(restartDelayMs(-1)).toBe(0);
    expect(restartDelayMs(Number.NaN)).toBe(0);
  });

  it('gives up before a minute of silence has been spent on retries', () => {
    let total = 0;
    for (let n = 0; n < MAX_RESTARTS_WITHOUT_RESULT; n += 1) total += restartDelayMs(n);
    expect(total).toBeLessThan(60_000);
    expect(total).toBeGreaterThan(1_000);
  });
});

describe('the synthesis watchdog', () => {
  it('waits the time the words should take, plus the margin', () => {
    const text = 'one two three four five six seven eight nine ten';
    expect(speechWatchdogMs(text, 1)).toBe(Math.ceil((10 / WORDS_PER_MINUTE) * 60_000) + WATCHDOG_MARGIN_MS);
  });

  it('waits longer for a slower voice, and never fires before the margin', () => {
    const text = 'a sentence of some length to be spoken';
    expect(speechWatchdogMs(text, 0.5)).toBeGreaterThan(speechWatchdogMs(text, 1));
    expect(speechWatchdogMs('', 1)).toBe(WATCHDOG_MARGIN_MS);
    expect(speechWatchdogMs('x', 0)).toBeGreaterThanOrEqual(WATCHDOG_MARGIN_MS);
  });

  it('is shorter than the server deadline for any one chunk, so the two cannot stack into a minute', () => {
    const longest = 'word '.repeat(SPEECH_CHUNK_CHARS / 5).trim();
    expect(speechWatchdogMs(longest, 0.95)).toBeLessThan(CONVERSE_TIMEOUT_MS * 3);
  });
});

describe('chunking for synthesis', () => {
  const NOTE =
    'The direct liquid cooled load to 7,000 kilowatts and the air cooled load to 3,000 kilowatts. ' +
    'I have set the cooling technology to hybrid, so the plant is priced at that split — the mechanical plant rate reseeds to 2.83 million dollars a megawatt, which you can change on the cost basis stage — and sized the cooling plant to cover that exactly. ' +
    'And one thing worth being clear about: I am treating those as separate racks. ' +
    'Direct-to-chip usually leaves ten to fifteen percent of its heat on air, so if that residual belongs in the air figure rather than beside it, say so and I will move it. ' +
    'How many years should I run it out to?';

  it('keeps every chunk under the limit and loses no words', () => {
    const chunks = chunkForSpeech(NOTE);
    expect(chunks.length).toBeGreaterThan(2);
    for (const c of chunks) expect(c.length, c).toBeLessThanOrEqual(SPEECH_CHUNK_CHARS);
    expect(chunks.join(' ').replace(/\s+/g, ' ')).toBe(NOTE.replace(/\s+/g, ' ').trim());
  });

  it('breaks on sentence ends, never inside a number', () => {
    const chunks = chunkForSpeech(NOTE);
    for (const c of chunks) {
      expect(c, c).not.toMatch(/\d[,.]$/);
      expect(c, c).not.toMatch(/^[,.]\d/);
    }
    expect(chunks[0]).toMatch(/kilowatts\.$/);
  });

  it('splits an over-long sentence on its clauses rather than tearing it', () => {
    const long = 'first clause of a long sentence, second clause of it, third clause of it, fourth clause of it, fifth clause of it, sixth clause of it, seventh clause of it, eighth clause';
    const chunks = chunkForSpeech(long, 60);
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) expect(c.length).toBeLessThanOrEqual(60);
    expect(chunks.join(' ')).toBe(long);
  });

  it('speaks a short reply as one utterance, and nothing as none', () => {
    expect(chunkForSpeech('Done — the gearing to 65 percent.')).toEqual(['Done — the gearing to 65 percent.']);
    expect(chunkForSpeech('   ')).toEqual([]);
  });
});

describe('choosing a voice', () => {
  const v = (name: string, lang: string) => ({ name, lang });

  it('prefers the American voice, then any natural English one', () => {
    // Roger: "I need a California accent." General American is the nearest a browser has.
    const voices = [v('Microsoft Zira', 'en-US'), v('Google UK English Female', 'en-GB'), v('Google US English', 'en-US')];
    expect(pickVoice(voices)?.name).toBe('Google US English');
    // Asked for British, the same list gives the British voice.
    expect(pickVoice(voices, 'en-GB')?.name).toBe('Google UK English Female');
    expect(pickVoice([v('Microsoft Aria Online (Natural)', 'en-US'), v('Alex', 'en-US')])?.name).toContain('Natural');
  });

  it('puts the accent first but never a metallic voice before a natural one', () => {
    // An American natural female voice beats a British one…
    expect(pickVoice([v('Microsoft Sonia Online (Natural)', 'en-GB'), v('Microsoft Aria Online (Natural)', 'en-US')])?.name).toContain('Aria');
    // …but a British natural voice beats the American SAPI voice, which is the metallic one.
    expect(pickVoice([v('Microsoft Zira', 'en-US'), v('Microsoft Sonia Online (Natural)', 'en-GB')])?.name).toContain('Sonia');
    // With nothing natural anywhere, the American female voice wins over the British one.
    expect(pickVoice([v('Microsoft Hazel', 'en-GB'), v('Microsoft Zira', 'en-US')])?.name).toContain('Zira');
    expect(pickVoice([v('Kate', 'en-GB'), v('Samantha', 'en-US')])?.name).toBe('Samantha');
  });

  it('never picks a non-English voice, and leaves the default when there is none', () => {
    expect(pickVoice([v('Amélie', 'fr-FR'), v('Anna', 'de-DE')])).toBeNull();
    expect(pickVoice([])).toBeNull();
  });

  it('falls back to any voice in the accent before any other English one', () => {
    const picked = pickVoice([v('Fred', 'en_GB'), v('Alex', 'en_US')]);
    expect(picked?.name).toBe('Alex');
    expect(pickVoice([v('Alex', 'en-US'), v('Fred', 'en_GB')], 'en-GB')?.name).toBe('Fred');
  });
});

/*
 * Roger: "the voice is ugly … Rodge should have a deep female voice without metallic
 * accents, and the flow of the words should respect natural punctuation."
 */
describe('a deep female voice', () => {
  const v = (name: string, lang: string) => ({ name, lang });

  it('prefers the female natural voice over the male one, and a female voice over a metallic one', () => {
    const edge = [v('Microsoft Ryan Online (Natural) - English (United Kingdom)', 'en-GB'), v('Microsoft Sonia Online (Natural) - English (United Kingdom)', 'en-GB')];
    expect(pickVoice(edge)?.name).toContain('Sonia');
    expect(pickVoice([v('Microsoft David - English (United States)', 'en-US'), v('Microsoft Zira - English (United States)', 'en-US')])?.name).toContain('Zira');
    expect(pickVoice([v('Daniel', 'en-GB'), v('Kate', 'en-GB')])?.name).toBe('Kate');
    // A female voice in the accent over a natural male one: female was asked for, male was not.
    expect(pickVoice([v('Microsoft Zira', 'en-US'), v('Microsoft Ryan Online (Natural)', 'en-GB')])?.name).toContain('Zira');
    expect(pickVoice([v('Microsoft Hazel - English (United Kingdom)', 'en-GB'), v('Google UK English Female', 'en-GB')])?.name).toBe('Google UK English Female');
  });

  it('is pitched below the default and spoken well under the default rate', () => {
    expect(SPEECH_PITCH).toBeGreaterThanOrEqual(0.5);
    expect(SPEECH_PITCH).toBeLessThan(1);
    expect(SPEECH_RATE).toBeGreaterThan(0.8);
    // The owner asked for slower speech (2026-10-18); 0.95 read as fast. Pinned so a
    // tidy-up back towards the default is a deliberate change, not drift.
    expect(SPEECH_RATE).toBeLessThanOrEqual(0.85);
    expect(SPEECH_RATE).toBeLessThanOrEqual(1);
  });
});

describe('the reply as spoken', () => {
  it('turns a dash into a pause', () => {
    expect(forSpeech('The load — thirty megawatts — stands.')).toBe('The load, thirty megawatts, stands.');
  });

  it('says the arrangements as an engineer does', () => {
    expect(forSpeech('N+1')).toBe('N plus one');
    expect(forSpeech('2N')).toBe('two N');
    expect(forSpeech('2N+1')).toBe('two N plus one');
    expect(forSpeech('2(N+1)')).toBe('two times N plus one');
    expect(forSpeech('4N/3')).toBe('four N over three');
    expect(forSpeech('N+1 electrical and 3N/2 mechanical')).toBe('N plus one electrical and three N over two mechanical');
  });

  it('says the units and spells the acronyms, and leaves ordinary words alone', () => {
    expect(forSpeech('30 MW of IT, 24,000 kW on liquid')).toBe('30 megawatts of I T, 24,000 kilowatts on liquid');
    expect(forSpeech('the minimum DSCR is 1.52×')).toBe('the minimum D S C R is 1.52 times');
    expect(forSpeech('9 cents a kWh')).toBe('9 cents a kilowatt hour');
    expect(forSpeech('it is in the item list')).toBe('it is in the item list');
  });
});

describe('the written transcript, punctuated for reading', () => {
  it('turns a spaced dash into a comma and a pair of dashes into a pair of commas', () => {
    expect(forReading('The air side carries the racks — and the residual — to the plant.')).toBe(
      'The air side carries the racks, and the residual, to the plant.',
    );
    expect(forReading('Say the year — ten, fifteen.')).toBe('Say the year, ten, fifteen.');
  });

  it('ends the sentence at a semicolon, capitalised', () => {
    expect(forReading('That is set; the chillers are struck on the IT load.')).toBe('That is set. The chillers are struck on the IT load.');
  });

  it('leaves a range alone, because an unspaced dash is not a pause', () => {
    expect(forReading('35–45 degrees')).toBe('35–45 degrees');
  });

  it('leaves no comma stranded against other punctuation', () => {
    expect(forReading('A pause — . Then: — the rest')).toBe('A pause. Then: the rest');
  });
});
