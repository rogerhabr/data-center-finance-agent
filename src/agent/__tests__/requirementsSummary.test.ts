import { describe, expect, it } from 'vitest';
import { STANCE_ORDER, summarise, type Position, type Requirement } from '../requirements.js';

/*
 * The one number a requirements response turns on: how many mandatory requirements have no
 * position. A bid cannot be sent while that is above zero, so it is counted here rather
 * than eyeballed off a list, and an optional requirement left open must not inflate it.
 */
const requirement = (ref: string, obligation: Requirement['obligation']): Requirement => ({
  ref,
  quote: 'q',
  demand: 'd',
  obligation,
  topic: 'site',
  page: null,
});
const position = (ref: string, stance: Position['stance'], question: string | null = null): Position => ({
  ref,
  stance,
  because: 'b',
  cites: [],
  question,
});

describe('summarise', () => {
  it('counts the open mandatory requirements, and does not count an open optional one', () => {
    const out = summarise(
      [requirement('R-01', 'mandatory'), requirement('R-02', 'optional'), requirement('R-03', 'mandatory')],
      [position('R-01', 'unknown'), position('R-02', 'unknown'), position('R-03', 'comply')],
    );
    expect(out.openMandatory).toBe(1);
    expect(out.total).toBe(3);
    expect(out.byStance).toEqual({ unknown: 2, comply: 1, exception: 0, 'no-comply': 0 });
  });

  it('collects the questions in the order they were answered', () => {
    const out = summarise(
      [requirement('R-01', 'mandatory'), requirement('R-02', 'mandatory')],
      [position('R-01', 'unknown', 'Where is the site?'), position('R-02', 'unknown', 'What is certified?')],
    );
    expect(out.questions).toEqual(['Where is the site?', 'What is certified?']);
  });

  it('does not count a position whose requirement it was never given', () => {
    const out = summarise([], [position('R-99', 'unknown')]);
    expect(out.openMandatory).toBe(0); // unknown obligation is not assumed mandatory
    expect(out.total).toBe(1);
  });

  it('reads what is open before what is settled', () => {
    expect(STANCE_ORDER).toEqual(['unknown', 'no-comply', 'exception', 'comply']);
  });
});
