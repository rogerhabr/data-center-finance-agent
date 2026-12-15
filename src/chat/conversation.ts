import type { LedgerEntry, ModelInputs } from '../engine/types.js';
import type { ChatOutcome, ChatStreamEvent } from './client.js';

/**
 * What the chat panel shows, as plain data, and every change to it as a pure function.
 *
 * The panel draws this and the hook feeds it; neither decides anything. Kept apart so the
 * rules that matter can be tested without a browser:
 *
 *  - A WRITE IS APPLIED ONLY TO THE VALUE IT WAS MADE AGAINST. The server computed each
 *    change from the case it was sent. If the field moved in the meantime (a hand edit
 *    while the answer streamed), applying the chat's value would silently overwrite the
 *    person's, so the write is shown as not applied and the field is left alone.
 *  - A FAILED OR STOPPED TURN KEEPS WHAT WAS ALREADY SAID, and the question goes back in
 *    the box, so nothing typed is lost.
 *  - ONE TURN AT A TIME. A second question while one is open is refused here rather than
 *    racing the first on the server.
 */

export interface WriteView {
  section: string;
  key: string;
  before: unknown;
  after: unknown;
  /** Applied to the case, or left alone because the field had changed since the question. */
  applied: boolean;
}

export type TurnStatus = 'asking' | 'done' | 'stopped' | 'failed' | 'signin';

export interface TurnView {
  /** Local id until the server's turn id is known. */
  id: string;
  turnId: string | null;
  said: string;
  sentences: string[];
  writes: WriteView[];
  /** The tool being run, while it runs. */
  working: string | null;
  status: TurnStatus;
  /** Why a turn failed or needs sign-in, in the person's words. */
  message: string | null;
  retryable: boolean;
}

export interface ChatState {
  turns: TurnView[];
  /** What is in the box. Restored after a failure so the question is not lost. */
  draft: string;
}

export const EMPTY_CHAT: ChatState = { turns: [], draft: '' };

/** A question longer than this is refused by the server; the box stops there too. */
export const MAX_QUESTION = 1000;

export function openTurn(state: ChatState): TurnView | null {
  return state.turns.find((t) => t.status === 'asking') ?? null;
}

/** Why a question cannot be sent now, or null when it can. */
export function cannotSend(state: ChatState, said: string): string | null {
  const text = said.trim();
  if (!text) return 'Type a question first.';
  if (text.length > MAX_QUESTION) return `Keep a question under ${MAX_QUESTION} characters.`;
  if (openTurn(state)) return 'Wait for this answer, or stop it, before asking the next question.';
  return null;
}

export function startTurn(state: ChatState, id: string, said: string): ChatState {
  const turn: TurnView = {
    id,
    turnId: null,
    said: said.trim(),
    sentences: [],
    writes: [],
    working: null,
    status: 'asking',
    message: null,
    retryable: false,
  };
  return { turns: [...state.turns, turn], draft: '' };
}

function update(state: ChatState, id: string, change: (turn: TurnView) => TurnView): ChatState {
  return { ...state, turns: state.turns.map((t) => (t.id === id ? change(t) : t)) };
}

export function setTurnId(state: ChatState, id: string, turnId: string): ChatState {
  return update(state, id, (t) => ({ ...t, turnId }));
}

/** The current value of a field on the case, or undefined when the case has no such field. */
export function fieldValue(inputs: ModelInputs, section: string, key: string): unknown {
  const s = (inputs as unknown as Record<string, unknown>)[section];
  if (!s || typeof s !== 'object') return undefined;
  return (s as Record<string, unknown>)[key];
}

function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Whether a write from the server may be applied to the case as it stands now. */
export function writeApplies(inputs: ModelInputs, write: { section: string; key: string; before: unknown }): boolean {
  const current = fieldValue(inputs, write.section, write.key);
  return current !== undefined && same(current, write.before);
}

/**
 * Fold one streamed event into the turn. `applied` says what happened to a write, which
 * the hook decides against the live case; the state only records it.
 */
export function applyEvent(state: ChatState, id: string, event: ChatStreamEvent, applied = false): ChatState {
  switch (event.type) {
    case 'sentence':
      return update(state, id, (t) => ({ ...t, working: null, sentences: [...t.sentences, event.text] }));
    case 'working':
      return update(state, id, (t) => ({ ...t, working: event.tool }));
    case 'write':
      return update(state, id, (t) => ({
        ...t,
        writes: [...t.writes, { section: event.section, key: event.key, before: event.before, after: event.after, applied }],
      }));
    default:
      // Terminal events arrive as the outcome of `ask`; `finishTurn` handles them once.
      return state;
  }
}

export function finishTurn(state: ChatState, id: string, outcome: ChatOutcome): ChatState {
  const turn = state.turns.find((t) => t.id === id);
  if (!turn) return state;
  const next = update(state, id, (t) => {
    const base = { ...t, working: null };
    switch (outcome.kind) {
      case 'done':
        // The saved reply is the record. When the stream and the saved reply disagree
        // (a replay after a reconnect), the saved one wins.
        return { ...base, status: 'done', sentences: outcome.reply ? splitReply(outcome.reply, t.sentences) : t.sentences };
      case 'stopped':
        return { ...base, status: 'stopped', message: 'Stopped.' };
      case 'failed':
        return { ...base, status: 'failed', message: outcome.message, retryable: outcome.retryable };
      case 'signin':
        return { ...base, status: 'signin', message: outcome.message, retryable: true };
    }
  });
  // A question that got no answer goes back in the box, unless something new is there.
  const unanswered = outcome.kind !== 'done' && turn.sentences.length === 0;
  return unanswered && !next.draft ? { ...next, draft: turn.said } : next;
}

/** Keep the streamed sentences when they add up to the saved reply; otherwise show the saved reply. */
function splitReply(reply: string, streamed: string[]): string[] {
  return streamed.join(' ').trim() === reply.trim() ? streamed : [reply];
}

/** Earlier exchanges loaded from the server, shown above anything asked in this sitting. */
export function fromHistory(
  turns: Array<{ turnId: string; said: string; reply: string; status: string }>,
): ChatState {
  return {
    draft: '',
    turns: turns.map((t) => ({
      id: t.turnId,
      turnId: t.turnId,
      said: t.said,
      sentences: t.reply ? [t.reply] : [],
      writes: [],
      working: null,
      status: t.status === 'done' ? 'done' : t.status === 'stopped' ? 'stopped' : 'failed',
      message:
        t.status === 'done'
          ? null
          : t.status === 'stopped'
            ? 'Stopped.'
            : t.status === 'failed'
              ? 'This question got no answer.'
              : 'This answer was still being written when the page closed. Ask it again to see it.',
      retryable: false,
    })),
  };
}

/** The ledger entry for a figure set through the chat: the person said it, with no source. */
export function chatEntry(at: string = new Date().toISOString()): LedgerEntry {
  return { basis: 'estimated', source: 'Set through the case chat; no source stated', agent: 'chat', at };
}

/** Where a case's conversation id is kept in the browser: one conversation per saved case. */
export function conversationKey(modelId: string | null): string {
  return `caseChat:${modelId ?? 'unsaved'}`;
}

/** What a tool name reads as while it runs. */
export function workingLine(tool: string): string {
  switch (tool) {
    case 'read_case':
      return 'Reading the case…';
    case 'find_fields':
      return 'Finding the field…';
    case 'set_inputs':
      return 'Changing the case…';
    case 'explain':
      return 'Looking up the definition…';
    case 'read_rows':
      return 'Reading the workbook…';
    case 'run_checks':
      return 'Running the checks…';
    default:
      return 'Working…';
  }
}
