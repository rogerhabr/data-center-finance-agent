import { AuthError } from '../auth.js';
import { MODEL_KEY_ENV } from '../modelKey.js';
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

/**
 * Where the prompt stops being new.
 *
 * This loop resends everything on every turn: the system prompt, the ten tool schemas, and
 * the whole transcript including each tool result. A `run_model` result is fifty-seven
 * thousand characters after the content cap, about twenty-seven thousand tokens, and a
 * six-turn run was measured on 2026-10-23 sending a quarter of a million input tokens to
 * answer one question — most of it the same bytes over and over.
 *
 * Two breakpoints. The first sits after the system prompt, so the static prefix — tools and
 * system, about four thousand tokens — is read from cache after the first call. The second
 * sits on the last block of the transcript, so each turn writes the prefix it just grew and
 * the next turn reads it. The API matches the longest cached prefix, so a turn that resends
 * an unchanged transcript pays a cache read for it rather than a fresh read.
 *
 * It cannot change what the model says. A breakpoint is a hint about storage, and a cache
 * miss simply costs what the call used to cost.
 */
const CACHE: { readonly type: 'ephemeral' } = { type: 'ephemeral' };

/** The system prompt as one cacheable block. */
function cacheableSystem(system: string) {
  return [{ type: 'text' as const, text: system, cache_control: CACHE }];
}

/**
 * The transcript with its last block marked, without touching the caller's array.
 *
 * The stepper keeps and appends to the messages it was given, so mutating them here would
 * leave a cache_control on every block of a growing conversation — four breakpoints is the
 * limit and the fifth is an error, so the run would start failing partway through.
 */
function cacheableMessages(messages: readonly unknown[]): unknown[] {
  if (messages.length === 0) return [];
  const out = messages.slice();
  const last = out[out.length - 1] as { role: string; content: unknown };
  const content = Array.isArray(last.content)
    ? last.content.map((block, i, all) =>
        i === all.length - 1 ? { ...(block as object), cache_control: CACHE } : block,
      )
    : [{ type: 'text' as const, text: String(last.content), cache_control: CACHE }];
  out[out.length - 1] = { ...last, content };
  return out;
}

// The key names live in api/_lib/modelKey.ts, which has no imports so every function can
// load it. Re-exported here because the scripts reach for it alongside anthropicCall.
export { MODEL_KEY_ENV, modelKeyFromEnv, noModelKeyMessage } from '../modelKey.js';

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
        system: cacheableSystem(req.system),
        messages: cacheableMessages(req.messages),
        // Structured output when asked for: the API enforces the schema, so a reply is
        // either the agreed shape or an error, never prose that looks like it.
        ...(req.outputFormat || req.quick
          ? {
              output_config: {
                ...(req.outputFormat ? { format: req.outputFormat } : {}),
                ...(req.quick ? { effort: 'low' } : {}),
              },
            }
          : {}),
        // A quick turn thinks only between tool calls, and these calls have none, so it
        // answers without a reasoning pass. Same setting as the panel's conversation.
        ...(req.quick ? { thinking: { type: 'between_tools' } } : {}),
        // Omitted entirely when the caller wants none, rather than sent as an empty
        // list: a request carrying `tools: []` reads as "there are tools and none apply".
        ...(req.tools ? { tools: req.tools } : {}),
      }),
    });

    if (!response.ok) {
      // The body carries the reason — a bad tool schema, a malformed transcript — and
      // losing it leaves a status code and no way to tell which.
      const detail = await response.text().catch(() => '');

      /*
       * A rejected key is said out loud, where everything else is not.
       *
       * `handler` turns any ordinary error into a 500 and the words "Request failed.",
       * which is right for internal detail and wrong for this: the deployment's own
       * credential has been refused, nothing the person does will change it, and the
       * operator is the only one who can act. Reported as a generic failure it cost this
       * project three rounds of investigation — a missing model, then a missing sign-in,
       * and only then the key itself, which had been invalid the whole time.
       *
       * It names the variable and not the value. An `AuthError` is passed through to the
       * caller verbatim, so nothing here may carry a secret, and nothing here does.
       */
      if (response.status === 401 || response.status === 403) {
        throw new AuthError(
          502,
          `The model refused this deployment's API key. Replace ${MODEL_KEY_ENV[0]} in the ` +
            'project environment with a current key and redeploy; nothing on this screen can fix it.',
        );
      }
      throw new Error(`Anthropic API returned ${response.status}: ${detail.slice(0, 500)}`);
    }

    const payload = (await response.json()) as {
      content?: unknown;
      stop_reason?: string;
      usage?: {
        input_tokens?: number;
        output_tokens?: number;
        cache_read_input_tokens?: number;
        cache_creation_input_tokens?: number;
      };
    };

    if (!Array.isArray(payload.content)) {
      throw new Error('Anthropic API returned no content array.');
    }

    /*
     * Reported rather than dropped. This field was discarded until 2026-10-23, so no run
     * had ever known what it cost and the only way to size one was to count the prompt by
     * hand against the token endpoint. A number that is already in the response and thrown
     * away is the cheapest measurement there is.
     */
    const u = payload.usage;
    return {
      content: payload.content as ModelReply['content'],
      stopReason: payload.stop_reason,
      usage: u
        ? {
            inputTokens: u.input_tokens ?? 0,
            outputTokens: u.output_tokens ?? 0,
            cacheReadTokens: u.cache_read_input_tokens ?? 0,
            cacheWriteTokens: u.cache_creation_input_tokens ?? 0,
          }
        : undefined,
    };
  };
}
