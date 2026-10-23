import { describe, expect, it } from 'vitest';
import { defaultInputs } from '../defaults.js';
import { runModel } from '../model.js';
import { adviseInputs } from '../advice.js';
import { resolvePack } from '../sensitivityPack.js';
import { hydrate } from '../../state.js';
import type { ModelInputs } from '../types.js';

/**
 * A terminal value can be underwritten or it can be known.
 *
 * A multiple applied to exit-year EBITDA is how a sale is priced before there is
 * a bid. Once there is a valuation, an offer or a price a board has agreed, the
 * figure is a fact about the deal and the model has no business re-deriving it.
 */

const at = (over: Partial<ModelInputs['finance']>): ModelInputs => {
  const i = defaultInputs('dubai');
  return { ...i, finance: { ...i.finance, exitYear: 10, ...over } };
};

const ENTERED = 900_000_000;

describe('the terminal value can be entered instead of derived', () => {
  it('applies the multiple to exit-year EBITDA on the multiple basis', () => {
    const i = at({ terminalValueBasis: 'multiple', exitEbitdaMultiple: 18 });
    const r = runModel(i);
    expect(r.exitEnterpriseValue).toBeCloseTo(r.terminalValueEbitda * 18, 6);
  });

  it('takes the entered figure as given, and ignores the multiple entirely', () => {
    const i = at({
      terminalValueBasis: 'entered',
      terminalValueUsd: ENTERED,
      // Deliberately left at a value that would produce a very different answer.
      exitEbitdaMultiple: 18,
    });
    const r = runModel(i);
    expect(r.exitEnterpriseValue).toBe(ENTERED);
    expect(r.exitEnterpriseValue).not.toBeCloseTo(r.terminalValueEbitda * 18, 0);
  });

  it('moves the multiple without touching an entered value, and the reverse', () => {
    const enteredLow = runModel(at({ terminalValueBasis: 'entered', terminalValueUsd: ENTERED, exitEbitdaMultiple: 8 }));
    const enteredHigh = runModel(at({ terminalValueBasis: 'entered', terminalValueUsd: ENTERED, exitEbitdaMultiple: 25 }));
    expect(enteredLow.exitEnterpriseValue).toBe(enteredHigh.exitEnterpriseValue);

    const byMultipleLow = runModel(at({ terminalValueBasis: 'multiple', exitEbitdaMultiple: 8, terminalValueUsd: ENTERED }));
    const byMultipleHigh = runModel(at({ terminalValueBasis: 'multiple', exitEbitdaMultiple: 25, terminalValueUsd: ENTERED }));
    expect(byMultipleHigh.exitEnterpriseValue).toBeGreaterThan(byMultipleLow.exitEnterpriseValue);
  });

  it('never sells for a negative price', () => {
    const r = runModel(at({ terminalValueBasis: 'entered', terminalValueUsd: -500_000_000 }));
    expect(r.exitEnterpriseValue).toBe(0);
  });

  it('is inert when there is no exit at all', () => {
    const r = runModel(at({ exitYear: 0, terminalValueBasis: 'entered', terminalValueUsd: ENTERED }));
    expect(r.exitEnterpriseValue).toBe(0);
    expect(r.exitEquityValue).toBe(0);
    expect(r.impliedExitMultiple).toBeNull();
  });
});

describe('the multiple the sale actually represents is reported back', () => {
  it('is the entered multiple on the multiple basis', () => {
    const r = runModel(at({ terminalValueBasis: 'multiple', exitEbitdaMultiple: 14.5 }));
    expect(r.impliedExitMultiple).toBeCloseTo(14.5, 6);
  });

  it('is what an entered value implies, which is the point of entering one', () => {
    const r = runModel(at({ terminalValueBasis: 'entered', terminalValueUsd: ENTERED }));
    expect(r.impliedExitMultiple).toBeCloseTo(ENTERED / r.terminalValueEbitda, 6);
    // And it is a different number from the multiple field, or the check is
    // testing nothing.
    expect(r.impliedExitMultiple).not.toBeCloseTo(18, 1);
  });

  it('has no multiple to report against earnings of zero or less', () => {
    const i = at({ terminalValueBasis: 'entered', terminalValueUsd: ENTERED });
    // Price the hall at nothing, so the exit year cannot make money.
    const broke = { ...i, commercial: { ...i.commercial, pricingMode: 'price' as const, priceUsdPerKwMonth: 0 } };
    const r = runModel(broke);
    expect(r.terminalValueEbitda).toBeLessThanOrEqual(0);
    expect(r.impliedExitMultiple).toBeNull();
  });
});

