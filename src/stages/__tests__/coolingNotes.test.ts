import { describe, expect, it } from 'vitest';
import type { DeploymentResult } from '../../engine/deployment.js';
import { resolveDeployment } from '../../engine/deployment.js';
import { defaultInputs } from '../../engine/defaults.js';
import { COOLING, COOLING_FIELD_LABEL } from '../../engine/reference.js';
import { coolingTechnologyNote } from '../coolingNotes.js';
import { coolingProfileFor } from '../../engine/coolingProfile.js';

// Built through resolveDeployment rather than as a literal, so a field added to
// DeploymentResult cannot be silently absent here. A fixture whose field is undefined
// cannot detect that field leaking: JSON.stringify drops undefined keys, and that mistake
// has shipped in this repository twice.
function deployment(dlcKw: number, airKw: number): DeploymentResult {
  const t = defaultInputs().technical;
  return resolveDeployment({ ...t, dlcLoadKw: dlcKw, airLoadKw: airKw, dlcRackKw: 120, airRackKw: 15 });
}

describe('the cooling technology note', () => {
  it('names where the split is set, on every liquid technology', () => {
    for (const cooling of Object.values(COOLING)) {
      if (cooling.defaultHeatToLiquidPct <= 0) continue;
      const note = coolingTechnologyNote(cooling, deployment(6000, 4000));
      expect(note, cooling.key).toContain('DLC and air load totals above');
      expect(note, cooling.key).toContain('not by this field');
    }
  });

  it('reports the heat split that the loads and the capture rate imply', () => {
    // 6,000 kW of liquid racks and 4,000 of air racks is a 60/40 LOAD split, and the note
    // reports HEAT: at this topology's 80% capture the loop takes 4,800 kW, which is 48%
    // of the 10,000 drawn, and the remaining 5,200 — the air racks plus the liquid racks'
    // residual — goes to air. The note said 60/40 while the two differed by that residual.
    const note = coolingTechnologyNote(COOLING['liquid-dlc'], deployment(6000, 4000));
    expect(note).toContain('48% of heat on liquid');
    expect(note).toContain('52% on air');
  });

  // The two halves are rounded as a pair. Rounded independently, a true 62.5% split
  // prints "63% liquid, 38% air", which sums to 101 and is the kind of arithmetic a
  // reviewer notices immediately.
  it('prints two shares that sum to 100', () => {
    for (const [dlc, air] of [
      [625, 375],
      [1, 2],
      [2, 1],
      [1000, 3],
      [3, 1000],
      [7, 9],
    ]) {
      const note = coolingTechnologyNote(COOLING['liquid-dlc'], deployment(dlc, air));
      const shares = [...note.matchAll(/(\d+)% (?:of heat on liquid|on air)/g)].map((m) => Number(m[1]));
      expect(shares, `${dlc}/${air}`).toHaveLength(2);
      expect(shares[0] + shares[1], `${dlc}/${air} -> ${note}`).toBe(100);
    }
  });

  // A hall with nothing in it is not a 0%-liquid hall. Printing "0% of heat on liquid"
  // would report an absent measurement as a measurement.
  it('does not call an empty hall a zero-liquid hall', () => {
    const note = coolingTechnologyNote(COOLING['liquid-dlc'], deployment(0, 0));
    expect(note).not.toMatch(/0% of heat on liquid/);
    expect(note).toContain('Enter them to see it');
  });

  it('says how to get a hybrid when no liquid loop is selected', () => {
    const note = coolingTechnologyNote(COOLING.none, deployment(0, 10000));
    expect(note).toContain('No liquid loop');
    expect(note).toContain('all heat to air');
    expect(note).toMatch(/hybrid/i);
    // No liquid ceiling to quote, so it must not quote one. "Max 0 kW/rack" is what the
    // field used to print here, which reads as a hall that can carry no racks at all.
    expect(note).not.toContain('kW/rack');
  });

  it('quotes the envelope figures from the profile, not from memory', () => {
    const c = COOLING.immersion;
    const note = coolingTechnologyNote(c, deployment(9500, 500));
    expect(note).toContain(`Max ${c.maxRackDensityKw} kW/rack`);
    expect(note).toContain(`PUE floor ${c.pueFloor.toFixed(2)}`);
    expect(note).toContain(`WUE ${c.wueLitresPerKwh.toFixed(2)} L/kWh`);
  });

  // The whole point of the change: the field must not read as the air-versus-liquid
  // choice, because it is not.
  it('is named for the technology, not for the air/liquid choice', () => {
    expect(COOLING_FIELD_LABEL).toBe('Cooling technology');
    expect(COOLING_FIELD_LABEL).not.toMatch(/\btype\b/i);
    expect(COOLING.none.label).not.toMatch(/^Air only/);
  });

  /*
   * The hybrid branch: the figures in the head are the weighted ones, the cost factor is
   * named because it is the first question a reviewer asks, and the sentence says the
   * three move with the split. A fixed liquid technology with air racks says where its
   * figures come from and how to weight them; without air racks it says nothing extra.
   */
  it('names the weighted cost factor on a hybrid and says the figures move with the split', () => {
    const d = deployment(7000, 3000);
    const t = { ...defaultInputs('abu-dhabi').technical, coolingType: 'hybrid' as const, dlcLoadKw: 7000, airLoadKw: 3000 };
    const note = coolingTechnologyNote(coolingProfileFor(t, d), d);
    expect(note).toContain('mechanical cost factor 1.230');
    expect(note).toContain('PUE floor 1.15');
    expect(note).toContain('56% of heat on liquid');
    expect(note).toMatch(/weighted by that split/);
  });

  it('tells a fixed liquid technology with air racks how to weight its figures', () => {
    const note = coolingTechnologyNote(COOLING['liquid-dlc'], deployment(6000, 4000));
    expect(note).toMatch(/priced at .* for the whole hall/);
    expect(note).toMatch(/Choose Hybrid/);
  });

  it('adds no hybrid hint when there are no air racks to misprice', () => {
    const note = coolingTechnologyNote(COOLING['liquid-dlc'], deployment(6000, 0));
    expect(note).not.toMatch(/Choose Hybrid|whole hall/);
    expect(note).toContain('80% of heat on liquid');
  });

  // Every option leaves a real air load behind, so none of them may claim otherwise.
  it('never offers a topology that captures all heat to water', () => {
    for (const c of Object.values(COOLING)) {
      expect(c.defaultHeatToLiquidPct, c.key).toBeLessThan(100);
    }
  });
});
