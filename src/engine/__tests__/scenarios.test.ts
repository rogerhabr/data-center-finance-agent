import { describe, expect, it } from 'vitest';
import { defaultInputs } from '../defaults.js';
import { runModel } from '../model.js';
import {
  MATRIX_METRICS,
  SCENARIOS,
  applyScenario,
  axisValue,
  describeMove,
  distinctScenarioMoves,
  movedValue,
  scenarioMatrix,
  scenarioMoves,
  type Scenario,
  type ScenarioMove,
} from '../scenarios.js';
import {
  METRIC_FORMATS,
  METRIC_SOLVE_TOLERANCE,
  applyAxis,
  metricValue,
  solveForTarget,
} from '../sensitivity.js';

const base = defaultInputs('dubai');

const column = (id: string, inputs = base) =>
  scenarioMatrix(inputs).columns.find((c) => c.scenario.id === id)!;

describe('scenario definitions', () => {
  it('declares a basis, a source and a method on every move', () => {
    for (const { scenario, move } of scenarioMoves()) {
      const where = `${scenario.id} / ${move.axis}`;
      expect(move.basis, where).toMatch(/^(published|derived|estimated)$/);
      expect(move.source.length, where).toBeGreaterThan(20);
      expect(move.method.length, where).toBeGreaterThan(60);
    }
  });

  /*
   * The rule that cost this repository the most: a citation nobody has opened is
   * worse than an admitted estimate. So an unverified move must carry a route to
   * settling it, and no move may claim `published` without `verified`.
   */
  it('never claims published without having verified, and always leaves a route', () => {
    for (const move of distinctScenarioMoves()) {
      if (move.basis === 'published') expect(move.verified, move.axis).toBe(true);
      if (!move.verified) expect(move.verifyAt, move.axis).toBeTruthy();
    }
  });

  it('names the publication the figure was attributed to, in the method', () => {
    // Keyed on scenario and axis, not axis alone: two moves act on `lease-price`
    // and keying on the axis silently kept whichever came last, so this asserted
    // the growth figure against the reversal's prose and failed. Worth the comment
    // because the next person will reach for the axis too.
    const moveIn = (scenarioId: string, axis: string) =>
      scenarioMoves().find(({ scenario, move }) => scenario.id === scenarioId && move.axis === axis)!
        .move;

    expect(moveIn('market-cost-escalation', 'capex-index').method).toContain('5.5%');
    expect(moveIn('market-cost-escalation', 'capex-index').source).toContain('Turner & Townsend');
    expect(moveIn('market-price-growth', 'lease-price').method).toContain('6.5%');
    expect(moveIn('market-price-growth', 'lease-price').source).toContain('CBRE');
    expect(moveIn('rate-cycle-repeat', 'interest-rate').method).toContain('425bp');
    expect(moveIn('rate-cycle-repeat', 'interest-rate').source).toContain('FOMC');
  });

  /*
   * The rate move's own arithmetic, checked here rather than trusted. The method
   * claims seven steps summing to 425bp and a move of +4.25 points; if somebody
   * edits the constant and not the prose, or the prose and not the constant, this
   * is what catches it.
   */
  it('applies the rate move the method describes', () => {
    const move = distinctScenarioMoves().find((m) => m.axis === 'interest-rate')!;
    expect(25 + 50 + 4 * 75 + 50).toBe(425);
    expect(move.amount).toBeCloseTo(425 / 100, 10);
    expect(move.kind).toBe('delta');
  });

  it('derives the downside price leg as the exact reciprocal of the growth leg', () => {
    const growth = SCENARIOS.find((s) => s.id === 'market-price-growth')!.moves[0];
    const downside = SCENARIOS.find((s) => s.id === 'combined-downside')!.moves.find(
      (m) => m.axis === 'lease-price',
    )!;
    expect(downside.amount * growth.amount).toBeCloseTo(1, 12);
    expect(downside.basis).toBe('derived');
  });

  /*
   * Sixteen digits of a factor derived from a two-significant-figure published
   * number is a false claim about precision, and the raw reciprocal printed as
   * `x0.9389671361502347` on screen and in the workbook before this was fixed.
   */
  it('writes a move to four decimals without rounding the value it stores', () => {
    const downside = SCENARIOS.find((s) => s.id === 'combined-downside')!.moves.find(
      (m) => m.axis === 'lease-price',
    )!;
    expect(describeMove(downside)).toBe('x0.939');
    expect(describeMove(downside)).not.toContain('0.93896');
    // The stored amount is untouched, so the arithmetic is still exact.
    expect(downside.amount).not.toBe(0.939);
    expect(downside.amount * 1.065).toBeCloseTo(1, 12);

    expect(describeMove({ ...downside, kind: 'factor', amount: 1.055 })).toBe('x1.055');
    expect(describeMove({ ...downside, kind: 'delta', amount: 4.25 })).toBe('+4.25');
    expect(describeMove({ ...downside, kind: 'delta', amount: -2 })).toBe('-2');
    expect(describeMove({ ...downside, kind: 'absolute', amount: 180 })).toBe('= 180');
  });

  it('has a base column that moves nothing', () => {
    expect(SCENARIOS[0].id).toBe('base');
    expect(SCENARIOS[0].moves).toHaveLength(0);
    expect(SCENARIOS[0].breakEven).toBeUndefined();
  });

  it('gives every scenario either moves or a break-even, never both and never neither', () => {
    for (const s of SCENARIOS) {
      if (s.id === 'base') continue;
      const hasMoves = s.moves.length > 0;
      const hasSolve = s.breakEven !== undefined;
      expect(hasMoves !== hasSolve, s.id).toBe(true);
    }
  });
});

