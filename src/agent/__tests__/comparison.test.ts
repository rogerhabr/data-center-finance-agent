import { describe, expect, it } from 'vitest';
import { lintFragments, renderStatement, type Fragment, type RecordedCall } from '../valueRef.js';

/**
 * A comparison is computed, not asserted.
 *
 * The sentence that produced this file, from a live run on 2026-10-23:
 *
 *   "The average over the debt life is 1.31x, which also sits below it."
 *
 * The covenant was 1.30x, so the average clears it. Every figure in that sentence was a
 * ref that resolved to the engine's own number; the claim about which side of the covenant
 * it fell on was prose, and nothing checked prose. The figure was right and the sentence
 * was false, in the direction that fails a deal that passes.
 *
 * The covenant was also never cited — the prose said "against the covenant" and the reader
 * never saw 1.30x — so there was nothing on the page to check the claim against. Both sides
 * are refs here for that reason.
 */

const calls: RecordedCall[] = [
  { id: 'm1', tool: 'run_model', result: { avgDscr: 1.308364294345188, minDscr: 1.0667115170180574, notMeasured: null } },
  { id: 's1', tool: 'get_scenario', result: { finance: { dscrCovenant: 1.3 } } },
];

const compare = (claim: 'above' | 'below' | 'at', path = 'avgDscr', label: string | undefined = 'the covenant'): Fragment => ({
  compare: {
    value: { call: 'm1', path, format: 'ratio' },
    against: { call: 's1', path: 'finance.dscrCovenant', format: 'ratio' },
    claim,
    label,
  },
});

describe('the direction a comparison claims', () => {
  it('renders the relation it computes, not the one it was told', () => {
    const out = renderStatement([{ text: 'Average cover is ' }, compare('above'), { text: '.' }], calls);
    expect(out.ok).toBe(true);
    if (out.ok) expect(out.text).toBe('Average cover is 1.31×, above the covenant of 1.30×.');
  });

  /*
   * The live run's mistake. 1.3084 against 1.30 is above, by less than a hundredth — which
   * is exactly the margin a reader cannot eyeball and a model evidently cannot either.
   */
  it('refuses the claim that shipped, and says which way the figures go', () => {
    const out = renderStatement([compare('below')], calls);
    expect(out.ok).toBe(false);
    if (!out.ok) {
      expect(out.wrong).toHaveLength(1);
      expect(out.wrong[0].claimed).toBe('below');
      expect(out.wrong[0].detail).toMatch(/is above/);
      expect(out.wrong[0].detail).toMatch(/not below/);
    }
  });

  it('accepts below when the figure really is below', () => {
    const out = renderStatement([compare('below', 'minDscr')], calls);
    expect(out.ok).toBe(true);
    if (out.ok) expect(out.text).toBe('1.07×, below the covenant of 1.30×');
  });

  it('refuses a claim of level when the figures differ', () => {
    const out = renderStatement([compare('at')], calls);
    expect(out.ok).toBe(false);
  });

  it('calls a figure level with itself, within a round trip', () => {
    const out = renderStatement(
      [{ compare: { value: { call: 's1', path: 'finance.dscrCovenant', format: 'ratio' }, against: { call: 's1', path: 'finance.dscrCovenant', format: 'ratio' }, claim: 'at' } }],
      calls,
    );
    expect(out.ok).toBe(true);
    if (out.ok) expect(out.text).toBe('1.30×, level with 1.30×');
  });

  /*
   * An absence is not a measurement of zero, and it is not above or below anything either.
   * A null is what the engine returns for a quantity it did not measure, and a comparison
   * against one would otherwise read as a confident "above".
   */
  it('will not place a figure against something unknown', () => {
    const out = renderStatement([compare('above', 'notMeasured')], calls);
    expect(out.ok).toBe(false);
    if (!out.ok) {
      // The guard's own words, not "unknown" — resolveRef renders a null as that word, so
      // matching it would also match the ordinary wrong-direction message.
      expect(out.wrong[0].detail).toMatch(/nothing can be said about which side/);
    }
  });

  it('reports an unresolved side as unresolved rather than guessing a direction', () => {
    const out = renderStatement([compare('above', 'noSuchPath')], calls);
    expect(out.ok).toBe(false);
    if (!out.ok) {
      expect(out.unresolved).toHaveLength(1);
      expect(out.wrong).toHaveLength(0);
    }
  });

  it('works without a label, when the threshold needs no name', () => {
    // Built inline: passing `undefined` to the helper would take its default and test the
    // labelled case while claiming to test this one.
    const out = renderStatement(
      [{ compare: { value: { call: 'm1', path: 'avgDscr', format: 'ratio' }, against: { call: 's1', path: 'finance.dscrCovenant', format: 'ratio' }, claim: 'above' } }],
      calls,
    );
    expect(out.ok).toBe(true);
    if (out.ok) expect(out.text).toBe('1.31×, above 1.30×');
  });

  it('lints the label, which is the one place words are still the agent’s', () => {
    expect(lintFragments([compare('above', 'avgDscr', 'the covenant of twelve')])).toHaveLength(1);
    expect(lintFragments([compare('above', 'avgDscr', 'the covenant of twelve')])[0].kind).toBe('figure');
  });
});

