import { EventEmitter } from 'node:events';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import type { Pool } from 'pg';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultInputs } from '../../../src/engine/defaults.js';
import { runModel } from '../../../src/engine/model.js';
import { chatClient, type ChatStreamEvent, type TokenSource } from '../../../src/chat/client.js';
import { freshPool } from '../../_lib/__tests__/support/testPool.js';
import { scripted, type Round } from '../../_lib/chat/__tests__/script.js';
import type { ChatModel } from '../../_lib/chat/turn.js';

/**
 * The browser client against the real route, end to end, through a fetch that streams
 * bytes as the server writes them. Only sign-in, the database handle and the model are
 * stubbed. This is where a dropped line, a silent line, a slow sign-in and a refused
 * token are shown to end in the right outcome with the question asked of the model once.
 */

const state = vi.hoisted(() => ({
  pool: null as unknown as Pool,
  model: null as ChatModel | null,
  calls: 0,
  /** Tokens the route accepts. */
  valid: new Set<string>(['token-1']),
}));

vi.mock('../../_lib/db.js', async () => {
  const actual = await vi.importActual<typeof import('../../_lib/db.js')>('../../_lib/db.js');
  return { ...actual, db: () => state.pool, ensureSchema: async () => undefined };
});
vi.mock('../../_lib/auth.js', async () => {
  const actual = await vi.importActual<typeof import('../../_lib/auth.js')>('../../_lib/auth.js');
  return {
    ...actual,
    authenticate: async (header: string | undefined) => {
      const token = header?.replace(/^Bearer /, '') ?? '';
      if (!state.valid.has(token)) throw new actual.AuthError(401, 'Sign in again.');
      return { oid: 'o-roger', email: 'roger@gdh', name: 'Roger', isAdmin: true };
    },
  };
});
vi.mock('../../_lib/modelKey.js', async () => {
  const actual = await vi.importActual<typeof import('../../_lib/modelKey.js')>('../../_lib/modelKey.js');
  return { ...actual, modelKeyFromEnv: () => 'test-key' };
});
vi.mock('../../_lib/chat/model.js', () => ({
  anthropicChat: () => (req: Parameters<ChatModel>[0]) => {
    state.calls += 1;
    return state.model!(req);
  },
}));

const { default: route } = await import('../[action].js');

/** A response whose writes go straight into a byte stream, so the client reads them as they happen. */
class StreamingResponse extends EventEmitter {
  statusCode = 200;
  headers: Record<string, string> = {};
  writableEnded = false;
  private controller!: ReadableStreamDefaultController<Uint8Array>;
  readonly stream = new ReadableStream<Uint8Array>({
    start: (c) => {
      this.controller = c;
    },
  });
  private ready!: (r: Response) => void;
  readonly response = new Promise<Response>((r) => {
    this.ready = r;
  });
  private events = 0;
  private dropped = false;
  constructor(private dropAfterEvents: number | null) {
    super();
  }
  status(code: number): this {
    this.statusCode = code;
    return this;
  }
  setHeader(name: string, value: string): this {
    this.headers[name.toLowerCase()] = value;
    return this;
  }
  flushHeaders(): void {
    this.ready(new Response(this.stream, { status: this.statusCode, headers: this.headers }));
  }
  send(payload: string): this {
    this.writableEnded = true;
    this.ready(new Response(payload, { status: this.statusCode, headers: this.headers }));
    return this;
  }
  write(chunk: string): boolean {
    if (this.dropped) return false;
    this.controller.enqueue(new TextEncoder().encode(chunk));
    if (chunk.startsWith('id: ')) this.events += 1;
    if (this.dropAfterEvents !== null && this.events >= this.dropAfterEvents) {
      // The phone in the lift: the client's read fails, the server sees the socket close.
      this.dropped = true;
      this.controller.error(new TypeError('network error'));
      this.emit('close');
    }
    return true;
  }
  end(): void {
    this.writableEnded = true;
    if (!this.dropped) this.controller.close();
    this.emit('close');
  }
}

interface Net {
  fetch: typeof fetch;
  requests: Array<{ action: string; status?: number }>;
  /** Drop the connection of the n-th request (0-based) after this many events. */
  drop: Map<number, number>;
  /** Make the n-th request hang with no bytes until aborted. */
  silent: Set<number>;
  /** Server runs still in flight, so a test can wait for them. */
  inflight: Promise<void>[];
}

