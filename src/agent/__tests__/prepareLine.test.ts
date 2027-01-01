import { describe, expect, it } from 'vitest';
import type { Line } from '../narrate.js';
import { composable, prepareLine, type PrepareDeps } from '../prepareLine.js';

/**
 * From a screen line to what the ear gets: the composer replaces the wording where the
 * server admits a line, the natural voice is asked sentence by sentence, and a sentence it
 * cannot make falls to the browser. The composer and the voice are both stubbed; what is
 * under test is the fallback at each step and that nothing here waits for the whole line.
 */

const line = (over: Partial<Line> = {}): Line => ({
  seq: 1,
  from: 'engine',
  text: 'DSCR is 1.12x. The gate is at 1.30x.',
  ...over,
}) as Line;

function deps(over: Partial<PrepareDeps> = {}): PrepareDeps & { asked: string[]; composed: string[] } {
  const asked: string[] = [];
  const composed: string[] = [];
  return {
    asked,
    composed,
    compose: async (request) => {
      composed.push(request.text);
      return 'The cover is at one point one two. Where do you want it?';
    },
    synth: async (sentence) => {
      asked.push(sentence);
      return new Blob([sentence], { type: 'audio/wav' });
    },
    remote: true,
    ...over,
  };
}

describe('what may be recomposed', () => {
  it('is any line of the engine, gate or agent with text, and never a figure-bearing one', () => {
    expect(composable(line())).toBe(true);
    expect(composable(line({ from: 'gate' }))).toBe(true);
    expect(composable(line({ from: 'you' }))).toBe(false);
    expect(composable(line({ text: '  ' }))).toBe(false);
    expect(composable(line({ diff: {} } as unknown as Partial<Line>))).toBe(false);
    expect(composable(line({ steps: ['a'] } as Partial<Line>))).toBe(false);
    expect(composable(line({ failingChecks: [{ id: 'x' }] } as Partial<Line>))).toBe(false);
  });
});

describe('preparing a line', () => {
  it('uses the composed wording and asks the voice for each sentence separately', async () => {
    const d = deps();
    const out = await prepareLine(line(), [], d);
    expect(out?.spoken).toBe('The cover is at one point one two. Where do you want it?');
    expect(out?.audio?.map((p) => p.text)).toEqual(['The cover is at one point one two.', 'Where do you want it?']);
    const blobs = await Promise.all(out!.audio!.map((p) => p.audio));
    expect(blobs.map((b) => b?.size)).toEqual([34, 21]);
    expect(d.asked).toEqual(['The cover is at one point one two.', 'Where do you want it?']);
  });
  it('falls back to the screen wording respelt when the composer declines, and to the browser where there is no voice', async () => {
    const d = deps({ compose: async () => null, synth: null });
    const out = await prepareLine(line(), [], d);
    expect(out?.spoken).toContain('1.12');
    expect(out?.audio).toBeNull();
  });
  it('does not ask the composer when the build has no server, nor for a figure-bearing line', async () => {
    const d = deps({ remote: false });
    await prepareLine(line(), [], d);
    expect(d.composed).toEqual([]);
    const e = deps();
    await prepareLine(line({ steps: ['one'] } as Partial<Line>), [], e);
    expect(e.composed).toEqual([]);
  });
  it('passes the because and detail to the composer as detail, and the history as given', async () => {
    let seen: unknown;
    const d = deps({
      compose: async (request) => {
        seen = request;
        return null;
      },
    });
    await prepareLine(line({ because: 'Why.', detail: 'More.' } as Partial<Line>), ['person: hi'], d);
    expect(seen).toMatchObject({ role: 'engine', detail: 'Why. More.', history: ['person: hi'] });
  });
  it('lets one sentence fail to the browser without taking the others with it', async () => {
    const d = deps({
      synth: async (sentence) => (sentence.startsWith('Where') ? Promise.reject(new Error('late')) : new Blob(['x'])),
    });
    const out = await prepareLine(line(), [], d);
    const blobs = await Promise.all(out!.audio!.map((p) => p.audio));
    expect(blobs[0]?.size).toBe(1);
    expect(blobs[1]).toBeNull();
  });
  it('is null for a line with nothing to say', async () => {
    expect(await prepareLine(line({ text: '' }), [], deps())).toBeNull();
  });
});
