import ExcelJS from 'exceljs';
import { beforeAll, describe, expect, it } from 'vitest';
import { runChecks } from '../checks.js';
import { adviseInputs } from '../advice.js';
import { blankInputs, defaultInputs, withDerivedInputs } from '../defaults.js';
import { runModel } from '../model.js';
import { hydrate } from '../../state.js';
import { buildWorkbook, workbookToBuffer } from '../../excel/workbook.js';
import { BOQ_TEMPLATE, DERIVED_LINE_IDS } from '../../boq/taxonomy.js';
import type { ModelInputs } from '../types.js';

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

  /*
   * A stated timeout, because this hook builds whole workbooks.
   *
   * Each `build` runs the engine, writes a nine-sheet workbook through ExcelJS and loads
   * it back. Two of them take about fifteen seconds on an idle machine and longer when
   * the rest of the suite has the cores, so on vitest's default 10s hook timeout this
   * file passed alone and failed in the full run — 14 tests skipped and two suites marked
   * failed, with nothing wrong with the code. A test whose result depends on what else
   * the machine is doing is worse than a slow one.
   */
  beforeAll(async () => {
    unpricedBook = await build(unpriced());
    pricedBook = await build(priced());
  }, 120_000);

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
    expect(summary).toMatch(/unknown, not zero/i);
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

/* =============================================== the cost rates and the contract price */

/**
 * The same sentinel, in the two other places it was doing the same damage.
 *
 * A shell rate of zero meant nobody had entered one, and the funded cost quietly excluded
 * the discipline. A contract price of zero meant nobody had set one, and the revenue read
 * as a hall let for nothing. Both reached the exported workbook as numeric noughts.
 *
 * Two wrinkles the tariff did not have, and both are the interesting part:
 *
 *  - the rates only matter when the rates are the instrument in use, and that is NOT the
 *    same as the chosen basis — a case set to `boq` whose bill is incomplete falls back to
 *    the rates, so they are load-bearing there too;
 *  - the contract price only matters in price mode, because in yield mode it is solved
 *    from the target and the entered field is deliberately ignored.
 */

const noRates = (): ModelInputs => {
  const base = priced();
  return withDerivedInputs({
    ...base,
    cost: {
      ...base.cost,
      shellUsdPerMw: null,
      electricalUsdPerMw: null,
      mechanicalUsdPerMw: null,
      fitOutUsdPerMw: null,
    },
  });
};

const noPrice = (): ModelInputs => {
  const base = priced();
  return withDerivedInputs({
    ...base,
    commercial: { ...base.commercial, pricingMode: 'price', priceUsdPerKwMonth: null },
  });
};

