import type { ChatBlock, ChatModel, ChatModelRequest } from '../turn.js';

/**
 * A scripted model, as everywhere in this repository: what is under test is the machinery
 * around the model, not the model. Each round is one model call: text that streams in small
 * pieces, then optionally tool calls. Every request is recorded, so a test can see what the
 * model was shown.
 */
export interface Round {
  text?: string;
  tools?: Array<{ name: string; input: Record<string, unknown> }>;
  stopReason?: string;
  /** Milliseconds to wait before each piece of text, to make a slow model. */
  delayMs?: number;
  /** Throws instead of answering, like a refused key or a dropped API connection. */
  error?: Error;
}

export function scripted(rounds: Round[] | ((n: number, req: ChatModelRequest) => Round)): {
  model: ChatModel;
  requests: ChatModelRequest[];
} {
  const requests: ChatModelRequest[] = [];
  let n = 0;
  const model: ChatModel = async function* (req) {
    // A snapshot, because the turn keeps appending to the same array.
    requests.push({ ...req, messages: structuredClone(req.messages) });
    const round = typeof rounds === 'function' ? rounds(n++, req) : rounds[n++];
    if (!round) throw new Error(`The script has no round ${n}.`);
    if (round.error) throw round.error;
    const text = round.text ?? '';
    // In pieces of seven characters, so sentences and figures straddle the deltas.
    for (let i = 0; i < text.length; i += 7) {
      if (round.delayMs) await new Promise((r) => setTimeout(r, round.delayMs));
      if (req.signal.aborted) return;
      yield { type: 'text', text: text.slice(i, i + 7) };
    }
    const blocks: ChatBlock[] = [
      ...(text ? [{ type: 'text' as const, text }] : []),
      ...(round.tools ?? []).map((t, i) => ({ type: 'tool_use' as const, id: `tu_${n}_${i}`, name: t.name, input: t.input })),
    ];
    yield {
      type: 'end',
      content: blocks as never,
      blocks,
      stopReason: round.stopReason ?? (round.tools?.length ? 'tool_use' : 'end_turn'),
      usage: { inputTokens: 100, outputTokens: 20, cacheReadTokens: n > 1 ? 80 : 0, cacheWriteTokens: n > 1 ? 0 : 80 },
    };
  };
  return { model, requests };
}