function network(): Net {
  const net: Net = { requests: [], drop: new Map(), silent: new Set(), inflight: [], fetch: null as unknown as typeof fetch };
  net.fetch = (async (input: string | URL, init?: RequestInit) => {
    const n = net.requests.length;
    const url = new URL(String(input), 'https://test.local');
    const action = url.pathname.split('/').pop()!;
    net.requests.push({ action });
    if (net.silent.has(n)) {
      return new Response(
        new ReadableStream({
          start(c) {
            init?.signal?.addEventListener('abort', () => c.error(new DOMException('aborted', 'AbortError')));
          },
        }),
        { status: 200 },
      );
    }
    const query: Record<string, string> = { action };
    url.searchParams.forEach((v, k) => (query[k] = v));
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const res = new StreamingResponse(net.drop.get(n) ?? null);
    init?.signal?.addEventListener('abort', () => res.emit('close'));
    const req = {
      method: init?.method ?? 'GET',
      query,
      headers: { authorization: headers.Authorization },
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    };
    net.inflight.push(route(req as unknown as VercelRequest, res as unknown as VercelResponse));
    const response = await res.response;
    net.requests[n]!.status = response.status;
    return response;
  }) as typeof fetch;
  return net;
}

function script(rounds: Round[]) {
  const s = scripted(rounds);
  state.model = s.model;
  return s;
}

const scenario = defaultInputs('dubai');
const CONV = 'conv_client_001';
const fixedToken: TokenSource = async () => 'token-1';
const noSleep = async () => undefined;

function collect() {
  const events: ChatStreamEvent[] = [];
  return { events, onEvent: (e: ChatStreamEvent) => events.push(e) };
}
const said = (events: ChatStreamEvent[]) => events.filter((e) => e.type === 'sentence').map((e) => (e as { text: string }).text);

beforeEach(async () => {
  state.pool = await freshPool();
  state.calls = 0;
  state.valid = new Set(['token-1']);
});

describe('a turn through the client', () => {
  it('ends in done, with every sentence shown once and in order', async () => {
    script([{ text: 'One. Two. Three.' }]);
    const net = network();
    const client = chatClient({ token: fixedToken, fetch: net.fetch, sleep: noSleep });
    const { events, onEvent } = collect();
    const outcome = await client.ask({ conversationId: CONV, said: 'count', scenario, onEvent });
    expect(outcome).toEqual({ kind: 'done', reply: 'One. Two. Three.', told: [] });
    expect(said(events)).toEqual(['One.', 'Two.', 'Three.']);
  });

  it('carries twelve questions in a row, applying each change before the next', async () => {
    const net = network();
    const client = chatClient({ token: fixedToken, fetch: net.fetch, sleep: noSleep });
    let caseNow = structuredClone(scenario);
    for (let i = 1; i <= 12; i += 1) {
      const tenor = 9 + i;
      const after = structuredClone(caseNow);
      after.finance.debtTenorYears = tenor;
      const irr = `${runModel(after).equityIrrWithTvPct!.toFixed(2)}%`;
      const { requests } = script([
        { tools: [{ name: 'set_inputs', input: { section: 'finance', values: { debtTenorYears: tenor }, why: 'asked' } }] },
        { text: `The tenor is now ${tenor} years. The equity return, with the terminal value, is ${irr}.` },
      ]);
      const { events, onEvent } = collect();
      const outcome = await client.ask({ conversationId: CONV, said: `make the tenor ${tenor} years`, scenario: caseNow, onEvent });
      expect(outcome.kind).toBe('done');
      expect(requests[0]!.messages.filter((m) => m.role === 'assistant')).toHaveLength(i - 1);
      for (const e of events) {
        if (e.type === 'write') (caseNow as unknown as Record<string, Record<string, unknown>>)[e.section]![e.key] = e.after;
      }
      caseNow = structuredClone(caseNow);
    }
    expect(caseNow.finance.debtTenorYears).toBe(21);
    expect(await client.history(CONV)).toHaveLength(12);
    expect(state.calls).toBe(24);
  });
});

describe('a bad line', () => {
  it('gets the rest of the answer after the connection drops, shows nothing twice, asks the model once', async () => {
    script([{ text: 'One. Two. Three. Four. Five.', delayMs: 3 }]);
    const net = network();
    net.drop.set(0, 2);
    const client = chatClient({ token: fixedToken, fetch: net.fetch, sleep: noSleep });
    const { events, onEvent } = collect();
    const outcome = await client.ask({ conversationId: CONV, said: 'count', scenario, onEvent });
    expect(outcome.kind).toBe('done');
    expect(said(events)).toEqual(['One.', 'Two.', 'Three.', 'Four.', 'Five.']);
    expect(net.requests.map((r) => r.action)).toEqual(['chat', 'chat-events']);
    expect(state.calls).toBe(1);
  });

  it('treats a silent line as gone and reconnects, resending the same turn', async () => {
    script([{ text: 'Hello.' }]);
    const net = network();
    net.silent.add(0);
    const client = chatClient({ token: fixedToken, fetch: net.fetch, sleep: noSleep, silenceMs: 50 });
    const { events, onEvent } = collect();
    const outcome = await client.ask({ conversationId: CONV, said: 'hello', scenario, onEvent });
    expect(outcome.kind).toBe('done');
    expect(said(events)).toEqual(['Hello.']);
    expect(net.requests.map((r) => r.action)).toEqual(['chat', 'chat']);
    expect(state.calls).toBe(1);
  });

  it('gives up after its reconnects with the question kept, and says so plainly', async () => {
    script([{ text: 'Hello.' }]);
    const net = network();
    for (let i = 0; i < 10; i += 1) net.silent.add(i);
    const client = chatClient({ token: fixedToken, fetch: net.fetch, sleep: noSleep, silenceMs: 10, maxReconnects: 3 });
    const outcome = await client.ask({ conversationId: CONV, said: 'hello', scenario, onEvent: () => undefined });
    expect(outcome).toEqual({ kind: 'failed', message: expect.stringMatching(/question is kept/), retryable: true });
    expect(net.requests).toHaveLength(4);
  });
});

