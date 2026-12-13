/**
 * The browser side of the case chat.
 *
 * One call, `ask`, takes a question to its end: the answer, a stop, or a failure the
 * person can retry with their question still in the box. Everything that can go wrong on
 * the way is handled here, so the panel only ever sees one of those outcomes:
 *
 *  - SIGN-IN FIRST, OFF THE CLOCK. The token is fetched before the turn starts. A sign-in
 *    that needs a popup can take as long as the person takes, and that is not the chat
 *    being slow; one that fails is reported as such, with the question kept.
 *  - A LOST CONNECTION IS NOT A LOST ANSWER. The server keeps generating and saving when
 *    the connection drops. The client reconnects with the last event number it saw and
 *    gets the rest of the same answer, with nothing shown twice.
 *  - SILENCE, NOT A STOPWATCH, DECIDES THE LINE IS GONE. The server sends a heartbeat every
 *    second while it works, so a long answer is never cut off for being long;
 *    only `SILENCE_MS` with no bytes at all counts as a dead connection.
 *  - THE SAME TURN, NEVER A SECOND ONE. The turn id is made here, before sending. A retry
 *    after a refused token or a dropped line reaches the same turn on the server, which
 *    replays it instead of asking the model again.
 */

export type ChatStreamEvent =
  | { type: 'sentence'; text: string }
  | { type: 'write'; section: string; key: string; before: unknown; after: unknown }
  | { type: 'working'; tool: string }
  | { type: 'done'; told: string[]; reply: string; metrics: unknown }
  | { type: 'failed'; message: string; retryable: boolean }
  | { type: 'stopped'; reply: string };

export type ChatOutcome =
  | { kind: 'done'; reply: string; told: string[] }
  | { kind: 'stopped'; reply: string }
  /** The question is kept in the box; `retryable` says whether trying again can help. */
  | { kind: 'failed'; message: string; retryable: boolean }
  | { kind: 'signin'; message: string };

export interface TokenSource {
  /** A bearer token, or null on a build with no sign-in. `fresh` asks for a renewed one. Throws if sign-in fails. */
  (options: { fresh: boolean }): Promise<string | null>;
}

export interface AskOptions {
  conversationId: string;
  said: string;
  scenario: unknown;
  modelId?: string | null;
  /** Called with each event once, in order, as it arrives. */
  onEvent: (event: ChatStreamEvent) => void;
  /** Called with the turn id as soon as it exists, so the panel can offer Stop. */
  onTurn?: (turnId: string) => void;
}

export interface ChatClientDeps {
  token: TokenSource;
  fetch?: typeof fetch;
  base?: string;
  /** No bytes for this long means the connection is gone. */
  silenceMs?: number;
  maxReconnects?: number;
  backoffMs?: (attempt: number) => number;
  newId?: () => string;
  sleep?: (ms: number) => Promise<void>;
}

export const SILENCE_MS = 15_000;
export const MAX_RECONNECTS = 5;

const LOST_LINE = "I lost the connection and couldn't get it back. Your question is kept: try it again.";
const SIGNIN_LINE = "I couldn't confirm your sign-in, so nothing was sent. Your question is kept.";

