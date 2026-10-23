import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { runContests } from '../../agents/contest.js';
import { resolveIssue } from '../../help/resolutions.js';
import { loopsNotEnteredFor, unenteredLoops, unenteredLoopsPhrase } from '../architecture.js';
import { runChecks } from '../checks.js';
import { coolingProfileFor } from '../coolingProfile.js';
import { blankInputs, defaultInputs, withDerivedInputs } from '../defaults.js';
import { runModel } from '../model.js';
import { pueBandFor, REGIONS } from '../reference.js';
import type { ModelInputs } from '../types.js';

/**
 * The findings of the code review of 2026-10-21, pinned.
 *
 * Every one of these was a statement the app made that was not true of the case in front
 * of it — a band that disagreed with the check beside it, a verdict on an empty case, a
 * margin printed as 0% because there was no margin to measure, a contest saying two figures
 * agreed while the engine failed the case on their disagreement. None of them was a wrong
 * number; all of them were a sentence a reviewer would have read and believed.
 */

const run = (i: ModelInputs) => runModel(i);
const checks = (i: ModelInputs) => runChecks(i, run(i));
const ids = (i: ModelInputs) => checks(i).map((c) => c.id);
const check = (i: ModelInputs, id: string) => checks(i).find((c) => c.id === id);

const cased = (region: Parameters<typeof defaultInputs>[0], mut: (i: ModelInputs) => ModelInputs) =>
  withDerivedInputs(mut(defaultInputs(region)));

describe('a case where nothing has been entered gets no verdict', () => {
  const empty = blankInputs('dublin');

  /*
   * A blank Dublin project warned "1.36 vs 1.14–1.30 / Site design dry-bulb 0°C" — a
   * modelling-fault verdict on a PUE derived from 0°C water and a 0°C design day, beside an
   * Architecture panel that said "Nothing to review yet" on the same inputs. One of the two
   * was wrong and it was not the panel.
   */
  it('does not judge a PUE derived from loops nobody entered', () => {
    expect(ids(empty)).not.toContain('pue-vs-climate');
  });

  /*
   * This one passed, which is worse than warning: it said "the redundancy margin absorbs it
   * with 0% to spare" on a case with no plant and no load. Nought was a fallback for a
   * margin that does not exist, and it reads as a measured hair's breadth.
   */
  it('does not report a design-day margin it has not got', () => {
    expect(ids(empty)).not.toContain('plant-carries-design-day');
    expect(JSON.stringify(checks(empty))).not.toMatch(/0% to spare/);
  });

  it('fails nothing at all, which is the truthful reading', () => {
    expect(checks(empty).filter((c) => c.status === 'fail')).toEqual([]);
  });

  /*
   * The control, and the half that matters: the gate is on the case being empty, not on the
   * check being awkward. A real case gets both verdicts, or the two tests above are passing
   * because the checks have been deleted.
   */
  it('still judges both on a case that has been entered', () => {
    const real = defaultInputs('dublin');
    expect(ids(real)).toContain('pue-vs-climate');
    expect(ids(real)).toContain('plant-carries-design-day');
  });

  /*
   * And the other edge: load entered, loops not. The climate check is still absent, because
   * the PUE is still derived from 0°C water — but the plant check is not, because a load
   * with no loops still has plant to size.
   */
  it('withholds the climate verdict on a case with load but no loop design', () => {
    const loaded = cased('dublin', (i) => ({
      ...i,
      technical: { ...i.technical, dlcLoadKw: 0, airLoadKw: 9_000, airRackKw: 12, fwsAirSupplyTempC: 0, fwsAirReturnTempC: 0 },
    }));
    expect(loopsNotEnteredFor(loaded.technical, run(loaded).architecture, coolingProfileFor(loaded.technical, run(loaded).architecture.deployment).maxRackDensityKw)).toBe(true);
    expect(ids(loaded)).not.toContain('pue-vs-climate');
    expect(ids(loaded)).toContain('plant-carries-design-day');
  });
});