describe('the cost rates', () => {
  it('are each named as unpriced, with the stage and the consequence', () => {
    const lines = runModel(noRates()).unpriced.filter((u) => u.input.startsWith('cost.'));
    expect(lines).toHaveLength(4);
    for (const line of lines) {
      expect(line.stage).toMatch(/cost basis/i);
      expect(line.consequence).toMatch(/contributes nothing/i);
      expect(line.consequence).toMatch(/funded cost/i);
      expect(line.consequence).toMatch(/interest during construction/i);
      expect(line.consequence).toMatch(/gearing/i);
      expect(line.consequence).toMatch(/missing part of itself/i);
      expect(line.consequence).not.toMatch(/\d/);
    }
    // Each discipline named separately, so a reader knows which one to go and price.
    expect(lines.map((l) => l.input).sort()).toEqual([
      'cost.electricalUsdPerMw',
      'cost.fitOutUsdPerMw',
      'cost.mechanicalUsdPerMw',
      'cost.shellUsdPerMw',
    ]);
  });

  it('report only the ones actually absent', () => {
    const base = priced();
    const partial = withDerivedInputs({
      ...base,
      cost: { ...base.cost, mechanicalUsdPerMw: null },
    });
    const lines = runModel(partial).unpriced.filter((u) => u.input.startsWith('cost.'));
    expect(lines.map((l) => l.input)).toEqual(['cost.mechanicalUsdPerMw']);
  });

  it('say nothing on a fully rated case', () => {
    expect(runModel(priced()).unpriced.filter((u) => u.input.startsWith('cost.'))).toEqual([]);
  });

  it('still contribute nothing to the cost, so the totals hold', () => {
    // The deliberate limit, same as the tariff: the capex is lower, not unknown. What is
    // closed is the figure looking measured.
    const full = runModel(priced());
    const stripped = runModel(noRates());
    expect(stripped.capex.total).toBeLessThan(full.capex.total);
    expect(stripped.capex.directTotal).toBe(0);
    // And the identity still holds on the stripped case.
    expect(stripped.capex.total).toBeGreaterThan(0); // land, soft cost and IDC remain
  });

  /*
   * The wrinkle. A case on the BOQ basis whose bill is complete and priced does not need
   * the rates at all, so flagging them would be a false alarm on a perfectly good case.
   */
  /*
   * The exemption, tested against a bill that is genuinely complete.
   *
   * The first version of this put both outcomes behind an `if (costFromBill)` and asserted
   * whichever branch happened to run — which is the vacuous-assertion shape this
   * repository has shipped before. It ran the wrong branch: pricing only the non-derived
   * template lines leaves 38 of 47 priced and `complete` false, because the derived lines
   * have a derived QUANTITY and still need a rate. Every line priced, and the exemption is
   * reachable and actually exercised.
   */
  const completeBill = () => {
    const base = noRates();
    const entries = BOQ_TEMPLATE.map((line) => ({
      id: line.id,
      rate: 1_000,
      manualQuantity: DERIVED_LINE_IDS.has(line.id) ? null : 10,
      quantityOverride: null,
      basis: 'quoted' as const,
      source: 'test fixture',
      pricedOn: '2026-10-01',
      note: '',
    }));
    return withDerivedInputs({
      ...base,
      cost: { ...base.cost, costBasis: 'boq' },
      boq: { entries },
    });
  };

  it('are not reported when a complete priced bill is driving the cost', () => {
    const results = runModel(completeBill());
    // The precondition, asserted rather than assumed — this is the branch that was not
    // being reached.
    expect(results.boq.complete).toBe(true);
    expect(results.capex.costFromBill).toBe(true);
    expect(results.unpriced.filter((u) => u.input.startsWith('cost.'))).toEqual([]);
  });

  it('are reported on a boq case whose bill is not complete, because the cost falls back', () => {
    // The case the chosen basis alone would have stayed silent on, and the reason
    // `unpricedLines` reads the engine's own `costFromBill` rather than `costBasis`.
    const base = noRates();
    const bill = withDerivedInputs({ ...base, cost: { ...base.cost, costBasis: 'boq' }, boq: { entries: [] } });
    const results = runModel(bill);
    expect(results.capex.costFromBill).toBe(false);
    expect(results.unpriced.filter((u) => u.input.startsWith('cost.'))).toHaveLength(4);
  });

  it('tells an absent rate from a stated zero in the advice', () => {
    const absent = adviseInputs(noRates()).find((a) => a.key === 'shellUsdPerMw');
    expect(absent?.level).toBe('stop');
    expect(absent?.message).toMatch(/no rate has been entered/i);

    const base = priced();
    const free = withDerivedInputs({ ...base, cost: { ...base.cost, shellUsdPerMw: 0 } });
    const stated = adviseInputs(free).find((a) => a.key === 'shellUsdPerMw');
    expect(stated?.level).toBe('stop');
    expect(stated?.message).toMatch(/direct cost of zero/i);
    expect(stated?.message).not.toMatch(/no rate has been entered/i);
  });
});

