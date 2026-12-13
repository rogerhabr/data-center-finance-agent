import type { VercelRequest } from '@vercel/node';
import type { Pool } from 'pg';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultInputs } from '../../../src/engine/defaults.js';
import { runModel } from '../../../src/engine/model.js';
import { freshPool } from '../../_lib/__tests__/support/testPool.js';
import { FakeResponse } from '../../_lib/chat/__tests__/sse.js';
import { scripted, type Round } from '../../_lib/chat/__tests__/script.js';
import type { ChatModel } from '../../_lib/chat/turn.js';

/**
 * The case chat through the real /api/agent handler. Sign-in, the database handle and the
 * model are stubbed; the route, the store, the runner, the turn and the figure check run
 * for real against the schema.
 */

const state = vi.hoisted(() => ({
  pool: null as unknown as Pool,
  principal: null as unknown,
  model: null as ChatModel | null,
  calls: 0,
  key: 'test-key' as string | undefined,
}));

vi.mock('../../_lib/db.js', async () => {
  const actual = await vi.importActual<typeof import('../../_lib/db.js')>('../../_lib/db.js');
  return { ...actual, db: () => state.pool, ensureSchema: async () => undefined };
});
vi.mock('../../_lib/auth.js', async () => {
  const actual = await vi.importActual<typeof import('../../_lib/auth.js')>('../../_lib/auth.js');
  return { ...actual, authenticate: async () => state.principal };
});
vi.mock('../../_lib/modelKey.js', async () => {
  const actual = await vi.importActual<typeof import('../../_lib/modelKey.js')>('../../_lib/modelKey.js');
  return { ...actual, modelKeyFromEnv: () => state.key };
});
vi.mock('../../_lib/chat/model.js', () => ({
  anthropicChat: () => {
    const inner = state.model!;
    return (req: Parameters<ChatModel>[0]) => {
      state.calls += 1;
      return inner(req);
    };
  },
}));

const { default: route } = await import('../[action].js');

const ROGER = { oid: 'o-roger', email: 'roger@gdh', name: 'Roger', isAdmin: true };
const OTHER = { oid: 'o-other', email: 'other@gdh', name: 'O', isAdmin: false };
const CONV = 'conv_route_0001';
const scenario = defaultInputs('dubai');

async function call(
  principal: unknown,
  method: string,
  query: Record<string, string>,
  body?: unknown,
  res = new FakeResponse(),
): Promise<FakeResponse> {
  state.principal = principal;
  await route({ method, query, headers: {}, body } as unknown as VercelRequest, res.asResponse());
  return res;
}

const ask = (turnId: string, said: string, extra: Record<string, unknown> = {}, res?: FakeResponse) =>
  call(ROGER, 'POST', { action: 'chat' }, { conversationId: CONV, turnId, said, scenario, ...extra }, res);

function script(rounds: Round[] | ((n: number) => Round)) {
  const s = scripted(rounds as never);
  state.model = s.model;
  return s;
}

const kinds = (res: FakeResponse) => res.events().map((e) => e.event.type);
const sentences = (res: FakeResponse) => res.events().filter((e) => e.event.type === 'sentence').map((e) => e.event.text);

beforeEach(async () => {
  state.pool = await freshPool();
  state.calls = 0;
  state.key = 'test-key';
});

describe('starting a turn', () => {
  it('answers 501 and says why when no model is configured', async () => {
    state.key = undefined;
    const res = await ask('turn_r_0000001', 'hello');
    expect(res.statusCode).toBe(501);
    expect(res.body).toEqual({ error: 'No model is configured for this deployment.' });
  });

  it('streams the answer as numbered events with the right headers', async () => {
    script([{ text: 'Hello. Ask me about the case.' }]);
    const res = await ask('turn_r_0000002', 'hello');
    expect(res.headers['content-type']).toBe('text/event-stream; charset=utf-8');
    expect(res.headers['x-accel-buffering']).toBe('no');
    expect(res.events().map((e) => e.seq)).toEqual([1, 2, 3]);
    expect(kinds(res)).toEqual(['sentence', 'sentence', 'done']);
    expect(res.writableEnded).toBe(true);
  });

  it('refuses what it cannot use before any model call', async () => {
    script([{ text: 'Never.' }]);
    expect((await ask('bad id', 'hello')).statusCode).toBe(400);
    expect((await ask('turn_r_0000003', '   ')).statusCode).toBe(400);
    expect((await ask('turn_r_0000003', 'x'.repeat(1001))).statusCode).toBe(400);
    expect((await ask('turn_r_0000003', 'hello', { scenario: 'nope' })).statusCode).toBe(400);
    expect(state.calls).toBe(0);
  });
});

