import ExcelJS from 'exceljs';
import { beforeAll, describe, expect, it } from 'vitest';
import { runChecks } from '../checks';
import { adviseInputs } from '../advice';
import { blankInputs, defaultInputs, withDerivedInputs } from '../defaults';
import { runModel } from '../model';
import { hydrate } from '../../state';
import { buildWorkbook, workbookToBuffer } from '../../excel/workbook';
import type { ModelInputs } from '../types';

/**
 * The sentinel fix: a tariff nobody entered is an absence, not free power.
 *
 * `energy.tariffUsdPerKwh` was a plain `number`, so zero did double duty as the value and
 * as the marker for "unset". The consequence was not cosmetic: an unpriced case reported
 * an energy cost of $0 — the largest operating line in the model — on screen, to the
 * agent, out loud through the voice console, and worst of all as a numeric `0.000` in the
 * tariff cell of an exported workbook, where it is indistinguishable from a measured zero
 * the moment the file is forwarded.
 *
 * Three things are tested here, in descending order of how much they matter:
 *
 *  1. The workbook. It is the artifact that leaves the building and the only one whose
 *     reader has no advice panel to consult.
 *  2. The migration. People are using this at work, so a saved case must not have its
 *     numbers moved — only its claims corrected.
 *  3. That `null` and `0` are now different claims, because a captive generation case
 *     stating that power is free is a position, not a gap.
 */

const priced = (): ModelInputs => defaultInputs('dubai');
const unpriced = (): ModelInputs =>
  withDerivedInputs({ ...priced(), energy: { ...priced().energy, tariffUsdPerKwh: null } });
/** Somebody stating that power costs nothing, which is a claim rather than an absence. */
const free = (): ModelInputs =>
  withDerivedInputs({ ...priced(), energy: { ...priced().energy, tariffUsdPerKwh: 0 } });

describe('what the engine says about an unpriced case', () => {
  it('names the tariff as unpriced, with the stage and the consequence', () => {
    const results = runModel(unpriced());
    expect(results.unpriced).toHaveLength(1);
    const [line] = results.unpriced;
    expect(line.input).toBe('energy.tariffUsdPerKwh');
    expect(line.label).toMatch(/tariff/i);
    // Where to go and fix it, which is the difference between a warning and an instruction.
    expect(line.stage).toMatch(/assumptions/i);
    /*
     * The consequence has to name the cause and every figure it touches.
     *
     * Checking for "overstated" alone was not enough: the sentence is built from four
     * concatenated parts and a mutation deleting the first one — the part that says energy
     * is the largest operating cost and is priced at nothing — left "overstated" in the
     * second and passed. A reader of a forwarded workbook has nothing but this sentence,
     * so it is asserted clause by clause.
     */
    expect(line.consequence).toMatch(/energy/i);
    expect(line.consequence).toMatch(/largest operating cost/i);
    expect(line.consequence).toMatch(/priced at nothing/i);
    expect(line.consequence).toMatch(/overstated/i);
    expect(line.consequence).toMatch(/EBITDA/);
    expect(line.consequence).toMatch(/cover ratio/i);
    // And no digits: it is prose, and every quantity in this model belongs to the engine.
    expect(line.consequence).not.toMatch(/\d/);
  });

  it('says nothing is unpriced on a case with a tariff', () => {
    expect(runModel(priced()).unpriced).toEqual([]);
  });

  /*
   * The distinction the type change buys.
   *
   * Null is "nobody entered one". Zero is "power is free", which a captive generation
   * case could genuinely be. Collapsing them was the defect; treating a stated zero as a
   * gap would be the same defect pointing the other way.
   */
  it('treats a stated zero as a position, not a gap', () => {
    expect(runModel(free()).unpriced).toEqual([]);
    expect(runModel(free()).blendedEnergyCostUsdPerKwh).toBe(0);
    // And it is still stopped on, because it overstates EBITDA either way.
    const stop = adviseInputs(free()).find((a) => a.key === 'tariffUsdPerKwh');
    expect(stop?.level).toBe('stop');
    expect(stop?.message).toMatch(/free power/i);
  });

  it('stops on an absent tariff too, but says a different thing about it', () => {
    const stop = adviseInputs(unpriced()).find((a) => a.key === 'tariffUsdPerKwh');
    expect(stop?.level).toBe('stop');
    expect(stop?.message).toMatch(/no tariff has been entered/i);
    // Not the free-power wording: telling somebody they claimed free power when they
    // simply have not filled the field in sends them looking for a decision they never made.
    expect(stop?.message).not.toMatch(/free power/i);
  });

  it('reports the blended cost as unknown rather than as nought', () => {
    expect(runModel(unpriced()).blendedEnergyCostUsdPerKwh).toBeNull();
    expect(runModel(priced()).blendedEnergyCostUsdPerKwh).toBeGreaterThan(0);
  });

  /*
   * The accounting identities still hold, and this is the deliberate limit of the change.
   *
   * Energy is priced at nothing when the tariff is absent, so EBITDA on an unpriced case
   * is overstated by the whole energy line. Threading `null` through `energyCost` would
   * take `opexTotal`, `ebitda`, CFADS, the cover ratios, the tax computation and every
   * return with it — fifty-one consumers and thirty-nine fuzz invariants, one of them this
   * identity. That is a larger change than this one and it is not hidden: every surface
   * now says the case is unpriced, and the figure is still the figure.
   */
  it('keeps the EBITDA identity intact on an unpriced case', () => {
    const results = runModel(unpriced());
    for (const p of results.periods) {
      expect(p.ebitda, `year ${p.year}`).toBeCloseTo(p.revenue - p.opexTotal, 6);
    }
    // And the energy line really is nought, which is what makes the warning necessary.
    expect(results.periods.some((p) => p.energyMwh > 0)).toBe(true);
    for (const p of results.periods) expect(p.energyCostGross).toBe(0);
  });

  it('leaves a priced case completely unchanged', () => {
    // The regression that would matter most to somebody using this at work: the change
    // must be invisible on every case that has a tariff, which is all the real ones.
    const before = runModel(priced());
    expect(before.unpriced).toEqual([]);
    expect(before.stabilisedEbitda).toBeGreaterThan(0);
    expect(before.minDscr).not.toBeNull();
  });
});