describe('applying a move', () => {
  it('multiplies for a factor and adds for a delta, off the case own value', () => {
    const factor: ScenarioMove = {
      axis: 'capex-index',
      kind: 'factor',
      amount: 2,
      basis: 'estimated',
      source: 'test',
      method: 'test',
      verified: false,
      verifyAt: 'test',
    };
    expect(movedValue(base, factor)).toBeCloseTo(base.cost.regionalCostIndex * 2, 10);
    expect(movedValue(base, { ...factor, kind: 'delta', amount: 0.5 })).toBeCloseTo(
      base.cost.regionalCostIndex + 0.5,
      10,
    );
    expect(movedValue(base, { ...factor, kind: 'absolute', amount: 1.7 })).toBe(1.7);
  });

  /*
   * The sentinel defect, in the one place it could come back.
   *
   * A factor on an unentered price must be null, not zero and not the factor. The
   * whole nullability change in this repository exists because `0` kept standing
   * in for "not entered" and getting arithmetic done to it; a scenario that
   * reported "+6.5% on the rate" for a case with no rate would be that defect
   * again, one layer out.
   */
  it('returns null rather than a number when the case has not entered the axis', () => {
    const unpriced = {
      ...base,
      commercial: { ...base.commercial, priceUsdPerKwMonth: null },
    };
    expect(axisValue(unpriced, 'lease-price')).toBeNull();
    const growth = SCENARIOS.find((s) => s.id === 'market-price-growth')!.moves[0];
    expect(movedValue(unpriced, growth)).toBeNull();
  });

  it('skips a move it cannot apply and says which, rather than applying a wrong one', () => {
    const unpriced = {
      ...base,
      commercial: { ...base.commercial, priceUsdPerKwMonth: null },
    };
    const downside = SCENARIOS.find((s) => s.id === 'combined-downside')!;
    const { inputs, skipped } = applyScenario(unpriced, downside);
    expect(skipped.map((m) => m.axis)).toEqual(['lease-price']);
    expect(inputs.commercial.priceUsdPerKwMonth).toBeNull();
    // The other two legs still applied, so a partly priced case still gets the
    // analysis it can support instead of nothing.
    expect(inputs.cost.regionalCostIndex).toBeGreaterThan(base.cost.regionalCostIndex);
    expect(inputs.finance.interestRatePct).toBeGreaterThan(base.finance.interestRatePct);
  });

  it('applies every leg of a multi-move scenario, not just the first', () => {
    const downside = SCENARIOS.find((s) => s.id === 'combined-downside')!;
    const { inputs, skipped } = applyScenario(base, downside);
    expect(skipped).toHaveLength(0);
    expect(inputs.cost.regionalCostIndex).toBeCloseTo(base.cost.regionalCostIndex * 1.055, 10);
    expect(inputs.finance.interestRatePct).toBeCloseTo(base.finance.interestRatePct + 4.25, 10);
    expect(inputs.commercial.priceUsdPerKwMonth!).toBeCloseTo(
      base.commercial.priceUsdPerKwMonth! / 1.065,
      8,
    );
  });

  it('reads every axis back off the case it was applied to', () => {
    const axes = (
      ['lease-price', 'yield-on-cost', 'lease-term', 'capex-index', 'interest-rate', 'exit-multiple', 'gearing'] as const
    );
    for (const axis of axes) {
      // 7 is inside every axis's plausible range, which matters: `lease-term`
      // also moves the horizon and the exit, so a value outside the range would
      // test the clamps rather than the round trip.
      expect(axisValue(applyAxis(base, axis, 7), axis), axis).toBe(7);
    }
  });
});

