import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { defaultInputs } from '../../engine/defaults.js';
import { cost, openInterview, respond } from '../interview.js';
import { CRITERION_NOTE } from '../phrasing.js';
import { parseNamedWrite, parseNamedWrites } from '../parse.js';

/*
 * SEVERAL FIELDS IN ONE SENTENCE.
 *
 * Describing a case is how a person opens, and taking one field out of it produced, on 30 Dec 2026:
 *
 *   me:    I need a twenty megawatt liquid cooled hall in Dubai, seventy per cent gearing, eight
 *          year tenor, and I want to see if it clears a fifteen per cent equity return
 *   agent: That didn't shift anything - the case owes exactly what it did before.
 *
 * The app's own guard teaches a two-field sentence - "9,000 here and 1,000 on the air side" - so
 * this is the phrasing being invited, not an exotic one.
 */
/*
 * Opened ONCE for the whole file. `openInterview` carries a panel measurement costing about 2.5s,
 * and `Interview` is immutable, so every case below can start from the same opening instead of
 * paying for its own - which is what made a sibling file time out under load.
 */
const OPENED = openInterview(defaultInputs('dubai')).state;

describe('one sentence that names several fields', () => {
  it('takes every field whose value sits beside its name', () => {
    const got = parseNamedWrites('seventy per cent gearing, eight year tenor');
    expect(got.map((w) => [w.field.path, w.parsed.value])).toEqual([
      ['finance.gearingPct', 70],
      ['finance.debtTenorYears', 8],
    ]);
  });

  it('reads the split the guard itself teaches', () => {
    const got = parseNamedWrites('nine thousand on the liquid side and a thousand on the air side');
    expect(got.map((w) => [w.field.path, w.parsed.value])).toEqual([
      ['technical.dlcLoadKw', 9_000],
      ['technical.airLoadKw', 1_000],
    ]);
  });

  it('reads two cost rates from one line', () => {
    const got = parseNamedWrites('shell at 2,100,000 per megawatt, electrical at 3,940,000');
    const by = Object.fromEntries(got.map((w) => [w.field.path, w.parsed.value]));
    expect(by['cost.shellUsdPerMw']).toBe(2_100_000);
    expect(by['cost.electricalUsdPerMw']).toBe(3_940_000);
  });

  /*
   * THE RESTRAINT THAT MAKES IT SAFE. No whole-utterance fallback: a field whose figure is not
   * beside its name is left for the question to ask. With the fallback, every field named in a
   * sentence would read the first number in it.
   */
  it('does not guess a value that is not beside the name', () => {
    const got = parseNamedWrites('the gearing, as discussed, and the tenor');
    expect(got).toEqual([]);
  });

  /* And one field still goes the old way, fallback intact. */
  it('leaves the single-field path alone', () => {
    expect(parseNamedWrites('the gearing, as discussed, fifty')).toHaveLength(0);
    expect(parseNamedWrite('the gearing, as discussed, fifty')?.parsed.value).toBe(50);
  });

  it('writes them all in one turn, and accounts for each', () => {
    const { state } = openInterview(defaultInputs('dubai'));
    const turn = respond(state, 'seventy per cent gearing, eight year tenor');
    expect(turn.state.inputs.finance.gearingPct).toBe(70);
    expect(turn.state.inputs.finance.debtTenorYears).toBe(8);
    expect(turn.state.writes.map((w) => w.path)).toEqual(['finance.gearingPct', 'finance.debtTenorYears']);
    expect(turn.state.events.filter((e) => e.kind === 'write')).toHaveLength(2);
  });

  /*
   * The move is recorded once. settled and raised describe the single recompute that covers the
   * batch, so repeating them per field would count one clearance twice in anything that sums them.
   */
  it('records what moved once, not once per field', () => {
    const { state } = openInterview(defaultInputs('dubai'));
    const turn = respond(state, 'seventy per cent gearing, eight year tenor');
    const writes = turn.state.events.filter((e) => e.kind === 'write');
    const withMove = writes.filter((e) => (e.settled?.length ?? 0) + (e.raised?.length ?? 0) > 0);
    expect(withMove.length).toBeLessThanOrEqual(1);
  });

  /*
   * A TURN IS WHAT THE PERSON SAID. The cost line counted write events, which was exact only while
   * one sentence could settle one field; the browser showed "2 answered - 2 turns" for a single
   * sentence before this was fixed.
   */
  it('counts one sentence as one turn, however many fields it settled', () => {
    const { state } = openInterview(defaultInputs('dubai'));
    const two = respond(state, 'seventy per cent gearing, eight year tenor');
    const one = respond(OPENED, 'set the gearing to seventy');
    expect(cost(two.state).turns, 'one sentence, two fields').toBe(cost(one.state).turns);
  });

  /* And the batch costs ONE recompute, which is the reason it is batched at all. */
  it('recomputes once for the batch', () => {
    const { state } = openInterview(defaultInputs('dubai'));
    const two = respond(state, 'seventy per cent gearing, eight year tenor');
    const one = respond(OPENED, 'set the gearing to seventy');
    expect(cost(two.state).runs).toBe(cost(one.state).runs);
  });

  it('reads both figures back', () => {
    const { state } = openInterview(defaultInputs('dubai'));
    const said = respond(state, 'seventy per cent gearing, eight year tenor').lines.map((l) => l.text).join(' ');
    expect(said).toMatch(/70/);
    expect(said).toMatch(/8/);
  });
});

/*
 * ONE COPY OF A SENTENCE THE AGENT SAYS OUT LOUD.
 *
 * #141's batch path brought a second literal of the criterion note, and both shipped - the live
 * bundle held the sentence twice on 30 Dec. Harmless until somebody reworded one, at which point
 * the line would differ by how many fields the person happened to name.
 */
describe('prose said on more than one path', () => {
  it('says the criterion line identically whether one field was named or two', () => {
    const one = respond(OPENED, 'set the max gearing to 60');
    const two = respond(OPENED, 'max gearing of 60, gearing seventy per cent');
    const noteOf = (ls: readonly { text: string }[]): string | undefined =>
      ls.map((l) => l.text).find((t) => t.includes('your own criteria'));
    expect(noteOf(one.lines), 'the single-field path says it').toBe(CRITERION_NOTE);
    expect(noteOf(two.lines), 'the batch path says the same thing').toBe(CRITERION_NOTE);
  });

  it('defines it in exactly one place', () => {
    const src = readFileSync(join(__dirname, '..', 'interview.ts'), 'utf8');
    expect(src).not.toMatch(/your own criteria rather than an assumption/);
  });
});
