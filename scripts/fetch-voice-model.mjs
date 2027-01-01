/**
 * Put the natural voice's model beside the server code, so a function starts from disk and
 * not from a download. Run by `npm run build`; the directory is gitignored (92 MB).
 *
 * Idempotent: a model already there is left alone. A failed fetch does not fail the build,
 * because the server falls back to downloading on first use and says so in its log.
 */
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const MODEL_ID = 'onnx-community/Kokoro-82M-v1.0-ONNX';
const dir = join(process.cwd(), 'api', '_lib', 'voice', 'model');

const present = existsSync(join(dir, MODEL_ID, 'config.json')) && existsSync(join(dir, MODEL_ID, 'onnx', 'model_quantized.onnx'));
if (present) {
  console.log(`voice model already at ${dir}`);
} else if (process.env.CI && !process.env.VERCEL) {
  /* A test run deploys nothing; 92 MB fetched there would be thrown away. */
  console.log('voice model not fetched: CI without a deployment');
} else {
  mkdirSync(dir, { recursive: true });
  const started = Date.now();
  try {
    const { KokoroTTS } = await import('kokoro-js');
    const { env } = await import('@huggingface/transformers');
    env.cacheDir = dir;
    await KokoroTTS.from_pretrained(MODEL_ID, { dtype: 'q8', device: 'cpu' });
    console.log(`voice model fetched to ${dir} in ${((Date.now() - started) / 1000).toFixed(1)} s`);
  } catch (error) {
    console.warn(`voice model not fetched (${error instanceof Error ? error.message : String(error)}); the server will download it on first use`);
  }
}
