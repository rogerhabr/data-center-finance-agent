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

/**
 * The names the model key is stored under, in one place.
 *
 * Three scripts each kept their own list and they disagreed: `rodge:live` and
 * `extract-live` accepted all three, `harness:eval` accepted two, and the environment
 * happened to provide the one it did not. A resume of a 126-case run bailed on a key that
 * was sitting right there. Two copies of one list is the same defect as two copies of one
 * number, and the compiler cannot catch it when the copies are string literals.
 *
 * ANTHROPIC_API_KEY is what the serverless functions read. The other two are the same key
 * under names a host has no reason to withhold from a session.
 */
export const MODEL_KEY_ENV = ['ANTHROPIC_API_KEY', 'RODGE_ANTHROPIC_KEY', 'RODGE_API_KEY'] as const;

/** The first of those that is set, or undefined. Never a fallback to a fake key. */
export function modelKeyFromEnv(env: Record<string, string | undefined> = process.env): string | undefined {
  for (const name of MODEL_KEY_ENV) {
    const value = env[name];
    if (value) return value;
  }
  return undefined;
}

/** What to tell somebody who has none of them set. */
export function noModelKeyMessage(what: string): string {
  return (
    `${what} needs the model key. None of ${MODEL_KEY_ENV.join(', ')} is set in this session.\n` +
    'A variable added to the environment reaches a new session rather than this one.'
  );
}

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