describe('the matrix', () => {
  const matrix = scenarioMatrix(base);

  it('runs every scenario against every metric', () => {
    expect(matrix.columns).toHaveLength(SCENARIOS.length);
    expect(matrix.metrics).toEqual([...MATRIX_METRICS]);
    for (const col of matrix.columns) {
      expect(col.cells.map((c) => c.metric), col.scenario.id).toEqual([...MATRIX_METRICS]);
    }
  });

  it('reports the base column as the unmodified case, to the digit', () => {
    const results = runModel(base);
    const col = column('base');
    for (const cellOf of col.cells) {
      expect(cellOf.value, cellOf.metric).toBe(metricValue(results, cellOf.metric));
      expect(cellOf.delta, cellOf.metric).toBe(0);
    }
  });

  it('measures every delta against the base column', () => {
    const baseCol = column('base');
    for (const col of matrix.columns) {
      col.cells.forEach((cellOf, i) => {
        const b = baseCol.cells[i].value;
        if (cellOf.value === null || b === null) {
          expect(cellOf.delta, `${col.scenario.id}/${cellOf.metric}`).toBeNull();
        } else {
          expect(cellOf.delta, `${col.scenario.id}/${cellOf.metric}`).toBeCloseTo(
            cellOf.value - b,
            10,
          );
        }
      });
    }
  });

  /*
   * Direction, named metric by named metric.
   *
   * Asserting only that the downside differs from the base would pass if the sign
   * were inverted, which is the mutation that actually matters here — a scenario
   * deck that shows the downside improving the case is worse than no deck.
   */
  it('moves each single-leg scenario the way its narrative says', () => {
    const dscrOf = (id: string) =>
      column(id).cells.find((c) => c.metric === 'min-dscr')!.value!;
    const irrOf = (id: string) =>
      column(id).cells.find((c) => c.metric === 'levered-with-tv')!.value!;

    expect(dscrOf('market-price-growth')).toBeGreaterThan(dscrOf('base'));
    expect(irrOf('market-price-growth')).toBeGreaterThan(irrOf('base'));

    expect(dscrOf('market-cost-escalation')).toBeLessThan(dscrOf('base'));
    expect(irrOf('market-cost-escalation')).toBeLessThan(irrOf('base'));

    expect(dscrOf('rate-cycle-repeat')).toBeLessThan(dscrOf('base'));
    expect(irrOf('rate-cycle-repeat')).toBeLessThan(irrOf('base'));

    // Worse than any single leg, because all three are stacked.
    expect(dscrOf('combined-downside')).toBeLessThan(dscrOf('market-cost-escalation'));
    expect(dscrOf('combined-downside')).toBeLessThan(dscrOf('rate-cycle-repeat'));
  });

  it('says why a cell is absent rather than printing a zero', () => {
    for (const col of matrix.columns) {
      for (const cellOf of col.cells) {
        if (cellOf.value === null) {
          expect(cellOf.unknownBecause, `${col.scenario.id}/${cellOf.metric}`).toBeTruthy();
          expect(cellOf.unknownBecause, `${col.scenario.id}/${cellOf.metric}`).toContain(
            'not a return of zero',
          );
        } else {
          expect(cellOf.unknownBecause, `${col.scenario.id}/${cellOf.metric}`).toBeUndefined();
        }
      }
    }
  });

  it('leaves at least one cell absent on this case, so the absent path is exercised', () => {
    // Guards the test above from being vacuous. The reference case has no levered
    // IRR without terminal value under the stacked downside, so if that stops
    // being true the assertion about `unknownBecause` stops testing anything and
    // this fails first and says so.
    const absent = matrix.columns.flatMap((c) => c.cells).filter((c) => c.value === null);
    expect(absent.length).toBeGreaterThan(0);
  });
});