describe('the contract price', () => {
  it('is named as unpriced in price mode', () => {
    const lines = runModel(noPrice()).unpriced.filter((u) => u.input.startsWith('commercial.'));
    expect(lines).toHaveLength(1);
    expect(lines[0].input).toBe('commercial.priceUsdPerKwMonth');
    expect(lines[0].stage).toMatch(/assumptions/i);
    /*
     * Clause by clause, because the sentence is concatenated from parts and checking one
     * phrase lets a mutation delete the rest. Exactly the gap the tariff consequence had.
     */
    expect(lines[0].consequence).toMatch(/no contract rate/i);
    expect(lines[0].consequence).toMatch(/no revenue/i);
    expect(lines[0].consequence).toMatch(/margin/i);
    expect(lines[0].consequence).toMatch(/cover ratios/i);
    expect(lines[0].consequence).toMatch(/sensitivity grid/i);
    expect(lines[0].consequence).toMatch(/earns nothing/i);
    expect(lines[0].consequence).not.toMatch(/\d/);
  });

  it('reports the effective rate as unknown rather than as nought', () => {
    expect(runModel(noPrice()).effectivePriceUsdPerKwMonth).toBeNull();
    expect(runModel(priced()).effectivePriceUsdPerKwMonth).toBeGreaterThan(0);
  });

  /*
   * The second wrinkle, and the one with a false positive already on record.
   *
   * In yield mode the rate is the answer, solved from the target and the funded cost, and
   * the entered field is deliberately ignored. Reporting it as unpriced there would flag a
   * perfectly good case — which `adviseInputs` carries a comment about having done once.
   */
  it('is not reported in yield mode, where the rate is solved rather than entered', () => {
    const base = priced();
    const onYield = withDerivedInputs({
      ...base,
      commercial: {
        ...base.commercial,
        pricingMode: 'yield',
        priceUsdPerKwMonth: null,
        targetYieldOnCostPct: 11,
      },
    });
    const results = runModel(onYield);
    expect(results.unpriced.filter((u) => u.input.startsWith('commercial.'))).toEqual([]);
    // And the solve produced a rate, so the figure is known.
    expect(results.effectivePriceUsdPerKwMonth).toBeGreaterThan(0);
  });

  it('tells an absent rate from a stated zero in the advice', () => {
    const absent = adviseInputs(noPrice()).find((a) => a.key === 'priceUsdPerKwMonth');
    expect(absent?.message).toMatch(/no contract rate has been entered/i);

    const base = priced();
    const free = withDerivedInputs({
      ...base,
      commercial: { ...base.commercial, pricingMode: 'price', priceUsdPerKwMonth: 0 },
    });
    const stated = adviseInputs(free).find((a) => a.key === 'priceUsdPerKwMonth');
    expect(stated?.message).toMatch(/with no contract price/i);
    expect(stated?.message).not.toMatch(/no contract rate has been entered/i);
  });

  it('still earns nothing, so the revenue identity holds', () => {
    const r = runModel(noPrice());
    for (const p of r.periods) expect(p.coloRevenue).toBe(0);
    expect(r.stabilisedRevenue).toBe(0);
  });
});

describe('the migration, for the rates and the price', () => {
  it('reads a legacy zero rate as an absence', () => {
    const base = priced();
    const saved = JSON.parse(
      JSON.stringify({ ...base, cost: { ...base.cost, shellUsdPerMw: 0, fitOutUsdPerMw: 0 } }),
    );
    const reopened = hydrate(saved);
    expect(reopened.cost.shellUsdPerMw).toBeNull();
    expect(reopened.cost.fitOutUsdPerMw).toBeNull();
    // The ones that had a rate keep it.
    expect(reopened.cost.electricalUsdPerMw).toBe(base.cost.electricalUsdPerMw);
  });

  it('reads a legacy zero contract price as an absence', () => {
    const base = priced();
    const saved = JSON.parse(
      JSON.stringify({ ...base, commercial: { ...base.commercial, priceUsdPerKwMonth: 0 } }),
    );
    expect(hydrate(saved).commercial.priceUsdPerKwMonth).toBeNull();
  });

  it('moves no figure on a saved case that has rates and a price', () => {
    // The guarantee for anybody using this at work: not "about the same" — the same.
    const saved = JSON.parse(JSON.stringify(priced()));
    const direct = runModel(priced());
    const reopened = runModel(hydrate(saved));
    expect(reopened.capex.total).toBe(direct.capex.total);
    expect(reopened.capex.directTotal).toBe(direct.capex.directTotal);
    expect(reopened.stabilisedRevenue).toBe(direct.stabilisedRevenue);
    expect(reopened.stabilisedEbitda).toBe(direct.stabilisedEbitda);
    expect(reopened.equityIrrWithTvPct).toBe(direct.equityIrrWithTvPct);
    expect(reopened.minDscr).toBe(direct.minDscr);
    expect(reopened.effectivePriceUsdPerKwMonth).toBe(direct.effectivePriceUsdPerKwMonth);
    expect(reopened.unpriced).toEqual([]);
  });

  it('starts a new case with no rates and no price', () => {
    const blank = blankInputs('dubai');
    expect(blank.cost.shellUsdPerMw).toBeNull();
    expect(blank.cost.electricalUsdPerMw).toBeNull();
    expect(blank.cost.mechanicalUsdPerMw).toBeNull();
    expect(blank.cost.fitOutUsdPerMw).toBeNull();
    expect(blank.commercial.priceUsdPerKwMonth).toBeNull();
  });
});

