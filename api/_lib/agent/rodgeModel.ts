import Anthropic from '@anthropic-ai/sdk';
import { AuthError } from '../auth.js';
import { MODEL_KEY_ENV } from '../modelKey.js';
import { AGENT_MODEL } from './anthropic.js';
import type { ChatBlock, ChatModel, ChatModelEvent } from './rodgeChat.js';

/*
 * The streaming client for the conversation.
 *
 * The rest of api/ calls the API with a blocking fetch, which is right for the agent's
 * steps and wrong for talk: a person waits for the whole answer before the first word.
 * Here the SDK streams, and text is handed on as it arrives so a sentence can be checked
 * and spoken while the next is still being written.
 *
 * The model is the agent's model, so there is one pin to move. Thinking is off between
 * tool calls and effort is low: this is conversation, where a quick plain answer is the
 * product, and the figures come from tools rather than from reasoning.
 */

/** Spoken answers are short; this is the ceiling for an explanation, not a target. */
export const CHAT_MAX_TOKENS = 1_500;

export function anthropicChat(apiKey: string): ChatModel {
  // The base URL is pinned: the SDK would otherwise follow ANTHROPIC_BASE_URL from the
  // environment, which on a developer's machine can point somewhere else entirely.
  const client = new Anthropic({ apiKey, baseURL: 'https://api.anthropic.com', maxRetries: 1 });

  return async function* chat(req): AsyncGenerator<ChatModelEvent> {
    const stream = client.messages.stream(
      {
        model: AGENT_MODEL,
        max_tokens: CHAT_MAX_TOKENS,
        thinking: { type: 'between_tools' },
        output_config: { effort: 'low' },
        system: [
          { type: 'text', text: req.system, cache_control: { type: 'ephemeral' } },
          { type: 'text', text: req.context },
        ],
        tools: req.tools.map((t, i) => ({
          name: t.name,
          description: t.description,
          input_schema: t.input_schema as Anthropic.Tool.InputSchema,
          ...(i === req.tools.length - 1 ? { cache_control: { type: 'ephemeral' as const } } : {}),
        })),
        messages: req.messages as Anthropic.MessageParam[],
      },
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
      yield { type: 'end', content: message.content as unknown[], blocks, stopReason: message.stop_reason ?? null };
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
