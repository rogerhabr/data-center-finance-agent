import { afterEach, describe, expect, it, vi } from 'vitest';
import { STARTER_CASES } from '../cases';
import { withDerivedInputs } from '../defaults';
import { runModel } from '../model';
import { runChecks } from '../checks';
import { runPanel } from '../../agents/panel';
import { liquidPathKey } from '../reference';
import { captureRateFor } from '../deployment';

/**
 * The cases that ship with the model.
 *
 * A starter case is a specification a person gave in a sentence — a site, a
 * load, a cooling split — and the test is that the sentence survives. The
 * figures below are asserted because they are the brief; the performance that
 * follows from them is not, because that is the engine's answer and it is
 * allowed to change.
 *
 * The one thing asserted about every case regardless is that it runs: an engine
 * that throws, or a case that lands on a NaN, is not a starting point.
 */

const KUWAIT = STARTER_CASES.find((c) => c.id === 'kuwait-googliquid');

describe('every starter case is a case the engine can run', () => {
  it.each(STARTER_CASES.map((c) => [c.name, c] as const))('%s computes', (_name, starter) => {
    const inputs = starter.build();
    const results = runModel(inputs);

    // Nothing headline may come back as a NaN. A NaN reaches the screen as
    // "$NaNM" and reads as a broken app rather than a wrong assumption.
    for (const [label, value] of [
      ['capex', results.capex.total],
      ['effective PUE', results.effectivePue],
      ['annual energy', results.architecture.annualEnergyMwh],
      ['stabilised revenue', results.stabilisedRevenue],
      ['stabilised EBITDA', results.stabilisedEbitda],
      ['min DSCR', results.minDscr],
      ['WACC', results.waccPct],
    ] as const) {
      expect(Number.isFinite(value), `${label} is ${value}`).toBe(true);
    }

    // The checks and the panel both have to run over it without throwing —
    // they are what the reader sees first, and a starter case is the one input
    // nobody typed and therefore nobody has sanity-checked by eye.
    expect(runChecks(inputs, results).length).toBeGreaterThan(0);
    expect(runPanel(inputs, results).agents.length).toBe(5);
  });

  it('has no two cases sharing an id or a name', () => {
    const ids = STARTER_CASES.map((c) => c.id);
    const names = STARTER_CASES.map((c) => c.name);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(names).size).toBe(names.length);
  });

  /**
   * `build()` is a function rather than a constant because the contract start
   * date defaults to the first of next January. A case frozen at module load
   * would carry whichever January was next when the bundle was built.
   */
  it('builds a fresh copy each time, sharing no mutable state', () => {
    for (const starter of STARTER_CASES) {
      const a = starter.build();
      const b = starter.build();
      expect(a).not.toBe(b);
      expect(a.technical).not.toBe(b.technical);
      a.technical.projectName = 'mutated';
      expect(b.technical.projectName).not.toBe('mutated');
    }
  });

  /**
   * The actual reason `build` is a function.
   *
   * The contract start date defaults to the first of next January. Held as a
   * module constant the case would carry whichever January was next when the
   * bundle was built — so a deployment left running past New Year would open its
   * starter cases on a closing date already in the past. Moving the clock two
   * years forward has to move the date with it.
   */
  it('takes its start date from the clock, not from build time', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2028-06-15T00:00:00Z'));
    for (const starter of STARTER_CASES) {
      expect(starter.build().technical.startDate).toBe('2029-01-01');
    }
    vi.setSystemTime(new Date('2031-02-02T00:00:00Z'));
    for (const starter of STARTER_CASES) {
      expect(starter.build().technical.startDate).toBe('2032-01-01');
    }
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('Kuwait GOOGLIQUID is the case that was asked for', () => {
  it('exists', () => {
    expect(KUWAIT).toBeDefined();
  });

  it('is 6.5 MW split 80% liquid and 20% air, in Kuwait, under that name', () => {
    const d = withDerivedInputs(KUWAIT!.build());

    expect(d.technical.projectName).toBe('Kuwait GOOGLIQUID');
    expect(d.technical.region).toBe('kuwait-city');

    // The split is the specification. 5.2 MW on cold plates, 1.3 MW on air.
    expect(d.technical.dlcLoadKw).toBe(5200);
    expect(d.technical.airLoadKw).toBe(1300);

    // itLoadMw is derived from the two above, not entered — this asserts the
    // derivation agrees with the brief rather than that a field was set.
    expect(d.technical.itLoadMw).toBeCloseTo(6.5, 6);

    const total = d.technical.dlcLoadKw + d.technical.airLoadKw;
    expect((d.technical.dlcLoadKw / total) * 100).toBeCloseTo(80, 6);
    expect((d.technical.airLoadKw / total) * 100).toBeCloseTo(20, 6);
  });

  it('is on a liquid cooling topology, since 80% of the load is on cold plates', () => {
    // Hybrid qualifies: its liquid path is direct-to-chip and it captures at DLC's rate.
    // What the case must not be is an all-air hall with 80% of its racks on cold plates.
    const t = withDerivedInputs(KUWAIT!.build()).technical;
    expect(liquidPathKey(t.coolingType)).toBe('liquid-dlc');
    expect(captureRateFor(t)).toBeGreaterThan(0);
  });

  /**
   * Kuwait's design day is the reason this is not the same case as the same hall
   * anywhere temperate: free-cooling hours are what turn a design PUE into an
   * energy bill, and at 48°C there are none to speak of.
   */
  it('carries a Gulf design dry-bulb rather than a temperate one', () => {
    expect(withDerivedInputs(KUWAIT!.build()).technical.designDryBulbC).toBeGreaterThanOrEqual(45);
  });

  /**
   * One phase, not the four that `defaultInputs` opens on.
   *
   * Four phases is the shape of the 50 MW case those defaults were written for.
   * At 6.5 MW it means four 1.6 MW phases nine months apart and a final COD
   * over four years after closing, which is not a programme anybody would run
   * for a single hall.
   */
  it('is a single-phase build', () => {
    const d = withDerivedInputs(KUWAIT!.build());
    expect(d.technical.phases).toBe(1);
    expect(d.technical.phaseSpacingMonths).toBe(0);
  });

  /**
   * Not a performance assertion — a guard on the arithmetic. 6.5 MW of IT at a
   * PUE above 1 draws more than 6.5 MW at the meter, and the energy figure has
   * to be in the tens of thousands of MWh a year rather than the hundreds.
   */
  it('draws a facility load consistent with its IT load and PUE', () => {
    const inputs = KUWAIT!.build();
    const r = runModel(inputs);
    expect(r.effectivePue).toBeGreaterThan(1);
    const impliedMwh = 6.5 * r.effectivePue * 8760;
    expect(r.architecture.annualEnergyMwh).toBeGreaterThan(impliedMwh * 0.5);
    expect(r.architecture.annualEnergyMwh).toBeLessThan(impliedMwh * 1.2);
  });
});

/**
 * A case that ships with the model must not open in breach of itself.
 *
 * The Kuwait case did, for the whole of its life: it carried the 65% gearing ceiling
 * as a funded position and reported 0.90x against its own 1.30x covenant, so the
 * first thing a reader saw was a failure they had not caused. Two of the four panel
 * failures on it were that one defect counted twice, and the doc comment defended it
 * as a real result of the 6.5 MW scale. It was not: sized, the case funds at 45.6%
 * and clears at 1.30x, and the genuine finding — that the scale does not create
 * value — is still there, now on its own.
 */
describe('every shipped case is funded at what its cover ratio supports', () => {
  it('clears its own covenant, on every starter case', () => {
    for (const starter of STARTER_CASES) {
      const inputs = starter.build();
      const covenant = inputs.finance.dscrCovenant;
      const cover = runModel(inputs).minDscrStabilised;
      // A case with no covenant, or no debt service to cover, would satisfy the
      // comparison below while proving nothing. Both are ruled out first.
      expect(covenant, `${starter.name} has no covenant`).toBeGreaterThan(0);
      expect(cover, `${starter.name} has no cover`).not.toBeNull();
      expect(cover ?? 0, `${starter.name} at ${inputs.finance.gearingPct}% gearing`).toBeGreaterThanOrEqual(covenant);
    }
  });

  it('is sized below its own gearing covenant rather than parked on it', () => {
    for (const starter of STARTER_CASES) {
      const inputs = starter.build();
      expect(inputs.finance.gearingPct).toBeGreaterThan(0);
      expect(inputs.criteria.maxGearingPct).toBeGreaterThan(0);
      expect(inputs.finance.gearingPct).toBeLessThan(inputs.criteria.maxGearingPct);
    }
  });

  it('reports no covenant breach anywhere on the panel', () => {
    for (const starter of STARTER_CASES) {
      const inputs = starter.build();
      const report = runPanel(inputs, runModel(inputs));
      const fails = report.agents.flatMap((a) => a.findings.filter((f) => f.status === 'fail'));
      // The case is still blocked on its economics, which is correct and is not this
      // test's business. What must be gone is the self-inflicted pair.
      expect(fails.length).toBeGreaterThan(0);
      for (const f of fails) {
        expect(f.label, `${starter.name}: ${f.label} is still failing`).not.toMatch(
          /DSCR above covenant|cushion to the covenant/i,
        );
      }
    }
  });
});
