import Anthropic from '@anthropic-ai/sdk';
import { AuthError } from '../auth.js';
import { MODEL_KEY_ENV } from '../modelKey.js';
import { AGENT_MODEL } from '../agent/anthropic.js';
import type { ChatBlock, ChatModel, ChatModelEvent, ChatUsage } from './turn.js';

/*
 * The streaming client for the case chat.
 *
 * Text is handed on as it arrives, so a sentence is checked and shown while the next is
 * still being written. The model is the agent's model, so there is one pin to move.
 * Thinking runs only between tool calls and effort is low: this is conversation, where a
 * quick plain answer is the product and the figures come from tools, not from reasoning.
 *
 * Caching: the system prompt and the last tool carry breakpoints here; the turn adds the
 * newest question and a moving one on the last message. The case summary sits after the
 * question, so it never invalidates the history before it.
 */

/** Answers are short; this is the ceiling for an explanation, not a target. */
export const CHAT_MAX_TOKENS = 1_500;

function usageOf(u: Anthropic.Usage | undefined): ChatUsage {
  return {
    inputTokens: u?.input_tokens ?? 0,
    outputTokens: u?.output_tokens ?? 0,
    cacheReadTokens: u?.cache_read_input_tokens ?? 0,
    cacheWriteTokens: u?.cache_creation_input_tokens ?? 0,
  };
}

export function anthropicChat(apiKey: string): ChatModel {
  // The base URL is pinned so a stray ANTHROPIC_BASE_URL cannot redirect it. One retry: the
  // runner owns the turn's time budget and a second silent retry would eat it.
  const client = new Anthropic({ apiKey, baseURL: 'https://api.anthropic.com', maxRetries: 1 });

  return async function* chat(req): AsyncGenerator<ChatModelEvent> {
    const stream = client.messages.stream(
      {
        model: AGENT_MODEL,
        max_tokens: CHAT_MAX_TOKENS,
        thinking: { type: 'between_tools' },
        output_config: { effort: 'low' },
        system: [{ type: 'text', text: req.system, cache_control: { type: 'ephemeral' } }],
        tools: req.tools.map((t, i) => (i === req.tools.length - 1 ? { ...t, cache_control: { type: 'ephemeral' as const } } : t)),
        messages: req.messages,
      } as Anthropic.MessageStreamParams,
      { signal: req.signal },
    );

    let finished = false;
    try {
      for await (const event of stream) {
        if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
          yield { type: 'text', text: event.delta.text };
        }
      }
      const message = await stream.finalMessage();
      const blocks: ChatBlock[] = [];
      for (const b of message.content) {
        if (b.type === 'text') blocks.push({ type: 'text', text: b.text });
        else if (b.type === 'tool_use') {
          const input = b.input && typeof b.input === 'object' && !Array.isArray(b.input) ? (b.input as Record<string, unknown>) : {};
          blocks.push({ type: 'tool_use', id: b.id, name: b.name, input });
        }
      }
      finished = true;
      yield {
        type: 'end',
        content: message.content as unknown as Anthropic.ContentBlockParam[],
        blocks,
        stopReason: message.stop_reason ?? null,
        usage: usageOf(message.usage),
      };
    } catch (error) {
      if (req.signal.aborted) return;
      if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
        throw new AuthError(
          502,
          `The model refused this deployment's API key. Replace ${MODEL_KEY_ENV[0]} in the project environment with a current key and redeploy.`,
        );
      }
      throw error;
    } finally {
      // Leaving the loop early is how the sentence gate stops a reply; the request goes with it.
      if (!finished) stream.abort();
    }
  };
}