describe('the workbook, for the rates and the price', () => {
  let noRatesBook: ExcelJS.Workbook;
  let noPriceBook: ExcelJS.Workbook;
  let onYieldBook: ExcelJS.Workbook;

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

  /*
   * A stated timeout, because this hook builds whole workbooks.
   *
   * Each `build` runs the engine, writes a nine-sheet workbook through ExcelJS and loads
   * it back. Two of them take about fifteen seconds on an idle machine and longer when
   * the rest of the suite has the cores, so on vitest's default 10s hook timeout this
   * file passed alone and failed in the full run — 14 tests skipped and two suites marked
   * failed, with nothing wrong with the code. A test whose result depends on what else
   * the machine is doing is worse than a slow one.
   */
  beforeAll(async () => {
    noRatesBook = await build(noRates());
    noPriceBook = await build(noPrice());
    const base = priced();
    onYieldBook = await build(
      withDerivedInputs({
        ...base,
        commercial: {
          ...base.commercial,
          pricingMode: 'yield',
          priceUsdPerKwMonth: null,
          targetYieldOnCostPct: 11,
        },
      }),
    );
  }, 120_000);

  const sheetText = (wb: ExcelJS.Workbook, sheet: string): string => {
    const ws = wb.getWorksheet(sheet);
    if (!ws) return '';
    const parts: string[] = [];
    ws.eachRow((rowObj) => {
      rowObj.eachCell({ includeEmpty: false }, (cell) => {
        if (typeof cell.value === 'string') parts.push(cell.value);
      });
    });
    return parts.join(' | ');
  };

  /*
   * The constraint that shaped the whole change, asserted on all five input cells.
   *
   * These are inputs the workbook multiplies through. Text in any of them makes every
   * dependent formula return #VALUE! and the file stops being a model, which is worse than
   * the defect — linked formulas the recipient can take apart are the reason for exporting
   * one at all. Three mutations survived until this existed.
   */
  it('keeps every absent input cell numeric, so the file still recalculates', () => {
    const inputsSheet = noRatesBook.getWorksheet('Inputs')!;
    for (const row of [19, 20, 21, 22]) {
      const cell = inputsSheet.getCell(`B${row}`);
      expect(typeof cell.value, `row ${row}`).toBe('number');
      expect(cell.value, `row ${row}`).toBe(0);
    }
    const priceCell = noPriceBook.getWorksheet('Inputs')!.getCell('B29');
    expect(typeof priceCell.value).toBe('number');
    expect(priceCell.value).toBe(0);
  });

  it('labels each absent rate as not entered, right beside the zero', () => {
    const ws = noRatesBook.getWorksheet('Inputs')!;
    for (const row of [19, 20, 21, 22]) {
      expect(String(ws.getCell(`A${row}`).value), `row ${row}`).toMatch(/NOT ENTERED/);
      const note = String(ws.getCell(`D${row}`).value ?? '');
      expect(note, `row ${row}`).toMatch(/not a measured figure/i);
      expect(note, `row ${row}`).toMatch(/still recalculates/i);
    }
  });

  it('labels an absent contract price the same way', () => {
    const ws = noPriceBook.getWorksheet('Inputs')!;
    expect(String(ws.getCell('A29').value)).toMatch(/NOT ENTERED/);
    expect(String(ws.getCell('D29').value ?? '')).toMatch(/not a measured figure/i);
  });

  it('leaves the labels alone when the values are there', () => {
    const ws = noPriceBook.getWorksheet('Inputs')!;
    // This case has rates; only its price is missing.
    for (const row of [19, 20, 21, 22]) {
      expect(String(ws.getCell(`A${row}`).value), `row ${row}`).not.toMatch(/NOT ENTERED/);
      expect(ws.getCell(`B${row}`).value, `row ${row}`).toBeGreaterThan(0);
    }
  });

  /*
   * The wrinkle, in the file. In yield mode the contract rate is solved from the target and
   * the entered field is deliberately ignored, so an empty one is correct rather than
   * missing — labelling it NOT ENTERED would send a reader to fill in a field the model
   * does not consult.
   */
  it('does not call the contract price unentered in yield mode', () => {
    const ws = onYieldBook.getWorksheet('Inputs')!;
    expect(String(ws.getCell('A29').value)).not.toMatch(/NOT ENTERED/);
    expect(sheetText(onYieldBook, 'Cover')).not.toMatch(/Contract price/);
  });

  it('lists every absent rate on the Cover banner', () => {
    const cover = sheetText(noRatesBook, 'Cover');
    expect(cover).toMatch(/NOT FULLY PRICED/i);
    for (const label of ['Shell and civil', 'Electrical plant', 'Mechanical plant', 'Fit-out']) {
      expect(cover, label).toContain(label);
    }
    expect(cover).toMatch(/04 Cost basis/);
  });

  it('lists an absent contract price on the Cover banner', () => {
    const cover = sheetText(noPriceBook, 'Cover');
    expect(cover).toMatch(/NOT FULLY PRICED/i);
    expect(cover).toContain('Contract price');
    expect(cover).toMatch(/06 Assumptions/);
  });
});
