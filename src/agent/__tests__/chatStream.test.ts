import { describe, expect, it } from 'vitest';
import { driveChat, parseEvents, type ChatHandlers } from '../chatStream.js';
import { RodgeUnavailable } from '../client.js';

/**
 * The browser end of a streamed turn.
 *
 * The property under test is the one the old panel did not have: `end` is called exactly
 * once, last, on every way a turn can finish. `end` is what hands the microphone back, so
 * every path below is a path on which Rodge used to be able to stall.
 */

function stream(chunks: string[], opts: { hang?: boolean } = {}): (signal: AbortSignal) => Promise<Response> {
  return async (signal) => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        const enc = new TextEncoder();
        for (const c of chunks) controller.enqueue(enc.encode(c));
        if (!opts.hang) controller.close();
        signal.addEventListener('abort', () => controller.error(new DOMException('aborted', 'AbortError')));
      },
    });
    return new Response(body, { status: 200 });
  };
}

const sse = (o: unknown) => `data: ${JSON.stringify(o)}\n\n`;

function record() {
  const calls: string[] = [];
  let outcome: Parameters<ChatHandlers['end']>[0] | null = null;
  const handlers: ChatHandlers = {
    sentence: (t) => calls.push(`say:${t}`),
    write: (w) => calls.push(`write:${w.section}.${w.key}=${String(w.after)}`),
    working: (t) => calls.push(`working:${t}`),
    end: (o) => {
      calls.push('end');
      outcome = o;
    },
  };
  return { calls, handlers, outcome: () => outcome };
}

describe('reading server-sent events', () => {
  it('splits whole events and keeps a partial one for later', () => {
    const { events, rest } = parseEvents(`${sse({ type: 'sentence', text: 'One.' })}data: {"type":"sent`);
    expect(events).toEqual([{ type: 'sentence', text: 'One.' }]);
    expect(rest).toBe('data: {"type":"sent');
  });

  it('drops a malformed event without losing the next', () => {
    expect(parseEvents(`data: {nope\n\n${sse({ type: 'working', tool: 'explain' })}`).events).toEqual([{ type: 'working', tool: 'explain' }]);
  });
});

describe('one turn ends exactly once, however it ends', () => {
  it('a finished answer', async () => {
    const r = record();
    // Split mid-event, as the network does.
    const whole = sse({ type: 'sentence', text: 'Cover is 1.07×.' }) + sse({ type: 'write', section: 'finance', key: 'gearingPct', before: 65, after: 55 }) + sse({ type: 'done', told: ['finance.gearingPct'] });
    await driveChat(stream([whole.slice(0, 13), whole.slice(13, 60), whole.slice(60)]), r.handlers, new AbortController().signal);
    expect(r.calls).toEqual(['say:Cover is 1.07×.', 'write:finance.gearingPct=55', 'end']);
    expect(r.outcome()).toEqual({ told: ['finance.gearingPct'], failure: null, spoke: true });
  });

  it('an error event from the server', async () => {
    const r = record();
    await driveChat(stream([sse({ type: 'error', message: 'key refused' })]), r.handlers, new AbortController().signal);
    expect(r.calls).toEqual(['end']);
    expect(String(r.outcome()!.failure)).toContain('key refused');
  });

  it('a stream cut off before it finished', async () => {
    const r = record();
    await driveChat(stream([sse({ type: 'sentence', text: 'One.' })]), r.handlers, new AbortController().signal);
    expect(r.calls).toEqual(['say:One.', 'end']);
    expect(String(r.outcome()!.failure)).toMatch(/cut off/);
  });

  it('no model on this deployment', async () => {
    const r = record();
    await driveChat(async () => {
      throw new RodgeUnavailable('no model', true);
    }, r.handlers, new AbortController().signal);
    expect(r.calls).toEqual(['end']);
    expect(r.outcome()!.failure).toBeInstanceOf(RodgeUnavailable);
    expect(r.outcome()!.spoke).toBe(false);
  });

  it('a server that goes quiet', async () => {
    const r = record();
    await driveChat(stream([sse({ type: 'sentence', text: 'Let me look.' })], { hang: true }), r.handlers, new AbortController().signal, 50);
    expect(r.calls).toEqual(['say:Let me look.', 'end']);
    expect(String(r.outcome()!.failure)).toMatch(/stopped answering/);
  });

  it('the person talking over him', async () => {
    const r = record();
    const controller = new AbortController();
    const turn = driveChat(stream([sse({ type: 'sentence', text: 'One.' })], { hang: true }), r.handlers, controller.signal, 10_000);
    await new Promise((resolve) => setTimeout(resolve, 20));
    controller.abort();
    await turn;
    expect(r.calls).toEqual(['say:One.', 'end']);
  });
});
