import { describe, expect, it } from 'vitest';
import { DEFAULT_VOICE, MAX_SPEAK_CHARS, SAMPLE_RATE, VOICES, encodeWav, speak, type Synth } from '../speak.js';

describe('encodeWav', () => {
  it('writes the canonical 44-byte header for 16-bit mono at the given rate', () => {
    const wav = encodeWav(new Float32Array([0, 0.5, -0.5, 1, -1]), SAMPLE_RATE);
    expect(wav.length).toBe(44 + 5 * 2);
    expect(wav.toString('ascii', 0, 4)).toBe('RIFF');
    expect(wav.readUInt32LE(4)).toBe(36 + 10);
    expect(wav.toString('ascii', 8, 12)).toBe('WAVE');
    expect(wav.toString('ascii', 12, 16)).toBe('fmt ');
    expect(wav.readUInt32LE(16)).toBe(16);
    expect(wav.readUInt16LE(20)).toBe(1); /* PCM */
    expect(wav.readUInt16LE(22)).toBe(1); /* mono */
    expect(wav.readUInt32LE(24)).toBe(SAMPLE_RATE);
    expect(wav.readUInt32LE(28)).toBe(SAMPLE_RATE * 2);
    expect(wav.readUInt16LE(32)).toBe(2);
    expect(wav.readUInt16LE(34)).toBe(16);
    expect(wav.toString('ascii', 36, 40)).toBe('data');
    expect(wav.readUInt32LE(40)).toBe(10);
  });
  it('scales and clips the samples', () => {
    const wav = encodeWav(new Float32Array([0, 0.5, -0.5, 1, -1, 1.7, -2.2]), 8000);
    const at = (i: number) => wav.readInt16LE(44 + i * 2);
    expect(at(0)).toBe(0);
    expect(at(1)).toBe(16384);
    expect(at(2)).toBe(-16384);
    expect(at(3)).toBe(32767);
    expect(at(4)).toBe(-32768);
    expect(at(5)).toBe(32767);
    expect(at(6)).toBe(-32768);
  });
});

describe('speak', () => {
  const seconds = 1.5;
  const fake: Synth = async (text) => ({ audio: new Float32Array(Math.round(seconds * SAMPLE_RATE)).fill(text.length > 0 ? 0.1 : 0), sampling_rate: SAMPLE_RATE });
  const load = async () => ({ synth: fake, loadMs: 3100 });

  it('returns the wav, its length from the sample count, and the load time once', async () => {
    const { resetForTests } = await import('../speak.js');
    resetForTests();
    const first = await speak('Right. Three things do not pass.', DEFAULT_VOICE, load);
    expect(first.seconds).toBeCloseTo(seconds, 6);
    expect(first.wav.length).toBe(44 + Math.round(seconds * SAMPLE_RATE) * 2);
    expect(first.wav.toString('ascii', 0, 4)).toBe('RIFF');
    expect(first.loadMs).toBe(3100);
    const second = await speak('And again.', DEFAULT_VOICE, load);
    expect(second.loadMs).toBeNull();
  });
  it('refuses an empty text, a long text and a voice it does not have, before loading anything', async () => {
    let loaded = 0;
    const counting = async () => { loaded += 1; return { synth: fake, loadMs: 0 }; };
    await expect(speak('   ', DEFAULT_VOICE, counting)).rejects.toThrow(/required/);
    await expect(speak('x'.repeat(MAX_SPEAK_CHARS + 1), DEFAULT_VOICE, counting)).rejects.toThrow(/longer than/);
    await expect(speak('Fine.', 'hal_9000', counting)).rejects.toThrow(/unknown voice/);
    expect(loaded).toBe(0);
    expect(VOICES.has(DEFAULT_VOICE)).toBe(true);
  });
});
