import type { Pool } from 'pg';
import { beforeEach, describe, expect, it } from 'vitest';
import { defaultInputs } from '../../../../src/engine/defaults.js';
import { freshPool } from '../../__tests__/support/testPool.js';
import { DEADLINE_LINE, FAILED_LINE, replayTurn, runTurn, type Sink, type StreamEvent } from '../runner.js';
import { claimTurn, listTurns, loadHistory, ownConversation, readEvents, readTurn, requestStop } from '../store.js';
import { scripted } from './script.js';

/**
 * The runner against a real schema (pg-mem by default, Postgres with POSTGRES_TEST_URL):
 * every event saved in order, one terminal event per turn, and a turn that keeps going
 * when nobody is listening.
 */

const ROGER = { oid: 'o-roger', email: 'roger@gdh' };
const CONV = 'conv_00000001';
const scenario = defaultInputs('dubai');

class MemorySink implements Sink {
  events: Array<{ seq: number; event: StreamEvent }> = [];
  beats = 0;
  closed = false;
  constructor(private closeAfter: number | null = null) {}
  event(seq: number, event: StreamEvent): void {
    if (this.closed) throw new Error('Written after close.');
    this.events.push({ seq, event });
    if (this.closeAfter !== null && this.events.length >= this.closeAfter) this.closed = true;
  }
  heartbeat(): void {
    this.beats += 1;
  }
}

let pool: Pool;
const lines: string[] = [];
beforeEach(async () => {
  pool = await freshPool();
  lines.length = 0;
  await ownConversation(pool, ROGER, CONV, { modelId: null });
});

async function start(turnId: string, said: string, leaseMs = 60_000): Promise<void> {
  const claim = await claimTurn(pool, CONV, turnId, said, new Date(Date.now() + leaseMs));
  expect(claim.claimed).toBe(true);
}

const types = (events: Array<{ event: { type: string } }>) => events.map((e) => e.event.type);

describe('a turn', () => {
  it('saves every event in order, ends with exactly one done, and records the turn', async () => {
    const { model } = scripted([{ text: 'Hello there. How can I help?' }]);
    await start('turn_00000001', 'hello');
    const sink = new MemorySink();
    await runTurn({ pool, model, log: (l) => lines.push(l) }, { conversationId: CONV, turnId: 'turn_00000001', said: 'hello', scenario, told: [] }, sink);
    expect(types(sink.events)).toEqual(['sentence', 'sentence', 'done']);
    expect(sink.events.map((e) => e.seq)).toEqual([1, 2, 3]);
    const saved = await readEvents(pool, CONV, 'turn_00000001', 0);
    expect(saved.map((e) => e.seq)).toEqual([1, 2, 3]);
    expect(saved.map((e) => e.event)).toEqual(sink.events.map((e) => e.event));
    const turn = await readTurn(pool, CONV, 'turn_00000001');
    expect(turn?.status).toBe('done');
    expect(turn?.reply).toBe('Hello there. How can I help?');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^\[chat-turn\] /);
    expect(lines[0]).not.toContain('Hello there');
  });

  it('keeps going and saves the rest when the listener goes away', async () => {
    const { model } = scripted([{ text: 'One. Two. Three. Four.', delayMs: 2 }]);
    await start('turn_00000002', 'count');
    const sink = new MemorySink(1);
    await runTurn({ pool, model, log: () => undefined }, { conversationId: CONV, turnId: 'turn_00000002', said: 'count', scenario, told: [] }, sink);
    expect(sink.events).toHaveLength(1);
    // The rest is there for the reconnect.
    const replay = new MemorySink();
    await replayTurn({ pool }, { conversationId: CONV, turnId: 'turn_00000002', after: 1 }, replay);
    expect(replay.events.map((e) => (e.event as { text?: string }).text ?? e.event.type)).toEqual(['Two.', 'Three.', 'Four.', 'done']);
    expect(replay.events[0]!.seq).toBe(2);
  });

  it('ends with a failed event the person can retry when the model throws', async () => {
    const { model } = scripted([{ error: new Error('connection reset') }]);
    await start('turn_00000003', 'hello');
    const sink = new MemorySink();
    await runTurn({ pool, model, log: () => undefined }, { conversationId: CONV, turnId: 'turn_00000003', said: 'hello', scenario, told: [] }, sink);
    expect(sink.events.map((e) => e.event)).toEqual([{ type: 'failed', message: FAILED_LINE, retryable: true }]);
    expect((await readTurn(pool, CONV, 'turn_00000003'))?.status).toBe('failed');
    // A failed turn is not part of the conversation the model sees next time.
    expect(await loadHistory(pool, CONV, 'next')).toEqual([]);
  });

  it('says a refused key as itself, so it can be fixed', async () => {
    const { model } = scripted([{ error: new Error('The model API key was refused: replace ANTHROPIC_API_KEY.') }]);
    await start('turn_00000004', 'hello');
    const sink = new MemorySink();
    await runTurn({ pool, model, log: () => undefined }, { conversationId: CONV, turnId: 'turn_00000004', said: 'hello', scenario, told: [] }, sink);
    expect((sink.events[0]!.event as { message: string }).message).toMatch(/API key/);
  });

  it('stops at the deadline with a message, not a platform timeout', async () => {
    const { model } = scripted([{ text: 'This answer takes a very long time to arrive. Really it does.', delayMs: 15 }]);
    await start('turn_00000005', 'slow');
    const sink = new MemorySink();
    await runTurn(
      { pool, model, log: () => undefined, turnDeadlineMs: 60, heartbeatMs: 10 },
      { conversationId: CONV, turnId: 'turn_00000005', said: 'slow', scenario, told: [] },
      sink,
    );
    const last = sink.events[sink.events.length - 1]!.event;
    expect(last).toEqual({ type: 'failed', message: DEADLINE_LINE, retryable: true });
    expect(sink.beats).toBeGreaterThan(0);
    expect((await readTurn(pool, CONV, 'turn_00000005'))?.failure).toBe('deadline');
  });

  it('stops when asked, keeping what was already said', async () => {
    const { model } = scripted([{ text: 'One. Two. Three. Four. Five. Six. Seven. Eight.', delayMs: 10 }]);
    await start('turn_00000006', 'count');
    const sink = new MemorySink();
    const running = runTurn(
      { pool, model, log: () => undefined, heartbeatMs: 10 },
      { conversationId: CONV, turnId: 'turn_00000006', said: 'count', scenario, told: [] },
      sink,
    );
    await new Promise((r) => setTimeout(r, 40));
    expect(await requestStop(pool, CONV, 'turn_00000006')).toBe(true);
    await running;
    const last = sink.events[sink.events.length - 1]!.event as { type: string; reply: string };
    expect(last.type).toBe('stopped');
    expect(types(sink.events).filter((t) => t === 'done')).toHaveLength(0);
    const turn = await readTurn(pool, CONV, 'turn_00000006');
    expect(turn?.status).toBe('stopped');
    expect(turn?.reply).toBe(last.reply);
    // A stopped turn's words are kept, so the next question can refer to them.
    if (last.reply) expect(await loadHistory(pool, CONV, 'next')).toEqual([{ said: 'count', reply: last.reply }]);
  });
});