describe('a relation asserted in prose', () => {
  /*
   * The phrases, with the sentence each one was drawn from. Phrase-level rather than
   * word-level: see the note on RELATION_PHRASES for why a bare preposition cannot be the
   * rule.
   */
  it.each([
    ['the shape that shipped', 'which also sits below it'],
    ['a verb of position', 'cover falls just under in the early years'],
    ['a named threshold', 'the return is above the hurdle'],
    ['meeting one', 'the case meets the covenant'],
    ['clearing one', 'it clears the minimum'],
    ['missing one', 'it misses the target'],
    ['exceeds', 'the cost exceeds what was funded'],
    ['breaches', 'the case breaches its gearing test'],
    ['falls short', 'the cover falls short in year three'],
    ['short of', 'the price is short of the levelised cost'],
    ['than', 'the equity return is lower than the project return'],
    ['a bound', 'cover is at least adequate'],
    // Proximity, drawn from what the model actually wrote on a live run.
    ['the proximity claim that shipped', 'It looks close to the test'],
    ['in line with', 'the return is broadly in line with the hurdle'],
    ['on a par with', 'cover is on a par with the covenant'],
    ['about the same', 'the margin is about the same as the benchmark'],
    ['comparable to', 'the cost is comparable to the band'],
    ['roughly', 'the cover is roughly the covenant'],
    ['approximately', 'cover is approximately the test'],
  ])('is a finding: %s', (_name, text) => {
    const findings = lintFragments([{ text }]);
    expect(findings.filter((f) => f.kind === 'relation'), text).toHaveLength(1);
  });

  /*
   * What must still be sayable. These are the sentences the engine actually needs, and a
   * rule that refused them would be a rule the agent cannot finish under.
   */
  it.each([
    ['a span, not a comparison', 'the average over the debt life'],
    ['a failing design check, which the prompt requires naming', 'the DSCR covenant check fails on this case'],
    ['a passing one', 'every other design check passes'],
    ['structure', 'the answer below is for the case as it stands'],
    ['a direction with no threshold and no verb of position', 'cover climbs as the debt amortises'],
    ['an ordinary preposition', 'the shortfall is in the early repayment years'],
    /*
     * Verdicts. Each implies a relation and each is an opinion the agent is asked for, so
     * none is a finding — see the note on RELATION_PHRASES. If these were banned the agent
     * could not answer the question it exists to answer.
     */
    ['a judgement about headroom', 'the levelised spread over cost is thin'],
    ['a judgement about the case', 'the case is not bankable as it stands'],
    ['a judgement about cover', 'cover is comfortable once stabilised'],
    ['a sensitivity, not a threshold', 'rack density barely moves it'],
  ])('is not a finding: %s', (_name, text) => {
    expect(lintFragments([{ text }]), text).toHaveLength(0);
  });
});
