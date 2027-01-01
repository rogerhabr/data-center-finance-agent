import { existsSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The natural voice, made on the server.
 *
 * Kokoro-82M, int8, through the native ONNX runtime. The same model ran on the phone and
 * could not keep up with speech there (measured on 2027-01-01: paused by its own allowance
 * after two late sentences on an iPhone); in Node on a plain 2.1 GHz Xeon with four threads
 * it made speech at 1.32× to 1.77× realtime on sentences of 6 to 24 words, and loaded in
 * 3.1 s. So the phone plays audio and the server makes it.
 *
 * The model files are put under `model/` beside this file at build time by
 * `scripts/fetch-voice-model.mjs` (see `vercel.json` `includeFiles`). Where they are absent,
 * the first call downloads them to `/tmp`, which is slower and is said in the log.
 */

export const MODEL_ID = 'onnx-community/Kokoro-82M-v1.0-ONNX';
/** The voices this server will speak with. `bm_george` is the one the owner chose. */
export const VOICES: ReadonlySet<string> = new Set(['bm_george', 'bf_emma', 'am_michael', 'af_heart']);
export const DEFAULT_VOICE = 'bm_george';
/** One spoken sentence or two; the client sends sentences, never a paragraph. */
export const MAX_SPEAK_CHARS = 400;
/** Kokoro's sample rate (published with the model). */
export const SAMPLE_RATE = 24_000;

export interface RawSpeech {
  audio: Float32Array;
  sampling_rate: number;
}
export type Synth = (text: string, voice: string) => Promise<RawSpeech>;

export interface Spoken {
  /** 16-bit PCM WAV, mono. */
  wav: Buffer;
  /** Length of the speech, from the sample count. */
  seconds: number;
  /** Time to make it, load excluded. */
  ms: number;
  /** Time the model took to load, on the call that loaded it; null when it was already loaded. */
  loadMs: number | null;
}

/** Where the build put the model, or null when it did not. */
export function bundledModelDir(cwd = process.cwd()): string | null {
  const dir = join(cwd, 'api', '_lib', 'voice', 'model');
  return existsSync(join(dir, MODEL_ID, 'config.json')) ? dir : null;
}

/**
 * 16-bit PCM WAV, mono, from float samples.
 *
 * The header is the 44-byte canonical one: RIFF, fmt with PCM (1), one channel, the rate,
 * byte rate and block align derived from it, 16 bits, then data. Samples are clipped to
 * [-1, 1] before scaling, because a model can overshoot and a wrapped sample is a click.
 */
export function encodeWav(samples: Float32Array, rate: number): Buffer {
  const bytesPerSample = 2;
  const data = Buffer.alloc(samples.length * bytesPerSample);
  for (let i = 0; i < samples.length; i += 1) {
    const s = Math.max(-1, Math.min(1, samples[i] ?? 0));
    data.writeInt16LE(Math.round(s < 0 ? s * 32768 : s * 32767), i * bytesPerSample);
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * bytesPerSample, 28);
  header.writeUInt16LE(bytesPerSample, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

let loading: Promise<{ synth: Synth; loadMs: number }> | null = null;
let loadReported = false;

/**
 * The model, loaded once per process and shared by every request the instance serves.
 *
 * Imported here rather than at the top so that the route, and anything that tests it, does
 * not pull the native runtime in just by importing this file.
 */
export function kokoroSynth(): Promise<{ synth: Synth; loadMs: number }> {
  if (loading) return loading;
  loading = (async () => {
    const started = Date.now();
    /* The voice library first: its phonemizer sets itself up as the module loads. */
    const { KokoroTTS } = await import('kokoro-js');
    const { env } = await import('@huggingface/transformers');
    const bundled = bundledModelDir();
    env.cacheDir = bundled ?? '/tmp/kokoro-model';
    const tts = await KokoroTTS.from_pretrained(MODEL_ID, { dtype: 'q8', device: 'cpu' });
    const loadMs = Date.now() - started;
    console.log(JSON.stringify({ voice: 'load', from: bundled ? 'bundle' : 'download', ms: loadMs }));
    const synth: Synth = async (text, voice) => {
      const out = await tts.generate(text, { voice: voice as Parameters<typeof tts.generate>[1] extends { voice?: infer V } ? V : never, speed: 1 });
      return { audio: out.audio, sampling_rate: out.sampling_rate };
    };
    return { synth, loadMs };
  })();
  loading.catch(() => {
    /* A failed load is not cached: the next request tries again. */
    loading = null;
  });
  return loading;
}

/** One sentence, spoken. Throws on a text or voice the server will not speak. */
export async function speak(text: string, voice: string, load: () => Promise<{ synth: Synth; loadMs: number }> = kokoroSynth): Promise<Spoken> {
  const said = text.trim();
  if (!said) throw new Error('text is required');
  if (said.length > MAX_SPEAK_CHARS) throw new Error(`text is longer than ${MAX_SPEAK_CHARS} characters`);
  if (!VOICES.has(voice)) throw new Error(`unknown voice ${voice}`);
  const { synth, loadMs } = await load();
  const firstReport = !loadReported;
  loadReported = true;
  const started = Date.now();
  const raw = await synth(said, voice);
  const ms = Date.now() - started;
  return {
    wav: encodeWav(raw.audio, raw.sampling_rate),
    seconds: raw.audio.length / raw.sampling_rate,
    ms,
    loadMs: firstReport ? loadMs : null,
  };
}

/** For tests: forget the loaded model. */
export function resetForTests(): void {
  loading = null;
  loadReported = false;
}
