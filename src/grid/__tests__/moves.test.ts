import { describe, expect, it } from 'vitest';
import { defaultInputs } from '../../engine/defaults.js';
import { runModel } from '../../engine/model.js';
import { PROBES, differs, measureMoves, nudge, readProbes } from '../moves.js';
import { fieldPaths } from '../model.js';

const inputs = () => defaultInputs('abu-dhabi');

describe('what each input moves, measured', () => {
  it('runs the engine once for the baseline and once per measured field, and no more', () => {
    let runs = 0;
    const counted = (i: Parameters<typeof runModel>[0]) => {
      runs += 1;
      return runModel(i);
    };
    const moves = measureMoves(inputs(), ['finance.gearingPct', 'technical.dlcLoadKw', 'technical.projectName', 'technical.region'], counted);
    const measured = Object.values(moves).filter((m) => m.measured).length;
    expect(measured).toBe(2);
    expect(runs).toBe(1 + measured);
  });

  it('finds that gearing moves the returns and the cover, and that a rack load moves the plant and the capex', () => {
    const moves = measureMoves(inputs(), ['finance.gearingPct', 'technical.dlcLoadKw']);
    const gearing = moves['finance.gearingPct'];
    expect(gearing.measured).toBe(true);
    expect(gearing.moved.map((m) => m.key)).toEqual(expect.arrayContaining(['equityIrr', 'minDscr']));
    expect(gearing.moved.map((m) => m.key)).not.toContain('facilityLoad');
    const load = moves['technical.dlcLoadKw'];
    expect(load.moved.map((m) => m.key)).toEqual(expect.arrayContaining(['capex', 'facilityLoad', 'ebitda']));
    // The nudge is stated, so a reader can repeat it by hand.
    expect(load.step).toEqual({ from: inputs().technical.dlcLoadKw, to: inputs().technical.dlcLoadKw + 1 });
    // And each moved probe carries both readings.
    for (const m of load.moved) expect(m.from).not.toBe(m.to);
  });

  it('finds that the build window moves the capex, now that its nudge survives the rounding on the way in', () => {
    const moves = measureMoves(inputs(), ['technical.constructionMonths', 'technical.electricalRedundancy']);
    expect(moves['technical.constructionMonths'].moved.map((m) => m.key)).toContain('capex');
    // Redundancy moves the installed plant; on seeded rates it does not move the capex.
    expect(moves['technical.electricalRedundancy'].moved.map((m) => m.key)).toContain('ups');
    // A rack power moves the rack count even where the load, and so the capex, is fixed.
    expect(measureMoves(inputs(), ['technical.airRackKw'])['technical.airRackKw'].moved.map((m) => m.key)).toContain('racks');
  });

  it('reports a criterion as moving nothing, which is what a threshold is', () => {
    const moves = measureMoves(inputs(), ['criteria.minEquityIrrPct', 'criteria.maxGearingPct']);
    for (const m of Object.values(moves)) {
      expect(m.measured, m.path).toBe(true);
      expect(m.moved, m.path).toEqual([]);
    }
  });

  it('says what it could not measure, and why, rather than reporting it as moving nothing', () => {
    const moves = measureMoves(inputs(), ['technical.projectName', 'technical.region', 'technical.platformId', 'technical.itLoadMw', 'documents.provided']);
    for (const m of Object.values(moves)) {
      expect(m.measured, m.path).toBe(false);
      expect(m.why, m.path).toBeTruthy();
    }
    expect(moves['technical.itLoadMw'].why).toMatch(/Derived/);
    expect(moves['technical.region'].why).toMatch(/climate/);
  });

  it('nudges a choice to the next choice, a flag to its opposite, and a zero to one', () => {
    expect(nudge('technical.electricalRedundancy', 'N+1').to).not.toBe('N+1');
    expect(nudge('technical.electricalRoomsOnCentralPlant', true).to).toBe(false);
    expect(nudge('finance.terminalValueUsd', 0).to).toBe(1);
    // A whole number moves by one, so a field the engine rounds cannot round the nudge away.
    expect(nudge('finance.gearingPct', 60).to).toBe(61);
    expect(nudge('technical.constructionMonths', 18).to).toBe(19);
    expect(nudge('energy.tariffUsdPerKwh', 0.09).to).toBeCloseTo(0.0909, 9);
    expect(nudge('technical.projectName', 'x').why).toMatch(/Text/);
  });

  it('treats an unknown becoming a number as a move, and floating noise as none', () => {
    expect(differs(null, 1)).toBe(true);
    expect(differs(null, null)).toBe(false);
    expect(differs(1, 1 + 1e-12)).toBe(false);
    expect(differs(1, 1.001)).toBe(true);
    // The tolerance is relative: one part in a billion of a billion is one.
    expect(differs(1e9, 1e9 + 1)).toBe(false);
    expect(differs(1e9, 1e9 + 10)).toBe(true);
  });

  it('reads every probe off a run without arithmetic, as a number or null', () => {
    const probes = readProbes(runModel(inputs()));
    expect(Object.keys(probes)).toEqual(PROBES.map((p) => p.key));
    for (const [k, v] of Object.entries(probes)) expect(v === null || Number.isFinite(v), k).toBe(true);
    expect(probes.capex).toBeGreaterThan(0);
  });

  it('measures the whole case in a bounded number of runs', () => {
    let runs = 0;
    const counted = (i: Parameters<typeof runModel>[0]) => {
      runs += 1;
      return runModel(i);
    };
    const paths = fieldPaths(inputs());
    const moves = measureMoves(inputs(), paths, counted);
    const measured = Object.values(moves).filter((m) => m.measured);
    const unmeasured = Object.values(moves).filter((m) => !m.measured);
    // The denominator, printed: every field is either measured or says why not.
    expect(measured.length + unmeasured.length).toBe(paths.length);
    expect(runs).toBe(1 + measured.length);
    expect(unmeasured.map((m) => m.path).sort()).toEqual(['technical.itLoadMw', 'technical.platformId', 'technical.projectName', 'technical.region', 'technical.startDate']);
    // Nothing the engine refused.
    expect(measured.every((m) => m.step !== undefined)).toBe(true);
    // Most of the case moves something; a grid where nothing moved would be an engine that ignores its inputs.
    expect(measured.filter((m) => m.moved.length > 0).length).toBeGreaterThan(measured.length / 2);
  });
});