describe('the migration, for cases people have already saved', () => {
  /*
   * This is the one branch in `hydrate` that deliberately changes what a saved model
   * shows, and it is worth being explicit about why.
   *
   * Every other branch there keeps a saved case behaving exactly as it did, because
   * silently moving somebody's numbers on open is unacceptable. A legacy zero tariff is
   * different: it was never a measurement, and the model was reporting free power on the
   * strength of it. Keeping that would be keeping a defect rather than keeping a
   * behaviour.
   */
  it('reads a legacy zero tariff as an absence', () => {
    const saved = { ...priced(), energy: { ...priced().energy, tariffUsdPerKwh: 0 } };
    // Through JSON, because that is how a saved model actually arrives.
    const reopened = hydrate(JSON.parse(JSON.stringify(saved)));
    expect(reopened.energy.tariffUsdPerKwh).toBeNull();
    expect(runModel(reopened).unpriced).toHaveLength(1);
  });

  it('reads a payload with no tariff at all as an absence', () => {
    const reopened = hydrate({ technical: priced().technical } as Partial<ModelInputs>);
    expect(reopened.energy.tariffUsdPerKwh).toBeNull();
  });

  it('leaves a saved tariff exactly as it was', () => {
    const saved = JSON.parse(JSON.stringify(priced()));
    const reopened = hydrate(saved);
    expect(reopened.energy.tariffUsdPerKwh).toBe(priced().energy.tariffUsdPerKwh);
    expect(reopened.energy.tariffUsdPerKwh).not.toBeNull();
  });

  it('moves no figure on a saved case that has a tariff', () => {
    // The guarantee somebody relying on this at work actually needs. Not "approximately
    // the same" — the same.
    const saved = JSON.parse(JSON.stringify(priced()));
    const direct = runModel(priced());
    const reopened = runModel(hydrate(saved));
    expect(reopened.capex.total).toBe(direct.capex.total);
    expect(reopened.stabilisedEbitda).toBe(direct.stabilisedEbitda);
    expect(reopened.equityIrrWithTvPct).toBe(direct.equityIrrWithTvPct);
    expect(reopened.minDscr).toBe(direct.minDscr);
    expect(reopened.blendedEnergyCostUsdPerKwh).toBe(direct.blendedEnergyCostUsdPerKwh);
  });

  it('starts a new case with no tariff rather than with free power', () => {
    expect(blankInputs('dubai').energy.tariffUsdPerKwh).toBeNull();
  });
});

/* ------------------------------------------------------------------- the workbook */

