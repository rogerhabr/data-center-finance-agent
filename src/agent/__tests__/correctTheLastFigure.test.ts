import { describe, expect, it } from 'vitest';
import { defaultInputs } from '../../engine/defaults.js';
import { openInterview, respond, type Interview } from '../interview.js';
import { correctsLastWrite, undoesLastWrite } from '../parse.js';

/*
 * PUTTING RIGHT THE FIGURE JUST GIVEN.
 *
 * The most ordinary thing a person does after hearing a number read back, and every form of it was
 * wrong. Measured on 30 Dec 2026 — "set the gearing to 65", acknowledged, then a question about the
 * colocation price, then:
 *
 *   actually make that 55   -> wrote commercial.priceUsdPerKwMonth = 55, gearing left at 65
 *   change that to 55       -> the same
 *   make it 55 instead      -> the same
 *   scratch that            -> "I didn't catch a number in that."
 *
 * The figure went to the standing question. #138's guard could not see it: that one fires when
 * somebody NAMES another field, and a correction names none — it points backwards instead.
 */

/*
 * Opened ONCE for the whole file.
 *
 * `openInterview` carries a panel measurement that costs about 2.5s, and an earlier version of this
 * file opened a fresh one per case - eighteen of them, which timed out under any load. The opening
 * is identical for every case here and `Interview` is immutable, so one is correct as well as
 * cheaper: each conversation below starts from this state and leaves it untouched.
 */
const OPENED = openInterview(defaultInputs('dubai')).state;

/** Say a sequence into a fresh conversation and hand back the state it ends in. */
function conversation(...said: readonly string[]): { state: Interview; last: string } {
  let state = OPENED;
  let last = '';
  for (const u of said) {
    const turn = respond(state, u);
    state = turn.state;
    last = turn.lines.map((l) => l.text).join(' ');
  }
  return { state, last };
}

const DEFAULT_GEARING = defaultInputs('dubai').finance.gearingPct;
const DEFAULT_PRICE = defaultInputs('dubai').commercial.priceUsdPerKwMonth;

describe('a correction lands on the figure it corrects', () => {
  /* Each of these put the 55 on the colocation price before. */
  it.each([
    'actually make that 55',
    'change that to 55',
    'make it 55 instead',
    'sorry, 55',
    'no, 55',
    'I meant 55',
  ])('"%s" changes the gearing, not the question standing', (correction) => {
    const { state } = conversation('set the gearing to 65', correction);
    expect(state.inputs.finance.gearingPct, 'the gearing takes the new figure').toBe(55);
    expect(state.inputs.commercial.priceUsdPerKwMonth, 'the price is untouched').toBe(DEFAULT_PRICE);
  });

  /*
   * THE LINE, AND THE NON-REGRESSION THAT DEFINES IT. A bare value answers the question — it takes
   * an explicit marker to point backwards. If this ever flips, every plain answer in the
   * conversation starts overwriting the previous one.
   */
  it('leaves a bare figure as the answer to the question', () => {
    const { state } = conversation('set the gearing to 65', '55');
    expect(state.inputs.commercial.priceUsdPerKwMonth, 'the question was answered').toBe(55);
    expect(state.inputs.finance.gearingPct, 'the gearing is left alone').toBe(65);
  });

  it('still lets another field be named outright', () => {
    const { state } = conversation('set the gearing to 65', 'set the tenor to 8');
    expect(state.inputs.finance.debtTenorYears).toBe(8);
    expect(state.inputs.finance.gearingPct).toBe(65);
  });

  it('never reads a no answered to a yes/no question as a correction', () => {
    expect(correctsLastWrite('no', 'boolean'), 'a boolean answer').toBe(false);
    expect(correctsLastWrite('no, 55', 'boolean')).toBe(false);
    expect(correctsLastWrite('no, 55', 'number'), 'a correction').toBe(true);
  });

  it('does nothing when there is nothing yet to correct', () => {
    const { state } = conversation('actually make that 55');
    expect(state.writes.filter((w) => w.path === 'finance.gearingPct')).toHaveLength(0);
  });
});

describe('taking the last figure back out', () => {
  it.each(['scratch that', 'undo that', 'never mind', 'forget that'])(
    '"%s" puts the field back to what it held',
    (undo) => {
      const { state, last } = conversation('set the gearing to 50', undo);
      expect(state.inputs.finance.gearingPct, 'back to the value before the write').toBe(DEFAULT_GEARING);
      expect(last).toMatch(/back|again|before/i);
    },
  );

  it('is recorded as a write, because the case keeps no history', () => {
    const { state } = conversation('set the gearing to 50', 'scratch that');
    expect(state.writes.map((w) => w.value), 'both the write and its reversal').toEqual([50, DEFAULT_GEARING]);
  });

  /*
   * The undo line must name the value it went back to, and must not say the field twice. The first
   * version read "Gone - the share of the cost funded by debt reads the share of the cost funded by
   * debt to 65%", because the value formatter it used names the field as well. Only reading it
   * aloud catches that; no assertion about the write would have.
   */
  it('says what it went back to, once', () => {
    const { last } = conversation('set the gearing to 50', 'scratch that');
    /* The whole reply, not a sentence of it: an earlier version split on the full stop and asserted
     * the figure against "Dropped that.", which of course does not contain it. */
    expect(last, 'the value it went back to is said').toMatch(/65/);
    const twice = /(the share of the cost funded by debt).*\1/i.test(last);
    expect(twice, `the field is named twice: ${last}`).toBe(false);
  });

  it('knows a removal from a replacement', () => {
    expect(undoesLastWrite('scratch that')).toBe(true);
    expect(undoesLastWrite('actually make that 55')).toBe(false);
  });

  /* A marker with no figure and no removal word is ambiguous, so it asks rather than guessing. */
  it('asks when a correction arrives with nothing to correct to', () => {
    const { state, last } = conversation('set the gearing to 50', 'actually');
    expect(state.inputs.finance.gearingPct, 'nothing written either way').toBe(50);
    expect(last).toMatch(/what should it be|scratch that/i);
  });
});
