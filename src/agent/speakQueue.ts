/*
 * Speaking an answer sentence by sentence, as it streams.
 *
 * The browser's synthesiser queues utterances on its own; what it cannot know is whether
 * more sentences are coming. The microphone must reopen when the LAST sentence has been
 * spoken and the answer is complete, not when the first utterance ends while the second
 * is still on its way from the server, or Rodge hears himself. This is that bookkeeping,
 * kept pure so it is tested without a browser.
 */
export interface SpeakQueue {
  /** Utterances handed to the synthesiser and not yet finished. */
  pending: number;
  /** No more sentences are coming for this answer. */
  closed: boolean;
}

export const openQueue = (): SpeakQueue => ({ pending: 0, closed: false });
export const queued = (q: SpeakQueue): SpeakQueue => ({ ...q, pending: q.pending + 1 });
export const spokeOne = (q: SpeakQueue): SpeakQueue => ({ ...q, pending: Math.max(0, q.pending - 1) });
export const closeQueue = (q: SpeakQueue): SpeakQueue => ({ ...q, closed: true });
/** The answer is over and nothing is still being said: the microphone may open. */
export const drained = (q: SpeakQueue): boolean => q.closed && q.pending === 0;
