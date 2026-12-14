/**
 * Reading a model's reply: the text it carries, and whether it finished.
 *
 * Every reader here asks for one JSON object and parses it. Each held its own copy of the
 * same two steps — join the text blocks, parse — and each drew the same wrong conclusion
 * when the parse failed: "the reply was not the agreed shape". That message is only ever
 * true of a reply the model actually finished. When the token ceiling cuts one off, the
 * shape was right and the words simply stopped, in the middle of a string, leaving JSON
 * that cannot be closed and from which nothing can be salvaged.
 *
 * The difference matters to whoever reads the error. "Not the agreed shape" points at the
 * schema or the prompt and invites a hunt that finds nothing; "the reply was cut short"
 * points at the ceiling, which is the one thing that was wrong. A real tender ran into
 * exactly this: a 37,000-character document, a reader asked to quote every obligation in
 * it, and a 4,000-token ceiling meant for a single step of the agent loop.
 */

import type { ModelBlock, ModelReply } from './stepper.js';

/** The text of a reply, with every text block joined in order. */
export function textFrom(reply: ModelReply): string {
  return reply.content
    .filter((b: ModelBlock) => b.type === 'text' && typeof b.text === 'string')
    .map((b: ModelBlock) => b.text as string)
    .join('')
    .trim();
}

/** Whether the reply stopped because it reached the ceiling rather than because it was done. */
export function wasCutShort(reply: ModelReply): boolean {
  return reply.stopReason === 'max_tokens';
}

/**
 * Why a reply could not be read as the object it was asked for.
 *
 * Call this only once a parse has failed; it says which of the two it was.
 */
export function unreadableBecause(reply: ModelReply): string {
  return wasCutShort(reply)
    ? 'the reply was cut short before it was complete'
    : 'the reply was not the agreed shape';
}
