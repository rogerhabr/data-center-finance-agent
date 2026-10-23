import { describe, expect, it } from 'vitest';
import { defaultInputs } from '../../engine/defaults.js';
import { runModel } from '../../engine/model.js';
import { asFigure, diffScenario, DIFF_METRICS, direction, verdictOf, type MetricDelta, type ScenarioDiff } from '../scenarioDiff.js';
import { betterPueValues, worsePueValues } from '../../testing/pue.js';

/**
 * The approval surface.
 *
 * The property that has to hold above all others is that showing the preview does not
 * apply the change. A diff that mutated the live scenario would commit at the moment it
 * offered to show, and the gate would be decoration.
 */

const base = () => defaultInputs();

/*
 * The lever these tests pull.
 *
 * They used to propose `{ pue: 1.7 }`, which was the clearest possible way to say "make
 * this case worse". PUE is derived now, so that change names a field the section does not
 * have — and before the guard in `diffScenario` it produced a diff with every headline
 * flat, which reads as "this change is harmless" rather than "this change is nonsense".
 * The loop temperatures are what move PUE now; see src/testing/pue.ts for the direction,
 * which is the opposite of most people's intuition.
 */
const worse = () => ({ section: 'technical', values: worsePueValues(base()) });
const better = () => ({ section: 'technical', values: betterPueValues(base()) });

describe('showing a change does not make it', () => {
  it('leaves the scenario it was given untouched', () => {
    const inputs = base();
    const snapshot = structuredClone(inputs);
    diffScenario(inputs, worse());
    expect(inputs).toEqual(snapshot);
  });

  it('leaves it untouched even when the change breaks the engine', () => {
    const inputs = base();
    const snapshot = structuredClone(inputs);
    diffScenario(inputs, { section: 'nope', values: { x: 1 } });
    expect(inputs).toEqual(snapshot);
  });

  it('reports the before figures the live scenario actually produces', () => {
    const inputs = base();
    const live = runModel(inputs) as unknown as Record<string, number>;
    const diff = diffScenario(inputs, worse());
    const irr = diff.metrics.find((m) => m.key === 'equityIrrWithTvPct');
    expect(irr?.before).toBeCloseTo(live.equityIrrWithTvPct, 6);
  });
});

describe('what the change would do', () => {
  it('names every input it would move, with the value it would replace', () => {
    const inputs = base();
    // Any entered numeric field does: this is about the diff, not about the field. It
    // used to be `pue`, which is derived now and cannot be the subject of a change.
    const was = inputs.technical.itUtilisationPct;
    const diff = diffScenario(inputs, { section: 'technical', values: { itUtilisationPct: 65 } });
    expect(diff.changes).toEqual([
      { section: 'technical', field: 'itUtilisationPct', before: was, after: 65 },
    ]);
  });

  // The point of the whole surface: not "PUE becomes 1.45" but what that costs.
  it('reports the consequence, not only the input', () => {
    const diff = diffScenario(base(), worse());
    const irr = diff.metrics.find((m) => m.key === 'equityIrrWithTvPct');
    expect(irr?.after).not.toBeNull();
    expect(irr?.after).not.toBeCloseTo(irr?.before ?? 0, 6);
    expect(irr?.direction).not.toBe('flat');
  });

  it('moves the right way: a worse PUE costs money', () => {
    const diff = diffScenario(base(), worse());
    const irr = diff.metrics.find((m) => m.key === 'equityIrrWithTvPct');
    const pue = diff.metrics.find((m) => m.key === 'effectivePue');
    expect(pue?.direction).toBe('up');
    expect(irr?.direction).toBe('down');
  });

  it('reports every headline, every time, so nothing is quietly dropped', () => {
    const diff = diffScenario(base(), worse());
    expect(diff.metrics.map((m) => m.key)).toEqual(DIFF_METRICS.map((m) => m.key));
  });
});