describe('twelve questions in a row through the route', () => {
  it('remembers each exchange, applies each change in order and lists the conversation', async () => {
    let caseNow = structuredClone(scenario);
    const replies: string[] = [];
    for (let i = 1; i <= 12; i += 1) {
      const tenor = 9 + i;
      const after = structuredClone(caseNow);
      after.finance.debtTenorYears = tenor;
      const irr = `${runModel(after).equityIrrWithTvPct!.toFixed(2)}%`;
      const { requests } = script([
        { tools: [{ name: 'set_inputs', input: { section: 'finance', values: { debtTenorYears: tenor }, why: `question ${i}` } }] },
        { text: `The tenor is now ${tenor} years. The equity return, with the terminal value, is ${irr}.` },
      ]);
      const res = await ask(`turn_twelve_${String(i).padStart(2, '0')}`, `set the tenor to ${tenor} years`, { scenario: caseNow });
      expect(kinds(res)).toEqual(['working', 'write', 'sentence', 'sentence', 'done']);
      // The model saw every earlier question and answer.
      expect(requests[0]!.messages.filter((m) => m.role === 'assistant')).toHaveLength(i - 1);
      // The browser owns the case: it applies the writes, in order, and sends the case back next time.
      for (const { event } of res.events()) {
        if (event.type === 'write') {
          (caseNow as unknown as Record<string, Record<string, unknown>>)[event.section as string]![event.key as string] = event.after;
        }
      }
      replies.push(sentences(res).join(' '));
    }
    expect(caseNow.finance.debtTenorYears).toBe(21);
    const history = await call(ROGER, 'GET', { action: 'chat-history', conversationId: CONV });
    const turns = (history.body as { turns: Array<{ said: string; reply: string; status: string }> }).turns;
    expect(turns).toHaveLength(12);
    expect(turns.map((t) => t.reply)).toEqual(replies);
    expect(turns.every((t) => t.status === 'done')).toBe(true);
  });
});

describe('a dropped connection', () => {
  it('lets the browser pick up where it lost the line, with no second model call', async () => {
    script([{ text: 'One. Two. Three. Four.', delayMs: 2 }]);
    const first = new FakeResponse();
    first.closeAfterEvents = 2;
    await ask('turn_r_0000010', 'count', {}, first);
    const seen = first.events();
    expect(seen.length).toBeGreaterThanOrEqual(2);
    const last = seen[seen.length - 1]!.seq!;
    const rest = await call(ROGER, 'GET', { action: 'chat-events', conversationId: CONV, turnId: 'turn_r_0000010', after: String(last) });
    const all = [...seen, ...rest.events()];
    expect(all.map((e) => e.seq)).toEqual(all.map((_, i) => i + 1));
    expect(all.filter((e) => e.event.type === 'sentence').map((e) => e.event.text)).toEqual(['One.', 'Two.', 'Three.', 'Four.']);
    expect(all[all.length - 1]!.event.type).toBe('done');
    expect(state.calls).toBe(1);
  });

  it('replays a turn sent twice instead of asking the model again', async () => {
    script([{ text: 'Hello.' }]);
    const first = await ask('turn_r_0000011', 'hello');
    const again = await ask('turn_r_0000011', 'hello');
    expect(again.events()).toEqual(first.events());
    expect(state.calls).toBe(1);
  });

  it('refuses the same turn id with different words', async () => {
    script([{ text: 'Hello.' }]);
    await ask('turn_r_0000012', 'hello');
    const res = await ask('turn_r_0000012', 'goodbye');
    expect(res.statusCode).toBe(409);
  });
});

describe('failure and retry', () => {
  it('ends a failed turn with a retryable event, and a retry with a new turn id answers', async () => {
    script([{ error: new Error('overloaded') }]);
    const failed = await ask('turn_r_0000020', 'what is the equity IRR');
    expect(failed.events().map((e) => e.event)).toEqual([
      { type: 'failed', message: expect.stringMatching(/try it again/), retryable: true },
    ]);
    const irr = `${runModel(scenario).equityIrrWithTvPct!.toFixed(2)}%`;
    const { requests } = script([{ text: `The equity return, with the terminal value, is ${irr}.` }]);
    const retry = await ask('turn_r_0000021', 'what is the equity IRR');
    expect(kinds(retry)).toEqual(['sentence', 'done']);
    // The failed attempt is not in front of the model as a question with no answer.
    expect(requests[0]!.messages.filter((m) => m.role === 'user')).toHaveLength(1);
  });
});

describe('who may see what', () => {
  it('answers another person as not found, for every action', async () => {
    script([{ text: 'Hello.' }]);
    await ask('turn_r_0000030', 'hello');
    expect((await call(OTHER, 'GET', { action: 'chat-history', conversationId: CONV })).statusCode).toBe(404);
    expect((await call(OTHER, 'GET', { action: 'chat-events', conversationId: CONV, turnId: 'turn_r_0000030' })).statusCode).toBe(404);
    expect((await call(OTHER, 'POST', { action: 'chat-stop' }, { conversationId: CONV, turnId: 'turn_r_0000030' })).statusCode).toBe(404);
    const theirs = await call(OTHER, 'POST', { action: 'chat' }, { conversationId: CONV, turnId: 'turn_r_0000031', said: 'hello', scenario });
    expect(theirs.statusCode).toBe(404);
    expect(state.calls).toBe(1);
  });

  it('accepts a stop for a finished turn without changing it', async () => {
    script([{ text: 'Hello.' }]);
    await ask('turn_r_0000032', 'hello');
    const stop = await call(ROGER, 'POST', { action: 'chat-stop' }, { conversationId: CONV, turnId: 'turn_r_0000032' });
    expect(stop.statusCode).toBe(202);
    expect(stop.body).toEqual({ stopping: false });
  });
});
