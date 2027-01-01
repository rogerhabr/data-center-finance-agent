/// <reference lib="webworker" />
import { KokoroTTS } from 'kokoro-js';
import { env } from '@huggingface/transformers';

/**
 * The natural voice, in a worker of its own.
 *
 * Kokoro is an 82-million-parameter speech model that runs in the browser through
 * WebAssembly. Synthesising a sentence takes seconds of CPU on a phone, and on the main
 * thread that would freeze the panel for every line said, so the model lives here and is
 * spoken to by message. The model file is fetched once, from its public repository, and
 * cached by the browser; the WebAssembly runtime is served from this deployment so the
 * content-security policy need not open a script source to a CDN.
 */

export const KOKORO_MODEL = 'onnx-community/Kokoro-82M-v1.0-ONNX';
/** Quantised to eight bits: 89 MB against 326 MB for the full model, and the one the runtime is known to run well on WebAssembly. */
export const KOKORO_DTYPE = 'q8';

export type WorkerIn =
  | { type: 'load'; ortBase: string }
  | { type: 'say'; id: number; text: string; voice: string; speed: number };

export type WorkerOut =
  | { type: 'progress'; file: string; loaded: number; total: number }
  | { type: 'ready'; ms: number }
  | { type: 'failed'; reason: string }
  | { type: 'audio'; id: number; wav: ArrayBuffer; ms: number; seconds: number }
  | { type: 'error'; id: number; reason: string };

type Loaded = Awaited<ReturnType<typeof KokoroTTS.from_pretrained>>;

let model: Promise<Loaded> | null = null;

const post = (message: WorkerOut, transfer: Transferable[] = []) => {
  (self as unknown as Worker).postMessage(message, transfer);
};

async function load(ortBase: string): Promise<Loaded> {
  env.allowLocalModels = false;
  const wasm = env.backends.onnx.wasm;
  if (wasm) wasm.wasmPaths = ortBase;
  return KokoroTTS.from_pretrained(KOKORO_MODEL, {
    dtype: KOKORO_DTYPE,
    device: 'wasm',
    progress_callback: (p: { status: string; file?: string; loaded?: number; total?: number }) => {
      if (p.status === 'progress' && typeof p.loaded === 'number' && typeof p.total === 'number') {
        post({ type: 'progress', file: p.file ?? '', loaded: p.loaded, total: p.total });
      }
    },
  });
}

self.onmessage = async (event: MessageEvent<WorkerIn>) => {
  const message = event.data;
  if (message.type === 'load') {
    const started = Date.now();
    try {
      model = model ?? load(message.ortBase);
      await model;
      post({ type: 'ready', ms: Date.now() - started });
    } catch (error) {
      model = null;
      post({ type: 'failed', reason: error instanceof Error ? error.message : String(error) });
    }
    return;
  }
  if (message.type === 'say') {
    if (!model) {
      post({ type: 'error', id: message.id, reason: 'not loaded' });
      return;
    }
    const started = Date.now();
    try {
      const tts = await model;
      const audio = await tts.generate(message.text, { voice: message.voice as never, speed: message.speed });
      const wav = audio.toWav();
      post(
        { type: 'audio', id: message.id, wav, ms: Date.now() - started, seconds: audio.audio.length / audio.sampling_rate },
        [wav],
      );
    } catch (error) {
      post({ type: 'error', id: message.id, reason: error instanceof Error ? error.message : String(error) });
    }
  }
};
