import { describe, expect, it } from 'vitest';
import { createSpokenQueue } from '../spokenQueue.js';

type L = { from: string; text: string };
const line = (from: string, text: string): L => ({ from, text });
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * The order on the ear is the order on the screen, whatever order the network answers in.
 * Driven with injected prepare/play so a browser is not needed.
 */
function harness(delays: Record<string, number>, holds: boolean[] = []) {
  const played: string[] = [];
  const seenHistory: string[][] = [];
  const queue = createSpokenQueue<L, string>({
    hold: (on) => holds.push(on),
    prepare: async (l, history) => {
      seenHistory.push([...history]);
      await wait(delays[l.text] ?? 0);
      if (l.text === 'skip') return null;
      if (l.text === 'boom') throw new Error('prepare failed');
      return { spoken: l.text.toUpperCase(), audio: l.text === 'two parts' ? 'two-part' : l.text.startsWith('a') ? 'audio' : null };
    },
    play: async (item, live) => {
      played.push(item.spoken);
      await wait(1);
      /* A two-part player: the second part is only said if the queue is still live. */
      if (item.audio === 'two-part') {
        await wait(15);
        if (live()) played.push(`${item.spoken} (part 2)`);
        else played.push('(cut)');
      }
    },
    label: (l, said) => `${l.from}: ${said}`,
    keep: 4,
  });
  return { queue, played, seenHistory };
}

describe('the spoken queue', () => {
  it('plays a batch in screen order even when the last line is ready first', async () => {
    const h = harness({ first: 30, second: 15, third: 0 });
    h.queue.push([line('engine', 'first'), line('engine', 'second'), line('gate', 'third')]);
    await h.queue.idle();
    expect(h.played).toEqual(['FIRST', 'SECOND', 'THIRD']);
  });
  it('plays a second batch after the first, in order', async () => {
    const h = harness({ one: 20 });
    h.queue.push([line('engine', 'one')]);
    h.queue.push([line('gate', 'two')]);
    await h.queue.idle();
    expect(h.played).toEqual(['ONE', 'TWO']);
  });
  it('skips a line that prepares to nothing, and one whose preparation throws, without stopping the rest', async () => {
    const h = harness({});
    h.queue.push([line('engine', 'skip'), line('engine', 'boom'), line('gate', 'ask')]);
    await h.queue.idle();
    expect(h.played).toEqual(['ASK']);
  });
  it('drops what is still waiting on flush, and keeps what the person then says', async () => {
    const h = harness({ slow: 25 });
    h.queue.push([line('engine', 'slow'), line('gate', 'never')]);
    await wait(5);
    h.queue.flush();
    h.queue.heard('206.25');
    h.queue.push([line('agent', 'ack')]);
    await h.queue.idle();
    await wait(40);
    expect(h.played).toEqual(['ACK']);
    expect(h.queue.history()).toEqual(['person: 206.25', 'agent: ACK']);
  });
  it('hands each line what was said before it, the earlier lines of its own batch by their screen text', async () => {
    const h = harness({});
    h.queue.heard('hello');
    h.queue.push([line('engine', 'one'), line('gate', 'two')]);
    await h.queue.idle();
    expect(h.seenHistory).toEqual([['person: hello'], ['person: hello', 'engine: one']]);
    expect(h.queue.history()).toEqual(['person: hello', 'engine: ONE', 'gate: TWO']);
  });
  it('tells a player made of parts when it has been flushed between them', async () => {
    const h = harness({});
    h.queue.push([line('engine', 'two parts')]);
    await wait(5);
    h.queue.flush();
    await wait(40);
    expect(h.played).toEqual(['TWO PARTS', '(cut)']);
    const calm = harness({});
    calm.queue.push([line('engine', 'two parts')]);
    await calm.queue.idle();
    expect(calm.played).toEqual(['TWO PARTS', 'TWO PARTS (part 2)']);
  });
  it('counts the lines being prepared and says when the count changes', async () => {
    const seen: number[] = [];
    let queue!: ReturnType<typeof createSpokenQueue<L, string>>;
    queue = createSpokenQueue<L, string>({
      prepare: async (l) => {
        await wait(l.text === 'slow' ? 30 : 5);
        if (l.text === 'boom') throw new Error('x');
        return { spoken: l.text, audio: null };
      },
      play: async () => {},
      label: (l, s) => `${l.from}: ${s}`,
      onChange: () => seen.push(queue.preparing()),
    });
    expect(queue.preparing()).toBe(0);
    queue.push([line('engine', 'slow'), line('engine', 'boom'), line('engine', 'quick')]);
    expect(queue.preparing()).toBe(3);
    await wait(15);
    expect(queue.preparing()).toBe(1);
    await queue.idle();
    expect(queue.preparing()).toBe(0);
    expect(seen).toEqual([3, 2, 1, 0]);
  });
  it('holds once around a batch, releases after its last line, and leaves a flushed batch to the cut', async () => {
    const holds: boolean[] = [];
    const { queue, played } = harness({ one: 5 }, holds);
    queue.push([line('gate', 'one'), line('engine', 'skip'), line('engine', 'two')]);
    await queue.idle();
    expect(played).toEqual(['ONE', 'TWO']);
    expect(holds).toEqual([true, false]);
    queue.push([line('gate', 'two parts')]);
    await wait(5);
    expect(holds).toEqual([true, false, true]);
    queue.flush();
    await wait(30);
    expect(played.at(-1)).toBe('(cut)');
    /* No release from the batch that was cut: the silence that cut it releases the channel. */
    expect(holds).toEqual([true, false, true]);
  });

  it('keeps only the last lines of history', async () => {
    const h = harness({});
    for (const t of ['a1', 'a2', 'a3', 'a4', 'a5']) h.queue.heard(t);
    expect(h.queue.history()).toEqual(['person: a2', 'person: a3', 'person: a4', 'person: a5']);
  });
});
