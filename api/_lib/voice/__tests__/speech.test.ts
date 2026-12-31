import { describe, expect, it } from 'vitest';
import { SPEECH_CHAIN, synthesise, type Synthesise } from '../speech.js';

const bytes = (n: number) => new Uint8Array(n).fill(7);

describe('synthesise', () => {
  it('takes the first voice in the chain when it answers', async () => {
    const tried: string[] = [];
    const run: Synthesise = async (choice) => { tried.push(choice.model); return { audio: bytes(10), mediaType: 'audio/mpeg' }; };
    const out = await synthesise('Hello.', run);
    expect(tried).toEqual([SPEECH_CHAIN[0].model]);
    expect(out.model).toBe(SPEECH_CHAIN[0].model);
    expect(out.audio.byteLength).toBe(10);
  });
  it('falls through the chain in order when a voice refuses or returns nothing', async () => {
    const tried: string[] = [];
    const run: Synthesise = async (choice) => {
      tried.push(choice.model);
      if (choice.model === SPEECH_CHAIN[0].model) throw new Error('not enabled');
      if (choice.model === SPEECH_CHAIN[1].model) return { audio: bytes(0), mediaType: 'audio/mpeg' };
      return { audio: bytes(3), mediaType: 'audio/mpeg' };
    };
    const out = await synthesise('Hello.', run);
    expect(tried).toEqual(SPEECH_CHAIN.map((c) => c.model));
    expect(out.model).toBe(SPEECH_CHAIN[2].model);
  });
  it('names every refusal when no voice answers', async () => {
    const run: Synthesise = async (choice) => { throw new Error(`${choice.model} down`); };
    await expect(synthesise('Hello.', run)).rejects.toThrow(/no speech model answered — elevenlabs\/eleven-v4-turbo: elevenlabs\/eleven-v4-turbo down; .*openai\/tts-1-hd down/);
  });
  it('refuses to send a line longer than the cap', async () => {
    const run: Synthesise = async () => ({ audio: bytes(1), mediaType: 'audio/mpeg' });
    await expect(synthesise('x'.repeat(601), run)).rejects.toThrow(/too long for speech: 601/);
  });
  it('passes the voice chosen for the model, and the caller\'s text', async () => {
    let got: { voice: string; text: string } | null = null;
    const run: Synthesise = async (choice, text) => { got = { voice: choice.voice, text }; return { audio: bytes(1), mediaType: 'audio/mpeg' }; };
    await synthesise('The debt cover is thin.', run);
    expect(got).toEqual({ voice: SPEECH_CHAIN[0].voice, text: 'The debt cover is thin.' });
  });
});