describe('a change that does nothing', () => {
  it('is flat, not an improvement', () => {
    const inputs = base();
    const diff = diffScenario(inputs, {
      section: 'technical',
      values: { itUtilisationPct: inputs.technical.itUtilisationPct },
    });
    for (const metric of diff.metrics) {
      expect(metric.direction, metric.key).toBe('flat');
    }
    expect(verdictOf(diff)).toBe('neutral');
  });

  /*
   * Floating-point noise is not a change.
   *
   * Without a threshold an unrelated input nudges the twelfth decimal of every metric and
   * the surface flags nine movements for one edit, which trains a reviewer to stop
   * reading it.
   */
  it('does not report arithmetic noise as movement', () => {
    const inputs = base();
    const diff = diffScenario(inputs, {
      section: 'commercial',
      values: { leaseTermYears: inputs.commercial.leaseTermYears },
    });
    expect(diff.metrics.filter((m) => m.direction !== 'flat')).toEqual([]);
  });

  /*
   * The threshold, exercised directly.
   *
   * Setting an input to its own value gives a delta of exactly zero, which reads as flat
   * whether or not a threshold exists — so the test above cannot tell. These can: a move
   * in the twelfth decimal is noise, a move in the third is not.
   */
  it('treats a twelfth-decimal move as flat and a real one as movement', () => {
    expect(direction(1.1096968475099735, 1.1096968475099740).direction).toBe('flat');
    expect(direction(1.1096968475, 1.1996968475).direction).toBe('up');
    expect(direction(251_518_188.8, 251_518_188.8000001).direction).toBe('flat');
    expect(direction(251_518_188.8, 251_600_000).direction).toBe('up');
    expect(direction(5, 4).direction).toBe('down');
  });
});

describe('a change that cannot be computed', () => {
  it('is reported as broken, not as a diff with numbers on one side', () => {
    const diff = diffScenario(base(), { section: 'vibes', values: { x: 1 } });
    expect(diff.error).toContain('vibes');
    expect(diff.metrics).toEqual([]);
    expect(verdictOf(diff)).toBe('unknown');
  });

  /*
   * A field that does not exist must not come back flat.
   *
   * This is the failure this surface is least able to survive, because it does not look
   * like a failure. An unrecognised key written onto the clone changes nothing, so every
   * headline reads flat and the verdict reads `neutral` — which a reviewer correctly
   * understands as "approving this is harmless". It is not harmless; it is meaningless,
   * and the two have to be distinguishable.
   *
   * `pue` is the case that made it reachable rather than hypothetical: it was an entered
   * field until PUE became derived, it is still what everyone in the domain reaches for
   * first, and the model's own tool schema will happily emit it.
   */
  it.each(['pue', 'energyBasis', 'notAField'])(
    'refuses "%s" as a field that does not exist, rather than reporting it as flat',
    (field) => {
      const diff = diffScenario(base(), { section: 'technical', values: { [field]: 1.6 } });
      expect(diff.error).toContain(field);
      expect(diff.metrics).toEqual([]);
      expect(verdictOf(diff)).toBe('unknown');
      // The distinction, asserted against the thing it is distinguishable from: a real
      // change of no consequence is `neutral`, and this must not reach that word.
      expect(verdictOf(diff)).not.toBe('neutral');
    },
  );

  // Named individually, so the message tells a reader which of their fields was wrong
  // rather than that one of them was.
  it('names each bad field when a change mixes good ones with bad', () => {
    const diff = diffScenario(base(), {
      section: 'technical',
      values: { fwsLiquidSupplyTempC: 20, pue: 1.6, nope: 3 },
    });
    expect(diff.error).toContain('pue');
    expect(diff.error).toContain('nope');
    expect(diff.error).not.toContain('fwsLiquidSupplyTempC');
  });
});

describe('the verdict', () => {
  it('calls an all-good change better', () => {
    // A warmer loop: better COP, more free-cooling hours, and no cost side to it in the
    // model, so every headline the diff reports moves the good way at once.
    const diff = diffScenario(base(), better());
    const moved = diff.metrics.filter((m) => m.direction !== 'flat' && m.direction !== 'unknown');
    expect(moved.length).toBeGreaterThan(0);
    expect(['better', 'mixed']).toContain(verdictOf(diff));
  });

  it('calls a damaging change worse', () => {
    const diff = diffScenario(base(), worse());
    expect(['worse', 'mixed']).toContain(verdictOf(diff));
  });

  // Direction and goodness are different things, and a surface that confuses them tells
  // a reviewer that a rising cost is good news.
  it('knows that a falling cost is good and a falling DSCR is not', () => {
    const cost = DIFF_METRICS.find((m) => m.key === 'levelisedCostUsdPerKwMonth');
    const dscr = DIFF_METRICS.find((m) => m.key === 'minDscr');
    expect(cost?.lowerIsBetter).toBe(true);
    expect(dscr?.lowerIsBetter).toBe(false);
  });

  it('is unknown when every headline is unknown, not neutral', () => {
    const diff = {
      changes: [],
      error: null,
      metrics: DIFF_METRICS.map((m) => ({
        ...m,
        before: null,
        after: null,
        delta: null,
        direction: 'unknown' as const,
      })),
    };
    expect(verdictOf(diff)).toBe('unknown');
  });
});