describe('the workbook, which is the copy that leaves the building', () => {
  /*
   * The sheets are 'Cover' and 'Inputs', not 'Summary' and 'Assumptions'.
   *
   * Learned by building a workbook and reading it rather than by guessing at the names,
   * which is the only way to be sure a cell assertion is pointing at the cell it claims.
   */
  let unpricedBook: ExcelJS.Workbook;
  let pricedBook: ExcelJS.Workbook;

  const build = async (inputs: ModelInputs) => {
    const results = runModel(inputs);
    const wb = buildWorkbook(inputs, results, runChecks(inputs, results), {
      generatedAt: new Date('2026-10-12T00:00:00.000Z'),
      appVersion: '1.0.0',
    });
    const reloaded = new ExcelJS.Workbook();
    await reloaded.xlsx.load(await workbookToBuffer(wb));
    return reloaded;
  };

  beforeAll(async () => {
    unpricedBook = await build(unpriced());
    pricedBook = await build(priced());
  });

  const textOf = (wb: ExcelJS.Workbook, sheet: string): string => {
    const ws = wb.getWorksheet(sheet);
    if (!ws) return '';
    const parts: string[] = [];
    ws.eachRow((rowObj) => {
      rowObj.eachCell({ includeEmpty: false }, (cell) => {
        const v = cell.value;
        if (typeof v === 'string') parts.push(v);
        else if (v && typeof v === 'object' && 'richText' in v) {
          parts.push((v.richText as Array<{ text: string }>).map((r) => r.text).join(''));
        }
      });
    });
    return parts.join(' | ');
  };

  it('says on its face that the case is not fully priced', () => {
    const summary = textOf(unpricedBook, 'Cover');
    expect(summary).toMatch(/NOT FULLY PRICED/i);
    expect(summary).toMatch(/overstated/i);
    // And where to fix it, because the reader of a forwarded file has nothing else.
    expect(summary).toMatch(/Assumptions/);
  });

  it('says nothing of the kind on a priced case', () => {
    expect(textOf(pricedBook, 'Cover')).not.toMatch(/NOT FULLY PRICED/i);
  });

  /*
   * The constraint that shaped this whole change.
   *
   * The tariff is an input the workbook multiplies through, so text in that cell makes
   * every dependent formula return #VALUE! and the file stops being a model — which is
   * worse than the defect, because linked formulas the recipient can take apart are the
   * entire reason for exporting one. So the cell stays numeric and the absence is carried
   * by the label, the note and the banner.
   */
  it('keeps the tariff cell numeric, so the file still recalculates', () => {
    const ws = unpricedBook.getWorksheet('Inputs');
    expect(ws).toBeDefined();
    const cell = ws!.getCell('B38');
    expect(typeof cell.value).toBe('number');
    expect(cell.value).toBe(0);
  });

  it('but labels that zero as not entered, right next to it', () => {
    const ws = unpricedBook.getWorksheet('Inputs')!;
    expect(String(ws.getCell('A38').value)).toMatch(/NOT ENTERED/);
    const note = String(ws.getCell('D38').value ?? '');
    expect(note).toMatch(/NOT ENTERED/);
    // The sentence that stops a reader treating the nought as a tariff.
    expect(note).toMatch(/not a measured tariff/i);
    expect(note).toMatch(/still recalculates/i);
  });

  it('leaves the label and the note alone on a priced case', () => {
    const ws = pricedBook.getWorksheet('Inputs')!;
    expect(String(ws.getCell('A38').value)).not.toMatch(/NOT ENTERED/);
    expect(typeof ws.getCell('B38').value).toBe('number');
    expect(ws.getCell('B38').value).toBeGreaterThan(0);
  });

  /*
   * The derived cell says the words, because nothing reads it.
   *
   * This is where text is safe and a zero is not: a "blended energy cost" of 0.000 in a
   * forwarded spreadsheet is indistinguishable from a measured zero, and no formula
   * depends on the cell.
   */
  it('writes the words for the blended energy cost, not a nought', () => {
    const summary = textOf(unpricedBook, 'Cover');
    expect(summary).toMatch(/no tariff entered/i);
    expect(summary).toMatch(/unknown, not nought/i);
  });

  it('writes the figure for it on a priced case', () => {
    const ws = pricedBook.getWorksheet('Cover')!;
    let found: unknown = null;
    ws.eachRow((rowObj) => {
      if (String(rowObj.getCell(1).value ?? '') === 'Blended energy cost') {
        found = rowObj.getCell(2).value;
      }
    });
    expect(found).not.toBeNull();
    // A formula with a cached numeric result, which is what every other figure here is.
    expect(typeof found === 'object' && found !== null && 'formula' in (found as object)).toBe(true);
  });
});