describe('replaying a turn', () => {
  it('follows a turn that is still running, then ends at its terminal event', async () => {
    const { model } = scripted([{ text: 'One. Two. Three.', delayMs: 10 }]);
    await start('turn_00000007', 'count');
    const running = runTurn({ pool, model, log: () => undefined }, { conversationId: CONV, turnId: 'turn_00000007', said: 'count', scenario, told: [] }, new MemorySink(1));
    const follower = new MemorySink();
    await replayTurn({ pool, pollMs: 5 }, { conversationId: CONV, turnId: 'turn_00000007', after: 0 }, follower);
    await running;
    expect(types(follower.events)).toEqual(['sentence', 'sentence', 'sentence', 'done']);
  });

  it('marks a turn whose runner is gone as failed, once, with a failed event', async () => {
    await start('turn_00000008', 'hello', -1_000);
    const first = new MemorySink();
    await replayTurn({ pool, pollMs: 5 }, { conversationId: CONV, turnId: 'turn_00000008', after: 0 }, first);
    expect(first.events).toEqual([{ seq: 1, event: { type: 'failed', message: FAILED_LINE, retryable: true } }]);
    expect((await readTurn(pool, CONV, 'turn_00000008'))?.status).toBe('failed');
    const second = new MemorySink();
    await replayTurn({ pool, pollMs: 5 }, { conversationId: CONV, turnId: 'turn_00000008', after: 0 }, second);
    expect(second.events).toEqual(first.events);
  });

  it('gives up waiting after its time, so the client reconnects', async () => {
    await start('turn_00000009', 'hello');
    const sink = new MemorySink();
    await replayTurn({ pool, pollMs: 5, waitMs: 30, heartbeatMs: 5 }, { conversationId: CONV, turnId: 'turn_00000009', after: 0 }, sink);
    expect(sink.events).toEqual([]);
    expect(sink.beats).toBeGreaterThan(0);
  });
});

describe('the store', () => {
  it('lets the same turn be claimed only once, and keeps the words of the first claim', async () => {
    await start('turn_00000010', 'hello');
    const again = await claimTurn(pool, CONV, 'turn_00000010', 'hello again', new Date(Date.now() + 1000));
    expect(again.claimed).toBe(false);
    if (!again.claimed) expect(again.turn.said).toBe('hello');
  });

  it('answers another person as if the conversation did not exist', async () => {
    await expect(ownConversation(pool, { oid: 'o-other', email: 'x@gdh' }, CONV, null)).rejects.toMatchObject({ status: 404 });
    await expect(ownConversation(pool, { oid: 'o-other', email: 'x@gdh' }, CONV, { modelId: null })).rejects.toMatchObject({ status: 404 });
    await expect(ownConversation(pool, ROGER, 'conv_unused01', null)).rejects.toMatchObject({ status: 404 });
  });

  it('keeps the conversation in the order it was had', async () => {
    for (const n of [1, 2, 3]) {
      const id = `turn_order_${n}`;
      const { model } = scripted([{ text: `Answer ${n}.` }]);
      await start(id, `question ${n}`);
      await runTurn({ pool, model, log: () => undefined }, { conversationId: CONV, turnId: id, said: `question ${n}`, scenario, told: [] }, new MemorySink());
    }
    expect((await listTurns(pool, CONV)).map((t) => t.said)).toEqual(['question 1', 'question 2', 'question 3']);
    expect(await loadHistory(pool, CONV, 'next')).toEqual([
      { said: 'question 1', reply: 'Answer 1.' },
      { said: 'question 2', reply: 'Answer 2.' },
      { said: 'question 3', reply: 'Answer 3.' },
    ]);
  });
});
