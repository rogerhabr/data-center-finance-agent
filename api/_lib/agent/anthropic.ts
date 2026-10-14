import type { ModelCall, ModelReply } from './stepper.js';

/**
 * The model, behind the stepper's injected call.
 *
 * Everything agentic is tested against a scripted model; this is the one place a network
 * is involved, and it is deliberately thin. It translates, it does not decide: no
 * retries that change behaviour, no fallback content, no defaulting a missing reply to
 * something plausible. A failed call throws and the store records the run as failed,
 * which is visible, rather than returning an empty turn that reads like the agent having
 * nothing to say.
 */

export const AGENT_MODEL = 'claude-sonnet-5-5';

/** Bounded per turn. The loop takes many turns; no single one needs to be long. */
export const MAX_TOKENS = 4_000;

export function anthropicCall(apiKey: string): ModelCall {
  return async (req): Promise<ModelReply> => {
    const response = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: req.model ?? AGENT_MODEL,
        max_tokens: MAX_TOKENS,
        system: req.system,
        messages: req.messages,
        // Structured output when asked for: the API enforces the schema, so a reply is
        // either the agreed shape or an error, never prose that looks like it.
        ...(req.outputFormat ? { output_config: { format: req.outputFormat } } : {}),
        // Omitted entirely when the caller wants none, rather than sent as an empty
        // list: a request carrying `tools: []` reads as "there are tools and none apply".
        ...(req.tools ? { tools: req.tools } : {}),
      }),
    });

    if (!response.ok) {
      // The body carries the reason — a bad tool schema, a malformed transcript — and
      // losing it leaves a status code and no way to tell which.
      const detail = await response.text().catch(() => '');
      throw new Error(`Anthropic API returned ${response.status}: ${detail.slice(0, 500)}`);
    }

    const payload = (await response.json()) as {
      content?: unknown;
      stop_reason?: string;
    };

    if (!Array.isArray(payload.content)) {
      throw new Error('Anthropic API returned no content array.');
    }

    return {
      content: payload.content as ModelReply['content'],
      stopReason: payload.stop_reason,
    };
  };
}