describe('the PUE band on screen is the band the check judges against', () => {
  /*
   * `region.puePlausible` is the air-cooled anchor; `pueBandFor` narrows it for how much
   * heat the configuration takes to liquid. The Architecture panel showed the raw one while
   * `pue-vs-climate` tested the narrowed one, so on the shipped Dubai default the panel read
   * "Dubai band 1.28–1.55" and the check passed at "1.26 vs 1.15–1.30". Two bands for one
   * quantity, disagreeing — and the one on screen was the one nothing used.
   */
  it('is one band, not two, on the shipped default', () => {
    const i = defaultInputs('dubai');
    const results = run(i);
    const [lo, hi] = pueBandFor(REGIONS[i.technical.region], results.architecture.deployment.liquidHeatSharePct);
    const shown = check(i, 'pue-vs-climate')?.value ?? '';
    expect(shown).toContain(`${lo.toFixed(2)}–${hi.toFixed(2)}`);
    // The raw band is genuinely different here, so the test above is not comparing a
    // quantity with itself.
    const raw = REGIONS[i.technical.region].puePlausible;
    expect([raw[0].toFixed(2), raw[1].toFixed(2)]).not.toEqual([lo.toFixed(2), hi.toFixed(2)]);
  });

  /*
   * Asserted against the source because the panel's band is a string in a note, and the
   * defect was precisely that the note reached for a different function from the check.
   */
  it('is read from pueBandFor in the panel, not from the raw climate band', () => {
    const src = readFileSync(new URL('../../stages/ArchitectureStage.tsx', import.meta.url), 'utf8');
    expect(src).toMatch(/pueBandFor\(region, architecture\.deployment\.liquidHeatSharePct\)/);
    expect(src).not.toMatch(/region\.puePlausible\[/);
  });
});

describe('the contest never says two figures agree while the engine fails the case on them', () => {
  /*
   * On `N` the installed capacity IS the annual facility load, so any positive design-day
   * gap leaves the plant short — including a gap small enough to score 'aligned' on its own
   * size. Muscat, air-only, FWS air 48/56°C reached exactly that: the check said "the
   * standby plant cannot carry the hour it exists for" while the contest beside it said the
   * annual figure and the peak agreed.
   */
  const muscat = cased('muscat', (i) => ({
    ...i,
    technical: { ...i.technical, coolingType: 'none', fwsAirSupplyTempC: 48, fwsAirReturnTempC: 56, electricalRedundancy: 'N' },
  }));

  it('reproduces the case that contradicted itself', () => {
    // Non-vacuous: the check really does fail here, or there is nothing to contradict.
    expect(check(muscat, 'plant-carries-design-day')?.status).toBe('fail');
  });

  it('does not call it aligned, and does not say the figures agree', () => {
    const pue = runContests(muscat, run(muscat)).find((c) => c.id === 'contest-pue');
    expect(pue).toBeDefined();
    expect(pue!.severity).not.toBe('aligned');
    expect(pue!.soWhat).not.toMatch(/agree/);
    expect(pue!.soWhat).toMatch(/short of the design day/);
  });

  /*
   * The control, and what makes the rule above safe to state absolutely: this contest is
   * emitted only where the plant is short, so there is no case in which it should report
   * agreement. A case whose plant carries the design day raises no contest at all, which is
   * how "no disagreement" is expressed.
   */
  it('raises no PUE contest at all where the plant carries the design day', () => {
    const roomy = cased('dubai', (i) => ({ ...i, technical: { ...i.technical, electricalRedundancy: '2N' } }));
    expect(check(roomy, 'plant-carries-design-day')?.status).toBe('pass');
    expect(runContests(roomy, run(roomy)).find((c) => c.id === 'contest-pue')).toBeUndefined();
  });
});

describe('what is missing is named, not guessed at', () => {
  const base = defaultInputs('dubai');
  const halfEntered = cased('dubai', (i) => ({
    ...i,
    technical: { ...i.technical, fwsLiquidSupplyTempC: 0, fwsLiquidReturnTempC: 0 },
  }));

  /*
   * "Supply and return are both 0°C" was said whenever either loop was unentered, which is
   * false on a case with its air temperatures typed and its liquid ones not — and that case
   * is the common one, because the two are entered in different panels.
   */
  it('names the liquid loop when only the liquid loop is blank', () => {
    const a = run(halfEntered).architecture;
    const u = unenteredLoops(halfEntered.technical, a, coolingProfileFor(halfEntered.technical, a.deployment).maxRackDensityKw);
    expect(u).toEqual({ liquid: true, air: false });
    expect(unenteredLoopsPhrase(u)).toMatch(/liquid-cooled racks/);
    expect(unenteredLoopsPhrase(u)).not.toMatch(/Both/);
  });

  it('names the air loop when only the air loop is blank', () => {
    const airBlank = cased('dubai', (i) => ({ ...i, technical: { ...i.technical, fwsAirSupplyTempC: 0, fwsAirReturnTempC: 0 } }));
    const a = run(airBlank).architecture;
    const u = unenteredLoops(airBlank.technical, a, coolingProfileFor(airBlank.technical, a.deployment).maxRackDensityKw);
    expect(u).toEqual({ liquid: false, air: true });
    expect(unenteredLoopsPhrase(u)).toMatch(/air handlers/);
  });

  it('says both only when both are', () => {
    const bothBlank = cased('dubai', (i) => ({
      ...i,
      technical: { ...i.technical, fwsLiquidSupplyTempC: 0, fwsLiquidReturnTempC: 0, fwsAirSupplyTempC: 0, fwsAirReturnTempC: 0 },
    }));
    const a = run(bothBlank).architecture;
    const u = unenteredLoops(bothBlank.technical, a, coolingProfileFor(bothBlank.technical, a.deployment).maxRackDensityKw);
    expect(u).toEqual({ liquid: true, air: true });
    expect(unenteredLoopsPhrase(u)).toMatch(/^Both facility water loops/);
  });

  it('is silent on a case whose loops are entered', () => {
    const a = run(base).architecture;
    expect(unenteredLoops(base.technical, a, coolingProfileFor(base.technical, a.deployment).maxRackDensityKw)).toEqual({
      liquid: false,
      air: false,
    });
  });
});

describe('the resolution describes the redundancy the case is actually on', () => {
  /*
   * The step interpolated the case's own topology and then asserted N's defining property
   * of it — "where the installed capacity is the annual load" — which is false for every
   * topology above N, and contradicted the sentence before it in the same step.
   */
  const stepsFor = (i: ModelInputs) =>
    resolveIssue(
      { id: 'plant-carries-design-day', label: 'Installed plant carries the design-day load' },
      i,
      run(i),
    )
      .steps.map((s) => s.why)
      .join(' ');

  it('says the installed capacity is the annual load only on N', () => {
    const onN = cased('muscat', (i) => ({
      ...i,
      technical: { ...i.technical, coolingType: 'none', fwsAirSupplyTempC: 48, fwsAirReturnTempC: 56, electricalRedundancy: 'N' },
    }));
    expect(stepsFor(onN)).toMatch(/installed capacity is the annual load/);
  });

  it('states the margin instead on a topology above N', () => {
    const onNPlus1 = cased('muscat', (i) => ({
      ...i,
      technical: { ...i.technical, coolingType: 'none', fwsAirSupplyTempC: 48, fwsAirReturnTempC: 56, electricalRedundancy: 'N+1' },
    }));
    const text = stepsFor(onNPlus1);
    expect(text).not.toMatch(/installed capacity is the annual load/);
    expect(text).toMatch(/margin is not enough for this design day/);
  });
});
