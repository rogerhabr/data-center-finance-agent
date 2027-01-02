import { describe, expect, it } from 'vitest';
import { openInterview, respond, type InterviewLine } from '../interview.js';
import { answerFor, inputsFor, REGIONS } from '../../../scripts/rodge2-corpus.js';
import { because } from '../phrasing.js';

/**
 * The question is the last thing the voice says before it stops.
 *
 * Measured on the Dubai case before this: four gate lines of six carried the reason and the
 * nudge AFTER the question mark, so the person started answering while the voice was still
 * explaining. Driven over the corpus conversations rather than fixtures, because the order
 * is chosen per question and a fixture would test one seed.
 */
const TURNS = 8;

describe('a gate line', () => {
  it('ends on its question, over every corpus conversation', () => {
    let gates = 0;
    const tails: string[] = [];
    for (const region of REGIONS) {
      let { state, lines } = openInterview(inputsFor(region));
      const all: InterviewLine[] = [...lines];
      for (let turn = 0; turn < TURNS && state.question; turn += 1) {
        ({ state, lines } = respond(state, answerFor(state)));
        all.push(...lines);
      }
      for (const line of all) {
        if (line.from !== 'gate') continue;
        gates += 1;
        /* Ends with a question mark, and nothing after the question is a statement. */
        if (!/\?$/.test(line.text)) tails.push(`${region}: "${line.text}"`);
        const afterQuestion = line.text.slice(line.text.indexOf('?') + 1).trim();
        if (afterQuestion.length > 0) tails.push(`${region}: speaks on after asking: "${afterQuestion}"`);
      }
    }
    console.log(`${gates} gate lines over ${REGIONS.length} conversations`);
    expect(gates).toBeGreaterThan(10);
    expect(tails).toEqual([]);
  }, 120_000);

  it('puts the nudge before the question, where it can be acted on', () => {
    const { lines } = openInterview(inputsFor('dubai'));
    const gate = lines.find((l) => l.from === 'gate');
    expect(gate?.because).toMatch(/Currently [\d,.]+; (higher|lower) is the measured direction\./);
    expect(gate?.text).toMatch(/\?$/);
    expect(gate?.text.indexOf('?')).toBe((gate?.text.length ?? 0) - 1);
  });
});

describe('the reason for a question', () => {
  it('gives the one reason and no count of other checks, in every status', () => {
    for (const status of ['fail', 'untestable', 'warn', 'pass']) {
      const why = because(status, 'Liquid rack density within cooling envelope');
      expect(why).not.toMatch(/touches|others|\d/);
      expect(why.split(/(?<=[.?!])\s+/)).toHaveLength(1);
    }
  });
});