describe('sign-in', () => {
  it('does not count a slow sign-in against the line', async () => {
    script([{ text: 'Hello.' }]);
    const net = network();
    const slow: TokenSource = async () => {
      await new Promise((r) => setTimeout(r, 150));
      return 'token-1';
    };
    const client = chatClient({ token: slow, fetch: net.fetch, sleep: noSleep, silenceMs: 50 });
    const outcome = await client.ask({ conversationId: CONV, said: 'hello', scenario, onEvent: () => undefined });
    expect(outcome.kind).toBe('done');
    expect(net.requests).toHaveLength(1);
  });

  it('renews a refused token once and sends the same turn again', async () => {
    script([{ text: 'Hello.' }]);
    state.valid = new Set(['token-2']);
    const asked: boolean[] = [];
    const renewing: TokenSource = async ({ fresh }) => {
      asked.push(fresh);
      return fresh ? 'token-2' : 'token-1';
    };
    const net = network();
    const client = chatClient({ token: renewing, fetch: net.fetch, sleep: noSleep });
    const outcome = await client.ask({ conversationId: CONV, said: 'hello', scenario, onEvent: () => undefined });
    expect(outcome.kind).toBe('done');
    expect(asked).toEqual([false, true]);
    expect(net.requests.map((r) => r.status)).toEqual([401, 200]);
    expect(state.calls).toBe(1);
  });

  it('keeps the question and sends nothing when sign-in fails', async () => {
    const net = network();
    const failing: TokenSource = async () => {
      throw new Error('popup closed');
    };
    const client = chatClient({ token: failing, fetch: net.fetch, sleep: noSleep });
    const outcome = await client.ask({ conversationId: CONV, said: 'hello', scenario, onEvent: () => undefined });
    expect(outcome.kind).toBe('signin');
    expect(net.requests).toHaveLength(0);
  });
});

describe('stop and retry', () => {
  it('stops a running answer and keeps what was said', async () => {
    script([{ text: 'One. Two. Three. Four. Five. Six. Seven. Eight. Nine. Ten. Eleven. Twelve.', delayMs: 250 }]);
    const net = network();
    const client = chatClient({ token: fixedToken, fetch: net.fetch, sleep: noSleep });
    let turn = '';
    const asking = client.ask({ conversationId: CONV, said: 'count', scenario, onEvent: () => undefined, onTurn: (t) => (turn = t) });
    await new Promise((r) => setTimeout(r, 400));
    await client.stop(CONV, turn);
    const outcome = await asking;
    expect(outcome.kind).toBe('stopped');
    const history = await client.history(CONV);
    expect(history[0]!.status).toBe('stopped');
  }, 15_000);

  it('answers on retry after a failed turn, with the failure kept out of the conversation', async () => {
    script([{ error: new Error('overloaded') }]);
    const net = network();
    const client = chatClient({ token: fixedToken, fetch: net.fetch, sleep: noSleep });
    const failed = await client.ask({ conversationId: CONV, said: 'hello', scenario, onEvent: () => undefined });
    expect(failed).toMatchObject({ kind: 'failed', retryable: true });
    const { requests } = script([{ text: 'Hello.' }]);
    const retried = await client.ask({ conversationId: CONV, said: 'hello', scenario, onEvent: () => undefined });
    expect(retried.kind).toBe('done');
    expect(requests[0]!.messages.filter((m) => m.role === 'user')).toHaveLength(1);
  });

  it('reports a refusal of the request as not worth retrying', async () => {
    const net = network();
    const client = chatClient({ token: fixedToken, fetch: net.fetch, sleep: noSleep });
    const outcome = await client.ask({ conversationId: CONV, said: 'x'.repeat(1001), scenario, onEvent: () => undefined });
    expect(outcome).toEqual({ kind: 'failed', message: 'That was too long.', retryable: false });
  });
});