describe('the entered value reaches everything the derived one does', () => {
  const byMultiple = runModel(at({ terminalValueBasis: 'multiple', exitEbitdaMultiple: 18 }));
  const entered = runModel(at({ terminalValueBasis: 'entered', terminalValueUsd: ENTERED }));

  it('is taxed on the way out, like any other disposal', () => {
    expect(entered.exitTaxPaid).toBeCloseTo(ENTERED * (defaultInputs('dubai').finance.exitTaxRatePct / 100), 6);
    expect(entered.exitEnterpriseValuePostTax).toBeCloseTo(ENTERED - entered.exitTaxPaid, 6);
  });

  it('repays debt and releases the reserve out of the proceeds', () => {
    // Equity gets what is left after the lender, plus the trapped cash back.
    expect(entered.exitEquityValue).toBeLessThan(entered.exitEnterpriseValuePostTax);
  });

  it('carries into the returns that count a sale', () => {
    // A lower exit has to show up in every "with TV" measure and in none of the
    // "without TV" ones.
    expect(entered.exitEnterpriseValue).toBeLessThan(byMultiple.exitEnterpriseValue);
    expect(entered.equityIrrWithTvPct ?? 0).toBeLessThan(byMultiple.equityIrrWithTvPct ?? 0);
    expect(entered.projectIrrWithTvPct ?? 0).toBeLessThan(byMultiple.projectIrrWithTvPct ?? 0);
    expect(entered.equityIrrNoTvPct).toBeCloseTo(byMultiple.equityIrrNoTvPct ?? 0, 6);
    expect(entered.projectIrrNoTvPct).toBeCloseTo(byMultiple.projectIrrNoTvPct ?? 0, 6);
  });

  it('does not touch debt service, which happens long before any sale', () => {
    expect(entered.minDscr).toBeCloseTo(byMultiple.minDscr ?? 0, 6);
  });
});

describe('the case cannot quietly sell for nothing', () => {
  it('asks for a value when the basis says one was entered and none was', () => {
    const advice = adviseInputs(at({ terminalValueBasis: 'entered', terminalValueUsd: 0 }));
    const stop = advice.find((a) => a.key === 'terminalValueUsd');
    expect(stop?.level).toBe('stop');
  });

  it('does not ask for a multiple on a case that is not using one', () => {
    const advice = adviseInputs(at({ terminalValueBasis: 'entered', terminalValueUsd: ENTERED, exitEbitdaMultiple: 0 }));
    expect(advice.some((a) => a.key === 'exitEbitdaMultiple')).toBe(false);
  });

  it('still asks for a multiple on a case that is using one', () => {
    const advice = adviseInputs(at({ terminalValueBasis: 'multiple', exitEbitdaMultiple: 0 }));
    expect(advice.find((a) => a.key === 'exitEbitdaMultiple')?.level).toBe('stop');
  });
});

describe('a model saved before the basis existed', () => {
  it('keeps deriving from the multiple, rather than being re-valued on open', () => {
    const saved = structuredClone(defaultInputs('dubai')) as Partial<ModelInputs> & Record<string, unknown>;
    const finance = saved.finance as unknown as Record<string, unknown>;
    delete finance.terminalValueBasis;
    delete finance.terminalValueUsd;
    const filled = hydrate(saved);
    expect(filled.finance.terminalValueBasis).toBe('multiple');
    expect(filled.finance.terminalValueUsd).toBe(0);
  });
});

/**
 * Flexing an input the case has been told not to use produces a grid that is
 * the same number repeated. The pack measures that rather than predicting it,
 * so this needs no special case — but it does need to actually happen.
 */
describe('the sensitivity pack notices the multiple has stopped mattering', () => {
  it('drops every exit-multiple grid once the value is entered', () => {
    const { grids, dropped } = resolvePack(
      at({ terminalValueBasis: 'entered', terminalValueUsd: ENTERED }),
    );
    const kept = grids.filter((g) => g.rowAxis === 'exit-multiple' || g.columnAxis === 'exit-multiple');
    expect(kept).toHaveLength(0);
    const reason = dropped.find((d) => d.rowAxis === 'exit-multiple' || d.columnAxis === 'exit-multiple');
    expect(reason?.why).toContain('does not move');
  });

  it('keeps them while the multiple is what the exit is struck on', () => {
    const { grids } = resolvePack(at({ terminalValueBasis: 'multiple', exitEbitdaMultiple: 18 }));
    const kept = grids.filter((g) => g.rowAxis === 'exit-multiple' || g.columnAxis === 'exit-multiple');
    expect(kept.length).toBeGreaterThan(0);
  });
});
