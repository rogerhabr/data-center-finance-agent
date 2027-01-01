import { describe, expect, it } from 'vitest';
import { createCollector, type Segment } from '../utterance.js';

/**
 * The gap between a finished segment and a finished sentence, with a scheduler made of a
 * list so time is stepped by hand. The case that motivated it is the first: Safari finalising
 * "Build a 50 me" on a breath and the rest arriving as a second segment.
 */

function clock() {
  const timers: { fn: () => void; at: number; id: number }[] = [];
  let now = 0;
  let id = 0;
  return {
    schedule: (fn: () => void, ms: number) => {
      const t = { fn, at: now + ms, id: (id += 1) };
      timers.push(t);
      return t.id;
    },
    cancel: (h: unknown) => {
      const i = timers.findIndex((t) => t.id === h);
      if (i >= 0) timers.splice(i, 1);
    },
    advance: (ms: number) => {
      const until = now + ms;
      for (;;) {
        const next = timers.filter((t) => t.at <= until).sort((a, b) => a.at - b.at)[0];
        if (!next) break;
        timers.splice(timers.indexOf(next), 1);
        now = next.at;
        next.fn();
      }
      now = until;
    },
    pending: () => timers.length,
  };
}

const seg = (text: string, final = false): Segment => ({ text, final });

function harness(over: { quietMs?: number; afterSpeechEndMs?: number } = {}) {
  const c = clock();
  const heard: string[] = [];
  const guesses: string[] = [];
  const collector = createCollector({
    onUtterance: (u) => heard.push(u),
    onGuess: (g) => guesses.push(g),
    quietMs: 900,
    afterSpeechEndMs: 350,
    schedule: c.schedule,
    cancel: c.cancel,
    ...over,
  });
  return { c, heard, guesses, collector };
}

describe('a sentence Safari finalises on a breath', () => {
  it('is handed over whole, after the quiet, not at the first final segment', () => {
    const h = harness();
    h.collector.results([seg('Build a 50 me', true)]);
    h.c.advance(400);
    expect(h.heard).toEqual([]);
    h.collector.results([seg('Build a 50 me', true), seg('gawatt campus')]);
    h.c.advance(400);
    h.collector.results([seg('Build a 50 me', true), seg('gawatt campus in Dubai', true)]);
    h.c.advance(899);
    expect(h.heard).toEqual([]);
    h.c.advance(1);
    expect(h.heard).toEqual(['Build a 50 me gawatt campus in Dubai']);
    expect(h.guesses.at(-1)).toBe('');
    expect(h.guesses).toContain('Build a 50 me gawatt campus');
  });
  it('waits for a word still in progress rather than cutting it', () => {
    const h = harness();
    h.collector.results([seg('Set the price to', true), seg('one')]);
    h.c.advance(900);
    expect(h.heard).toEqual([]);
    h.collector.results([seg('Set the price to', true), seg('one sixty five', true)]);
    h.c.advance(900);
    expect(h.heard).toEqual(['Set the price to one sixty five']);
  });
  it('takes a word that never settles as it stands, after a bounded number of holds', () => {
    const h = harness();
    h.collector.results([seg('Set the price to', true), seg('one')]);
    h.c.advance(900 * 3);
    expect(h.heard).toEqual([]);
    h.c.advance(900);
    expect(h.heard).toEqual(['Set the price to one']);
  });
  it('keeps waiting while the word in progress keeps changing, since that is somebody still talking', () => {
    const h = harness();
    h.collector.results([seg('Set the price to', true), seg('one')]);
    /* Three holds on "one", then the word moves on: the budget starts again. */
    h.c.advance(900 * 3);
    h.collector.results([seg('Set the price to', true), seg('one sixty')]);
    h.c.advance(900 * 3);
    expect(h.heard).toEqual([]);
    h.collector.results([seg('Set the price to', true), seg('one sixty five dollars', true)]);
    h.c.advance(900);
    expect(h.heard).toEqual(['Set the price to one sixty five dollars']);
  });
  it('does not restart the quiet on a results list that has not changed', () => {
    const h = harness();
    h.collector.results([seg('Forty megawatts', true)]);
    h.c.advance(500);
    h.collector.results([seg('Forty megawatts', true)]);
    h.c.advance(400);
    expect(h.heard).toEqual(['Forty megawatts']);
  });
  it('is handed over sooner once the engine says speech has ended', () => {
    const h = harness();
    h.collector.results([seg('Forty megawatts', true)]);
    h.c.advance(100);
    h.collector.speechEnd();
    h.c.advance(349);
    expect(h.heard).toEqual([]);
    h.c.advance(1);
    expect(h.heard).toEqual(['Forty megawatts']);
  });
});

describe('across results lists that grow', () => {
  it('does not hand the same words over twice when the list keeps earlier finals (Chrome)', () => {
    const h = harness();
    h.collector.results([seg('First thing', true)]);
    h.c.advance(900);
    h.collector.results([seg('First thing', true), seg('second thing', true)]);
    h.c.advance(900);
    expect(h.heard).toEqual(['First thing', 'second thing']);
  });
  it('reads a rewritten earlier entry as the rewrite (Safari)', () => {
    const h = harness();
    h.collector.results([seg('build a')]);
    h.c.advance(300);
    h.collector.results([seg('build a fifty megawatt')]);
    h.c.advance(300);
    h.collector.results([seg('Build a fifty megawatt campus.', true)]);
    h.c.advance(900);
    expect(h.heard).toEqual(['Build a fifty megawatt campus.']);
    expect(h.guesses).toEqual(['build a', 'build a fifty megawatt', 'Build a fifty megawatt campus.', '']);
  });
  it('starts the count again with a new session, and hands over an unfinished interim when the session ends', () => {
    const h = harness();
    h.collector.results([seg('Done', true)]);
    h.c.advance(900);
    h.collector.session();
    h.collector.results([seg('Again', true)]);
    h.c.advance(900);
    expect(h.heard).toEqual(['Done', 'Again']);
    h.collector.session();
    h.collector.results([seg('half a sent')]);
    h.collector.ended();
    expect(h.heard).toEqual(['Done', 'Again', 'half a sent']);
    expect(h.c.pending()).toBe(0);
  });
  it('clear drops what is held and blanks the guess', () => {
    const h = harness();
    h.collector.results([seg('Never mind', true)]);
    h.collector.clear();
    h.c.advance(2000);
    expect(h.heard).toEqual([]);
    expect(h.guesses).toEqual(['Never mind', '']);
  });
  it('ignores echo segments blanked by the caller and an unchanged list', () => {
    const h = harness();
    h.collector.results([seg('', true), seg('Yes', true)]);
    h.collector.results([seg('', true), seg('Yes', true)]);
    expect(h.guesses).toEqual(['Yes']);
    h.c.advance(900);
    expect(h.heard).toEqual(['Yes']);
  });
});
