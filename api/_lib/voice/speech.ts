import { gateway, generateSpeech } from 'ai';

/**
 * Neural speech through Vercel's AI Gateway.
 *
 * The gateway is used, rather than a provider's own SDK, because it authenticates with the
 * deployment's own OIDC token: no provider key exists anywhere, in the browser or on the
 * server, which is what rule 6 of CLAUDE.md asks for. The first voice is a British male on
 * ElevenLabs; if the gateway refuses that model, the next in the chain is tried, and if none
 * answers the route says so and the browser speaks for itself.
 */

export interface SpeechChoice {
  model: string;
  voice: string;
  instructions?: string;
}

/**
 * The ElevenLabs id is "George", one of the premade British voices; OpenAI's "onyx" is the
 * fallback because it needs no id. Neither figure is a measurement; both are a choice, and
 * the choice is what the owner will judge by ear.
 */
export const SPEECH_CHAIN: readonly SpeechChoice[] = [
  { model: 'elevenlabs/eleven-v4-turbo', voice: 'JBFqnCBsd6RMkjVDRZzb' },
  { model: 'elevenlabs/eleven-flash-v2.5', voice: 'JBFqnCBsd6RMkjVDRZzb' },
  { model: 'openai/tts-1-hd', voice: 'onyx' },
];

export interface Spoken {
  audio: Uint8Array;
  mediaType: string;
  model: string;
  ms: number;
}

export type Synthesise = (choice: SpeechChoice, text: string, signal: AbortSignal) => Promise<{ audio: Uint8Array; mediaType: string }>;

export const SPEECH_TIMEOUT_MS = 8_000;
export const MAX_SPEECH_CHARS = 600;

export const gatewaySynthesise: Synthesise = async (choice, text, signal) => {
  const result = await generateSpeech({
    model: gateway.speech(choice.model),
    text,
    voice: choice.voice,
    outputFormat: 'mp3',
    ...(choice.instructions ? { instructions: choice.instructions } : {}),
    abortSignal: signal,
  });
  return { audio: result.audio.uint8Array, mediaType: result.audio.mediaType || 'audio/mpeg' };
};

/** Try the chain in order; the first that answers wins. Throws only when every model refused. */
export async function synthesise(
  text: string,
  run: Synthesise = gatewaySynthesise,
  chain: readonly SpeechChoice[] = SPEECH_CHAIN,
  timeoutMs = SPEECH_TIMEOUT_MS,
): Promise<Spoken> {
  if (text.length > MAX_SPEECH_CHARS) throw new Error(`text too long for speech: ${text.length} characters`);
  const started = Date.now();
  const refusals: string[] = [];
  for (const choice of chain) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const out = await run(choice, text, controller.signal);
      if (out.audio.byteLength === 0) throw new Error('empty audio');
      return { ...out, model: choice.model, ms: Date.now() - started };
    } catch (error) {
      refusals.push(`${choice.model}: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error(`no speech model answered — ${refusals.join('; ')}`);
}
