import Anthropic from '@anthropic-ai/sdk';
import { BRIEF, COMPOSER_MODEL, sourceOf, turnPrompt, type ComposeInput } from './brief.js';
import { judge } from './guard.js';

/**
 * One spoken line, composed by the model and admitted by the guard.
 *
 * Never throws: a refusal, a timeout or a model error all come back as `spoken: null` with
 * the reason, and the caller speaks the screen's own wording instead. The model is a
 * dependency injected for tests; production constructs the SDK client from the same key the
 * audit uses.
 */

export interface Composed {
  spoken: string | null;
  reason: string | null;
  ms: number;
  model: string;
}

export type Ask = (system: string, prompt: string, signal: AbortSignal) => Promise<string>;

export const COMPOSE_TIMEOUT_MS = 4_000;
const MAX_TOKENS = 120;

export function anthropicAsk(client: Pick<Anthropic, 'messages'> = new Anthropic()): Ask {
  return async (system, prompt, signal) => {
    const response = await client.messages.create(
      {
        model: COMPOSER_MODEL,
        max_tokens: MAX_TOKENS,
        temperature: 0.7,
        system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
        messages: [{ role: 'user', content: prompt }],
      },
      { signal },
    );
    return response.content
      .filter((c): c is Extract<typeof c, { type: 'text' }> => c.type === 'text')
      .map((c) => c.text)
      .join('')
      .trim();
  };
}

export async function compose(input: ComposeInput, ask: Ask, timeoutMs = COMPOSE_TIMEOUT_MS): Promise<Composed> {
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const raw = await ask(BRIEF, turnPrompt(input), controller.signal);
    const spoken = raw.replace(/^["'\u201c\u2018]+|["'\u201d\u2019]+$/g, '').replace(/\s+/g, ' ').trim();
    const verdict = judge(spoken, sourceOf(input));
    return {
      spoken: verdict.ok ? spoken : null,
      reason: verdict.ok ? null : `refused (${verdict.reason}): ${spoken}`,
      ms: Date.now() - started,
      model: COMPOSER_MODEL,
    };
  } catch (error) {
    const why = controller.signal.aborted ? 'timeout' : error instanceof Error ? error.message : 'model error';
    return { spoken: null, reason: why, ms: Date.now() - started, model: COMPOSER_MODEL };
  } finally {
    clearTimeout(timer);
  }
}