describe('an unknown figure', () => {
  /*
   * Tested directly, because no input reaches it.
   *
   * The first version of this cleared the UPS efficiency and asserted inside an `if
   * (before === null)` — but none of the headline metrics goes null on that input, so the
   * body never ran and a mutation turning unknown deltas into zero survived the whole
   * suite. An assertion guarded by a condition that is never true is not an assertion.
   */
  it.each([
    [null, 5],
    [5, null],
    [null, null],
  ])('gives an unknown delta for %s to %s, never a zero one', (before, after) => {
    const result = direction(before, after);
    expect(result.delta).toBeNull();
    expect(result.direction).toBe('unknown');
  });

  // The engine's own nulls reach the surface as unknown rather than as a figure.
  it.each([
    [null, null],
    [undefined, null],
    [Number.NaN, null],
    [Number.POSITIVE_INFINITY, null],
    [Number.NEGATIVE_INFINITY, null],
    ['1.42', null],
    [1.42, 1.42],
    [0, 0],
  ])('reads %s as %s', (input, expected) => {
    expect(asFigure(input)).toBe(expected);
  });
});

describe('a change the engine cannot run', () => {
  // An engine that throws is a state no input constructs on demand, so the runner is
  // injected. Without this the branch that stops a broken change being approved was
  // never executed by anything.
  it('is reported as broken rather than as a clean diff', () => {
    const diff = diffScenario(
      base(),
      worse(),
      () => {
        throw new Error('the engine fell over');
      },
    );
    expect(diff.error).toContain('the engine fell over');
    expect(diff.metrics).toEqual([]);
    expect(verdictOf(diff)).toBe('unknown');
    // The inputs it would have changed are still named, so a reviewer can see what was
    // being attempted when it broke — both of them, because the loop moves in pairs.
    expect(diff.changes.map((c) => c.field)).toEqual([
      'fwsLiquidSupplyTempC',
      'fwsLiquidReturnTempC',
    ]);
  });
});

describe('direction is not the same as good news', () => {
  const metric = (over: Partial<MetricDelta>): MetricDelta => ({
    key: 'k',
    label: 'l',
    format: 'number',
    before: 1,
    after: 2,
    delta: 1,
    direction: 'up',
    lowerIsBetter: false,
    ...over,
  });
  const diff = (metrics: MetricDelta[]): ScenarioDiff => ({ changes: [], metrics, error: null });

  /*
   * A rising cost and a rising return are both "up" and only one is good. A surface that
   * conflates them tells a reviewer their levelised cost going up is an improvement, and
   * a mutation dropping lowerIsBetter survived until these existed.
   */
  it('calls a rising cost worse and a falling cost better', () => {
    expect(verdictOf(diff([metric({ lowerIsBetter: true, direction: 'up' })]))).toBe('worse');
    expect(verdictOf(diff([metric({ lowerIsBetter: true, direction: 'down' })]))).toBe('better');
  });

  it('calls a rising return better and a falling return worse', () => {
    expect(verdictOf(diff([metric({ lowerIsBetter: false, direction: 'up' })]))).toBe('better');
    expect(verdictOf(diff([metric({ lowerIsBetter: false, direction: 'down' })]))).toBe('worse');
  });

  it('calls a cheaper but lower-returning change mixed', () => {
    expect(
      verdictOf(
        diff([
          metric({ key: 'cost', lowerIsBetter: true, direction: 'down' }),
          metric({ key: 'irr', lowerIsBetter: false, direction: 'down' }),
        ]),
      ),
    ).toBe('mixed');
  });
});