describe('break-even columns', () => {
  it('solves to the threshold read off the case own criteria', () => {
    const col = column('breakeven-price-to-covenant');
    expect(col.solved!.target).toBe(base.criteria.lockupDscr);
    expect(col.solved!.axis).toBe('lease-price');
    expect(col.solved!.value).not.toBeNull();
  });

  /*
   * The residual, measured. This is the assertion that caught the tolerance
   * defect: one `tolerance` was serving both the metric and the axis, in unrelated
   * units, and on the capex index the axis test ended the search at an equity IRR
   * of 14.97 against a target of 15.00.
   *
   * **Bounded by the display format, not by METRIC_SOLVE_TOLERANCE.** Asserting
   * the residual against the same constant the solver was given is the vacuous
   * shape: loosening `min-dscr` from 0.001 to 0.01 loosened the assertion with it
   * and the mutation survived. What actually has to hold is that the residual
   * cannot change the digit a reader sees, so the bound comes off `METRIC_FORMATS`
   * — half of the last displayed place — which is a different source and does not
   * move when the solver's tolerance does.
   */
  const displayBound = (metric: (typeof MATRIX_METRICS)[number]) => {
    const decimals = (METRIC_FORMATS[metric].match(/0\.(0+)/)?.[1] ?? '').length;
    return 0.5 * 10 ** -decimals;
  };

  it('lands inside half the last displayed digit, and reports what it achieved', () => {
    let checked = 0;
    for (const col of scenarioMatrix(base).columns) {
      if (!col.solved || col.solved.value === null) continue;
      const be = col.scenario.breakEven!;
      expect(col.solved.achieved, col.scenario.id).not.toBeNull();
      expect(
        Math.abs(col.solved.achieved! - col.solved.target),
        `${col.scenario.id} residual`,
      ).toBeLessThan(displayBound(be.metric));
      /*
       * Two bounds, because one mutation escapes each.
       *
       * The display bound alone missed the axis tolerance collapsing back onto
       * the metric tolerance: that leaves an equity IRR residual of about 0.03,
       * which is wrong but still inside the 0.05 a one-decimal display allows.
       * The solver's own tolerance is the tighter bound and catches it. On its
       * own that one is circular — it is the constant the solver was handed — so
       * the `<=` below is what makes the pair sound: the constant cannot be
       * loosened past what the display needs, and the solver must then honour it.
       */
      expect(
        Math.abs(col.solved.achieved! - col.solved.target),
        `${col.scenario.id} residual against the solver own tolerance`,
      ).toBeLessThan(METRIC_SOLVE_TOLERANCE[be.metric]);
      expect(METRIC_SOLVE_TOLERANCE[be.metric], be.metric).toBeLessThanOrEqual(
        displayBound(be.metric),
      );
      checked += 1;
    }
    // The denominator. A loop that scored nothing passes every assertion in it.
    expect(checked).toBe(3);
  });

  it('reports the achieved value from the solved case, not from the base', () => {
    const col = column('breakeven-capex-to-hurdle');
    const be = col.scenario.breakEven!;
    const atSolved = runModel(applyAxis(base, be.axis, col.solved!.value!));
    expect(col.solved!.achieved).toBe(metricValue(atSolved, be.metric));
    // And it is not simply the base value echoed back.
    expect(col.solved!.achieved).not.toBe(metricValue(runModel(base), be.metric));
  });

  it('expresses the move as a percentage of the case own value', () => {
    const col = column('breakeven-price-to-covenant');
    const current = base.commercial.priceUsdPerKwMonth!;
    expect(col.solved!.movePct).toBeCloseTo(
      ((col.solved!.value! - current) / current) * 100,
      8,
    );
  });

  it('fills the metric cells from the solved case, not the base case', () => {
    const col = column('breakeven-price-to-covenant');
    const atSolved = runModel(applyAxis(base, 'lease-price', col.solved!.value!));
    col.cells.forEach((cellOf) => {
      expect(cellOf.value, cellOf.metric).toBe(metricValue(atSolved, cellOf.metric));
    });
  });

  /*
   * The honest answer when the threshold is not in the bracket.
   *
   * Built by narrowing the bracket rather than by breaking the case, so the test
   * is about the reporting and not about an engine edge.
   */
  it('reports a threshold it cannot reach instead of returning a wrong number', () => {
    const impossible: Scenario = {
      id: 'breakeven-price-to-covenant',
      label: 'test',
      narrative: 'test',
      moves: [],
      breakEven: {
        axis: 'lease-price',
        metric: 'min-dscr',
        target: () => 99,
        targetLabel: 'unreachable cover',
        bracket: [100, 200],
      },
    };
    const col = scenarioMatrix(base, [impossible]).columns[0];
    expect(col.solved!.value).toBeNull();
    expect(col.solved!.achieved).toBeNull();
    expect(col.solved!.movePct).toBeNull();
    expect(col.solved!.unknownBecause).toContain('does not reach 99');
    expect(col.solved!.unknownBecause).toContain('between 100 and 200');
    expect(col.solved!.unknownBecause).toContain('finding about this case');
    for (const cellOf of col.cells) expect(cellOf.value).toBeNull();
  });

  it('brackets every shipped break-even on every shipped region', () => {
    // The brackets are hand-chosen constants, so they are the kind of thing that
    // silently stops containing the crossing when a region is added. A null solve
    // is reported rather than hidden, which means it would not fail anything —
    // this is what notices.
    const unbracketed: string[] = [];
    for (const region of ['dubai', 'riyadh', 'frankfurt', 'dublin', 'singapore'] as const) {
      const inputs = defaultInputs(region);
      for (const col of scenarioMatrix(inputs).columns) {
        if (col.scenario.breakEven && col.solved!.value === null) {
          unbracketed.push(`${region}/${col.scenario.id}`);
        }
      }
    }
    expect(unbracketed).toEqual([]);
  });

  it('agrees with solveForTarget called directly', () => {
    const col = column('breakeven-rate-to-covenant');
    const be = col.scenario.breakEven!;
    expect(col.solved!.value).toBeCloseTo(
      solveForTarget(base, be.axis, be.metric, base.criteria.lockupDscr, be.bracket)!,
      10,
    );
  });
});
