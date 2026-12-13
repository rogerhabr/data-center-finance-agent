/*
 * Reading Rodge's streamed answer in the browser.
 *
 * The server sends one JSON object per server-sent event (api/_lib/agent/rodgeChat.ts).
 * This file turns the byte stream into those events and drives one turn, with the one
 * property the old panel lacked: however the turn ends (an answer, an error, a dropped
 * connection, a server that goes quiet, the person talking over him) `end` is called
 * exactly once. That call is what reopens the microphone, so a turn that cannot fail to
 * call it is a conversation that cannot stall on a closed microphone.
 */

export type ChatStreamEvent =
  | { type: 'sentence'; text: string }
  | { type: 'write'; section: string; key: string; before: unknown; after: unknown }
  | { type: 'working'; tool: string }
  | { type: 'done'; told: string[] }
  | { type: 'error'; message: string };

/** Splits server-sent events out of a growing buffer. Returns the events and what is left. */
export function parseEvents(buffer: string): { events: ChatStreamEvent[]; rest: string } {
  const events: ChatStreamEvent[] = [];
  const blocks = buffer.split(/\r?\n\r?\n/);
  const rest = blocks.pop() ?? '';
  for (const block of blocks) {
    const data = block
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).replace(/^ /, ''))
      .join('\n');
    if (!data) continue;
    try {
      const parsed = JSON.parse(data) as { type?: unknown };
      if (parsed && typeof parsed === 'object' && typeof parsed.type === 'string') events.push(parsed as ChatStreamEvent);
    } catch {
      // A malformed event is dropped, not fatal: the next one may be fine, and `end` still comes.
    }
  }
  return { events, rest };
}

export interface ChatHandlers {
  sentence: (text: string) => void;
  write: (event: Extract<ChatStreamEvent, { type: 'write' }>) => void;
  working?: (tool: string) => void;
  /** Called once, last, whatever happened. `failure` is set when the turn did not finish. */
  end: (outcome: { told: string[] | null; failure: unknown; spoke: boolean }) => void;
}

/** No event for this long and the turn is over: a stream that goes quiet must not hold the microphone. */
export const CHAT_IDLE_MS = 30_000;

/**
 * One turn: open the stream, hand each event on, and end exactly once.
 *
 * `open` is injected so the tests drive a scripted stream; the panel passes `openChat`.
 */
export async function driveChat(
  open: (signal: AbortSignal) => Promise<Response>,
  handlers: ChatHandlers,
  signal: AbortSignal,
  idleMs: number = CHAT_IDLE_MS,
): Promise<void> {
  let told: string[] | null = null;
  let failure: unknown = null;
  let spoke = false;
  let ended = false;
  const end = () => {
    if (ended) return;
    ended = true;
    handlers.end({ told, failure, spoke });
  };

  const controller = new AbortController();
  const onAbort = () => controller.abort();
  signal.addEventListener('abort', onAbort, { once: true });
  let idle: ReturnType<typeof setTimeout> | null = null;
  const arm = () => {
    if (idle) clearTimeout(idle);
    idle = setTimeout(() => {
      failure = failure ?? new Error('Rodge stopped answering.');
      controller.abort();
    }, idleMs);
  };

  try {
    arm();
    const response = await open(controller.signal);
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      arm();
      buffer += decoder.decode(value, { stream: true });
      const parsed = parseEvents(buffer);
      buffer = parsed.rest;
      for (const event of parsed.events) {
        if (signal.aborted) break;
        switch (event.type) {
          case 'sentence':
            if (typeof event.text === 'string' && event.text.trim()) {
              spoke = true;
              handlers.sentence(event.text);
            }
            break;
          case 'write':
            handlers.write(event);
            break;
          case 'working':
            handlers.working?.(event.tool);
            break;
          case 'done':
            told = Array.isArray(event.told) ? event.told : [];
            break;
          case 'error':
            failure = new Error(event.message);
            break;
        }
      }
    }
    if (told === null && failure === null && !signal.aborted) failure = new Error('The answer was cut off.');
  } catch (error) {
    failure = failure ?? error;
  } finally {
    if (idle) clearTimeout(idle);
    signal.removeEventListener('abort', onAbort);
    end();
  }
}