function randomId(): string {
  const bytes = new Uint8Array(12);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function terminal(e: ChatStreamEvent): e is Extract<ChatStreamEvent, { type: 'done' | 'failed' | 'stopped' }> {
  return e.type === 'done' || e.type === 'failed' || e.type === 'stopped';
}

function outcomeOf(e: Extract<ChatStreamEvent, { type: 'done' | 'failed' | 'stopped' }>): ChatOutcome {
  if (e.type === 'done') return { kind: 'done', reply: e.reply, told: e.told };
  if (e.type === 'stopped') return { kind: 'stopped', reply: e.reply };
  return { kind: 'failed', message: e.message, retryable: e.retryable };
}

/** What one connection ended with. */
type Read =
  | { end: 'terminal'; outcome: ChatOutcome }
  /** The stream ended or went silent before the turn did: reconnect. */
  | { end: 'lost' }
  | { end: 'unauthorized' }
  | { end: 'refused'; outcome: ChatOutcome };

export function chatClient(deps: ChatClientDeps) {
  const doFetch = deps.fetch ?? globalThis.fetch.bind(globalThis);
  const base = deps.base ?? '/api/agent';
  const silenceMs = deps.silenceMs ?? SILENCE_MS;
  const maxReconnects = deps.maxReconnects ?? MAX_RECONNECTS;
  const backoff = deps.backoffMs ?? ((n: number) => Math.min(8_000, 500 * 2 ** n));
  const newId = deps.newId ?? randomId;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));

  async function headers(token: string | null, json: boolean): Promise<Record<string, string>> {
    const h: Record<string, string> = {};
    if (json) h['Content-Type'] = 'application/json';
    if (token) h.Authorization = `Bearer ${token}`;
    return h;
  }

  /** Reads one connection's event stream, handing on only events not seen before. */
  async function read(open: (signal: AbortSignal) => Promise<Response>, seen: { last: number }, onEvent: AskOptions['onEvent']): Promise<Read> {
    const controller = new AbortController();
    let silent: ReturnType<typeof setTimeout> | null = null;
    const quiet = () => {
      if (silent) clearTimeout(silent);
      silent = setTimeout(() => controller.abort(), silenceMs);
    };
    quiet();
    try {
      let response: Response;
      try {
        response = await open(controller.signal);
      } catch {
        return { end: 'lost' };
      }
      if (response.status === 401) return { end: 'unauthorized' };
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { error?: string };
        const message = body.error ?? `The chat answered ${response.status}.`;
        // A server error may pass; a refusal of the request itself will not.
        const retryable = response.status >= 500 && response.status !== 501;
        if (response.status >= 500 && retryable) return { end: 'lost' };
        return { end: 'refused', outcome: { kind: 'failed', message, retryable } };
      }
      if (!response.body) return { end: 'lost' };
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      for (;;) {
        let chunk: Awaited<ReturnType<typeof reader.read>>;
        try {
          chunk = await reader.read();
        } catch {
          return { end: 'lost' };
        }
        if (chunk.done) return { end: 'lost' };
        quiet();
        buffer += decoder.decode(chunk.value, { stream: true });
        let cut: number;
        while ((cut = buffer.indexOf('\n\n')) >= 0) {
          const block = buffer.slice(0, cut);
          buffer = buffer.slice(cut + 2);
          let seq: number | null = null;
          let data: string | null = null;
          for (const line of block.split('\n')) {
            if (line.startsWith('id: ')) seq = Number(line.slice(4));
            else if (line.startsWith('data: ')) data = line.slice(6);
          }
          if (data === null) continue; // a heartbeat
          const event = JSON.parse(data) as ChatStreamEvent;
          // An event with no number is the server failing on this connection, not the turn ending.
          if (seq === null) return { end: 'lost' };
          if (seq <= seen.last) continue;
          seen.last = seq;
          onEvent(event);
          if (terminal(event)) {
            controller.abort();
            return { end: 'terminal', outcome: outcomeOf(event) };
          }
        }
      }
    } finally {
      if (silent) clearTimeout(silent);
    }
  }

  async function ask(options: AskOptions): Promise<ChatOutcome> {
    let token: string | null;
    try {
      token = await deps.token({ fresh: false });
    } catch {
      return { kind: 'signin', message: SIGNIN_LINE };
    }
    const turnId = newId();
    options.onTurn?.(turnId);
    const seen = { last: 0 };
    const body = JSON.stringify({
      conversationId: options.conversationId,
      turnId,
      said: options.said,
      scenario: options.scenario,
      modelId: options.modelId ?? null,
    });
    let renewed = false;
    let started = false;
    for (let attempt = 0; attempt <= maxReconnects; ) {
      const auth = await headers(token, !started);
      const open = started
        ? (signal: AbortSignal) =>
            doFetch(
              `${base}/chat-events?conversationId=${encodeURIComponent(options.conversationId)}&turnId=${encodeURIComponent(turnId)}&after=${seen.last}`,
              { method: 'GET', headers: auth, signal },
            )
        : (signal: AbortSignal) => doFetch(`${base}/chat`, { method: 'POST', headers: auth, body, signal });
      const result = await read(open, seen, options.onEvent);
      if (result.end === 'terminal' || result.end === 'refused') return result.outcome;
      if (result.end === 'unauthorized') {
        // Once, with a renewed token, for the same turn. A second refusal is a sign-in problem.
        if (renewed) return { kind: 'signin', message: SIGNIN_LINE };
        renewed = true;
        try {
          token = await deps.token({ fresh: true });
        } catch {
          return { kind: 'signin', message: SIGNIN_LINE };
        }
        continue;
      }
      // Lost: the POST may or may not have reached the server, and resending it with the
      // same turn id is safe either way, so the first reconnect repeats the POST until an
      // event has been seen; after that the rest is read from where it stopped.
      started = seen.last > 0;
      attempt += 1;
      if (attempt > maxReconnects) break;
      await sleep(backoff(attempt - 1));
      try {
        token = await deps.token({ fresh: false });
      } catch {
        return { kind: 'signin', message: SIGNIN_LINE };
      }
    }
    return { kind: 'failed', message: LOST_LINE, retryable: true };
  }

  async function stop(conversationId: string, turnId: string): Promise<void> {
    const token = await deps.token({ fresh: false }).catch(() => null);
    await doFetch(`${base}/chat-stop`, {
      method: 'POST',
      headers: await headers(token, true),
      body: JSON.stringify({ conversationId, turnId }),
    }).catch(() => undefined);
  }

  async function history(conversationId: string): Promise<Array<{ turnId: string; said: string; reply: string; status: string }>> {
    const token = await deps.token({ fresh: false });
    const response = await doFetch(`${base}/chat-history?conversationId=${encodeURIComponent(conversationId)}`, {
      method: 'GET',
      headers: await headers(token, false),
    });
    if (response.status === 404) return [];
    if (!response.ok) throw new Error(`The chat answered ${response.status}.`);
    return ((await response.json()) as { turns: Array<{ turnId: string; said: string; reply: string; status: string }> }).turns;
  }

  return { ask, stop, history, newId };
}

export type ChatClient = ReturnType<typeof chatClient>;
