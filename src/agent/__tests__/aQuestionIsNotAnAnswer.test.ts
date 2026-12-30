import { describe, expect, it } from 'vitest';
import { defaultInputs } from '../../engine/defaults.js';
import { openInterview, respond, type Interview } from '../interview.js';
import { asksAQuestion } from '../parse.js';

/*
 * ASKING IS NOT ANSWERING.
 *
 * Measured on 30 Dec 2026 by putting ten ordinary questions to the agent with the colocation price
 * standing. Nine were misses. The tenth was worse:
 *
 *   "does it clear fifteen per cent?"  ->  wrote commercial.priceUsdPerKwMonth = 15
 *
 * Somebody ASKING about their case had a figure put into it and read back as though they had
 * dictated it. Every earlier instance of the wrong-figure class (#133, #137, #138, #141, #145) came
 * from a sentence that was at least setting something; this one came from a sentence that was
 * setting nothing at all.
 *
 * The other nine said "I didn't catch a number in that", which is false twice over: nothing numeric
 * was missing, and the person was not answering.
 */

const OPENED: Interview = openInterview(defaultInputs('dubai')).state;
const DEFAULT_PRICE = defaultInputs('dubai').commercial.priceUsdPerKwMonth;

/** Put one utterance to the opened interview. */
const ask = (u: string) => {
  const t = respond(OPENED, u);
  return { state: t.state, said: t.lines.map((l) => l.text).join(' | ') };
};

describe('a question never writes to the case', () => {
  it.each([
    'does it clear fifteen per cent?',
    'is the price above 200?',
    'should it be 65?',
    'can we do 9.5?',
    'did I say 40 megawatts?',
    'would 12 years work?',
  ])('"%s" leaves every input alone', (question) => {
    const { state } = ask(question);
    expect(state.writes, 'nothing was written').toHaveLength(0);
    expect(state.inputs.commercial.priceUsdPerKwMonth).toBe(DEFAULT_PRICE);
  });

  /*
   * THE LINE. Keyed on how the utterance OPENS, not on the question mark: speech-to-text drops
   * question marks, so a rule that needed one would hold on the keyboard and fail in the voice path
   * it matters most for. A bare "65?" opens with its value and is still read as a tentative answer,
   * which is the kindest reading and is self-correcting through the read-back.
   */
  it('still takes a tentative figure as an answer', () => {
    const { state } = ask('65?');
    expect(state.inputs.commercial.priceUsdPerKwMonth, 'answered, not refused').toBe(65);
  });

  it('does not mistake an instruction for a question', () => {
    expect(asksAQuestion('set the gearing to 65')).toBe(false);
    expect(asksAQuestion('make it 55 instead')).toBe(false);
    expect(asksAQuestion('does it clear fifteen per cent?')).toBe(true);
    expect(asksAQuestion('what should the gearing be'), 'no question mark needed').toBe(true);
  });

  it('never says it missed a number when nothing numeric was asked for', () => {
    const { state, said } = ask('why does that matter?');
    expect(state.misses, 'not recorded as a failed answer').toBe(0);
    expect(said).not.toMatch(/didn't catch/i);
  });
});

describe('the questions it can answer, it answers', () => {
  it('says what the case still owes', () => {
    const { said } = ask("what's left?");
    /* The same sentence the opening says, from the same place - owedLine - rather than a second
     * copy that could drift from it. */
    expect(said).toMatch(/owes \d+ things?|every check/i);
  });

  it('recounts what has been set, and says plainly when nothing has', () => {
    expect(ask('what do you have so far?').said).toMatch(/nothing from you yet/i);
    const after = respond(respond(OPENED, 'set the gearing to 55').state, 'what have I set?');
    expect(after.lines.map((l) => l.text).join(' ')).toMatch(/so far:.*55%/i);
  });

  /*
   * "Why?" is answerable WITHOUT inventing anything: a question exists in this agent only because
   * some input was measured to move a named obligation, so the reason is already recorded. That is
   * the difference between this and the help manual the first Rodge recited - the answer names this
   * case's own obligations, not what gearing is in general.
   */
  it('says why the standing question is being asked, from what it was measured to move', () => {
    const { said } = ask('why does that matter?');
    expect(said).toMatch(/because the colocation price was measured to move/i);
    expect(said, "names this case's own obligations").toMatch(/DSCR|cover|cushion|economics/i);
  });

  it('is honest about the questions it cannot answer', () => {
    const { said } = ask("what's the equity IRR?");
    expect(said).toMatch(/can't answer|beyond me|not something I can tell you/i);
    expect(said, 'and says what it can do instead').toMatch(/what's left|what you've set/i);
  });

  it('always leaves the question on the table', () => {
    for (const u of ["what's left?", 'what do you have so far?', 'why?', "what's the IRR?"]) {
      const { state, said } = ask(u);
      expect(state.question, `${u} keeps the question standing`).not.toBeNull();
      expect(said, `${u} re-asks it`).toMatch(/\?/);
    }
  });
});
