import { describe, expect, it } from 'vitest';
import { adviseInputs } from '../advice';
import { blankInputs, defaultInputs } from '../defaults';
import { COOLING } from '../reference';
import type { CoolingKey, ModelInputs } from '../types';

const architecture = (cooling: CoolingKey, dlcLoadKw: number, dlcRackKw: number): ModelInputs => {
  const i = blankInputs('dammam');
  i.technical = {
    ...i.technical,
    coolingType: cooling,
    dlcLoadKw,
    dlcRackKw,
    airLoadKw: 1_000,
    airRackKw: 12,
    horizonYears: 20,
    constructionMonths: 24,
    phases: 1,
    pue: 1.3,
    itUtilisationPct: 80,
  };
  return i;
};
const on = (i: ModelInputs, key: string) => adviseInputs(i).find((a) => a.key === key);

describe('advice never recommends a value that breaks the model', () => {
  it('offers no recommendation it cannot justify', () => {
    // A rack density of zero deletes the rack count and the white space with it.
    // Any advice carrying a number has to be usable as typed.
    for (const region of ['dammam', 'dublin', 'singapore'] as const) {
      for (const a of adviseInputs(blankInputs(region))) {
        if (a.recommended !== undefined) expect(a.recommended, `${a.key}`).toBeGreaterThan(0);
      }
    }
  });

  it('blames the topology, not the density, when there is no liquid loop', () => {
    // "Air only" has a ceiling of zero, so testing a density against it used to
    // produce "Use 0" — advice that would have removed the racks entirely.
    const i = architecture('none', 9_000, 230);
    expect(COOLING.none.maxRackDensityKw).toBe(0);
    expect(on(i, 'dlcRackKw')).toBeUndefined();
    const cooling = on(i, 'coolingType');
    expect(cooling?.level).toBe('stop');
    expect(cooling?.recommended).toBeUndefined();
    expect(cooling?.message).toMatch(/no heat to water|liquid technology/i);
  });

  it('says nothing about cooling once a liquid technology is chosen', () => {
    const i = architecture('liquid-dlc', 9_000, 230);
    expect(on(i, 'coolingType')).toBeUndefined();
    expect(on(i, 'dlcRackKw')).toBeUndefined();
  });

  it('still flags a density above a real liquid envelope', () => {
    const i = architecture('liquid-dlc', 9_000, 400);
    const a = on(i, 'dlcRackKw');
    expect(a?.level).toBe('check');
    expect(a?.recommended).toBe(COOLING['liquid-dlc'].maxRackDensityKw);
  });

  it('says nothing about cooling when there is no liquid load to place', () => {
    expect(on(architecture('none', 0, 0), 'coolingType')).toBeUndefined();
  });

  it('raises nothing at all on the reference case', () => {
    expect(adviseInputs(defaultInputs('dammam'))).toHaveLength(0);
  });
});
