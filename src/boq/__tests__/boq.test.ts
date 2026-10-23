import { describe, expect, it } from 'vitest';
import { present } from '../../engine/__tests__/present.js';
import { defaultInputs } from '../../engine/defaults.js';
import { buildCapex, runModel } from '../../engine/model.js';
import { runChecks } from '../../engine/checks.js';
import { deriveArchitecture } from '../../engine/architecture.js';
import { BOQ_TEMPLATE, type BoqDiscipline } from '../taxonomy.js';
import { solveBoq, type BoqInputs } from '../engine.js';
import type { ModelInputs } from '../../engine/types.js';

const base = (edit: (i: ModelInputs) => void = () => {}): ModelInputs => {
  const i = structuredClone(defaultInputs('dubai'));
  edit(i);
  return i;
};

/** Price every line at a flat rate, so the bill is complete. */
const fullyPriced = (rate = 1_000): BoqInputs => ({
  entries: BOQ_TEMPLATE.map((l) => ({
    id: l.id,
    rate,
    // Lines the architecture does not settle need a quantity too, or they stay unpriced
    // for want of something to multiply — which is the behaviour, not a workaround.
    manualQuantity: l.quantityFrom === 'manual' ? 1 : null,
    quantityOverride: null,
    // Declared and evidenced, so a bill built by this helper is a complete one in the
    // provenance sense as well as the pricing sense. A test that wants an undeclared
    // line builds it explicitly.
    basis: 'quoted' as const,
    source: 'test vendor',
    pricedOn: '2026-09-01',
    note: '',
  })),
});

const solve = (inputs: ModelInputs, boq: BoqInputs) =>
  solveBoq(inputs, deriveArchitecture(inputs.technical, inputs.energy.gridIntensityKgPerKwh), boq);

describe('the bill ships with a structure and no prices', () => {
  it('carries no rate anywhere in the template', () => {
    /*
     * The requirement, asserted rather than trusted: the line items were normalised from
     * priced bills for live projects and the prices are not this repository's to carry.
     * A rate that crept into the template would be a commercial figure committed to a
     * public repo, so this checks the shape of every line rather than spot-checking.
     */
    for (const line of BOQ_TEMPLATE) {
      const keys = Object.keys(line);
      expect(keys).not.toContain('rate');
      expect(keys).not.toContain('total');
      expect(keys).not.toContain('amount');
      // And nothing numeric at all beyond the structure, so a price cannot hide in a
      // field nobody thought to name 'rate'.
      for (const [key, value] of Object.entries(line)) {
        expect(typeof value, `${line.id}.${key} is numeric`).not.toBe('number');
      }
    }
  });

  it('names no counterparty from the source bills', () => {
    // Several source descriptions carried the consultants, vendors and contracting
    // entities on specific live jobs. Those identify counterparties and are not carried.
    const text = BOQ_TEMPLATE.map((l) => `${l.description} ${l.note ?? ''}`).join(' ');
    for (const name of ['MEMA', 'KENT', 'TENSOR', 'Core Emirates', 'GDH', 'SDK', 'MMR', 'CUMMINS', 'EATON', 'Mitsubishi']) {
      expect(text, `template names ${name}`).not.toContain(name);
    }
  });

  it('prices nothing on an untouched case', () => {
    const bill = solve(base(), { entries: [] });
    expect(bill.pricedCount).toBe(0);
    expect(bill.pricedTotal).toBeNull();
    expect(bill.complete).toBe(false);
    expect(bill.impliedUsdPerMw).toBeNull();
    for (const d of bill.disciplines) expect(d.pricedTotal).toBeNull();
  });

  it('covers the four disciplines the source bills are organised in', () => {
    const counts = new Map<BoqDiscipline, number>();
    for (const l of BOQ_TEMPLATE) counts.set(l.discipline, (counts.get(l.discipline) ?? 0) + 1);
    expect([...counts.keys()].sort()).toEqual(['electrical', 'indirect', 'mechanical', 'systems']);
    // Each substantial enough to be a rubric rather than a footnote.
    for (const [, n] of counts) expect(n).toBeGreaterThan(5);
  });

  it('has no duplicate line ids, so a rate cannot land on two lines', () => {
    const ids = BOQ_TEMPLATE.map((l) => l.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('an unpriced line is unpriced, not free', () => {
  it('reports a null total rather than zero for a missing rate', () => {
    const bill = solve(base(), { entries: [{ id: 'elec.generators', rate: null, manualQuantity: null, quantityOverride: null, basis: null, source: 'test vendor', pricedOn: '2026-09-01', note: '' }] });
    const line = bill.lines.find((l) => l.id === 'elec.generators');
    expect(line?.quantity).toBeGreaterThan(0);
    expect(line?.rate).toBeNull();
    expect(line?.total).toBeNull();
  });

  it('reports a null total for a priced line with no quantity', () => {
    // A lump sum nobody has measured is unmeasured, and a rate alone is not an amount.
    const bill = solve(base(), { entries: [{ id: 'elec.lv-switchgear', rate: 500, manualQuantity: null, quantityOverride: null, basis: 'quoted' as const, source: 'test vendor', pricedOn: '2026-09-01', note: '' }] });
    const line = bill.lines.find((l) => l.id === 'elec.lv-switchgear');
    expect(line?.total).toBeNull();
  });

  it('totals only the priced part of a discipline, and says so', () => {
    const bill = solve(base(), { entries: [{ id: 'mech.cdu', rate: 10, manualQuantity: null, quantityOverride: null, basis: 'quoted' as const, source: 'test vendor', pricedOn: '2026-09-01', note: '' }] });
    const mech = bill.disciplines.find((d) => d.discipline === 'mechanical')!;
    expect(mech.priced).toBe(1);
    expect(mech.complete).toBe(false);
    expect(mech.pricedTotal).toBeGreaterThan(0);
  });

  it('refuses a cost per MW from a part-priced bill', () => {
    // The most dangerous figure this module could produce: it reads exactly like a cost
    // per MW and understates it by whatever is unpriced.
    const partly = fullyPriced();
    partly.entries = partly.entries.slice(0, 5);
    const bill = solve(base(), partly);
    expect(bill.pricedTotal).toBeGreaterThan(0);
    expect(bill.complete).toBe(false);
    expect(bill.impliedUsdPerMw).toBeNull();
  });

  it('gives a cost per MW once every line is priced', () => {
    const bill = solve(base(), fullyPriced());
    expect(bill.complete).toBe(true);
    expect(bill.impliedUsdPerMw).toBeGreaterThan(0);
    expect(bill.impliedUsdPerMw).toBeCloseTo((bill.pricedTotal as number) / 50, 6);
  });
});

describe('quantities come from the architecture, not from typing them twice', () => {
  it('takes the plant counts the architecture settles', () => {
    const inputs = base();
    const a = deriveArchitecture(inputs.technical, inputs.energy.gridIntensityKgPerKwh);
    const bill = solve(inputs, { entries: [] });
    const q = (id: string) => bill.lines.find((l) => l.id === id);
    expect(q('mech.fanwalls')?.quantity).toBe(a.airCooling.fanWalls.totalUnits);
    expect(q('mech.crah')?.quantity).toBe(
      present(a.airCooling.electricalRoomCrahs, 'electrical room CRAHs').totalUnits,
    );
    expect(q('mech.cdu')?.quantity).toBe(a.flows.cduInstalledCount);
    expect(q('mech.chillers-pumps')?.quantity).toBeCloseTo(
      present(a.installedCoolingTons, 'installed tons'),
      6,
    );
    expect(q('elec.ups')?.quantity).toBeCloseTo(a.upsCapacityMw, 6);
    expect(q('elec.generators')?.quantity).toBeCloseTo(a.gensetCapacityMw, 6);
    for (const id of ['mech.fanwalls', 'mech.crah', 'mech.cdu', 'elec.ups']) {
      expect(q(id)?.quantityBasis).toBe('derived');
    }
  });

  it('moves the bill when the architecture moves', () => {
    // The link the bill exists to make: more air capacity is more fan walls, without
    // anyone retyping a quantity.
    const plain = solve(base(), { entries: [] });
    const ramped = solve(base((i) => void (i.technical.airCapacityPct = 80)), { entries: [] });
    const fw = (b: typeof plain) => b.lines.find((l) => l.id === 'mech.fanwalls')?.quantity ?? 0;
    expect(fw(ramped)).toBeGreaterThan(fw(plain));
  });

  it('lets a derived quantity be overridden, and says it was', () => {
    const bill = solve(base(), {
      entries: [{ id: 'mech.cdu', rate: null, manualQuantity: null, quantityOverride: 7, basis: null, source: 'test vendor', pricedOn: '2026-09-01', note: '' }],
    });
    const line = bill.lines.find((l) => l.id === 'mech.cdu');
    expect(line?.quantity).toBe(7);
    expect(line?.quantityBasis).toBe('overridden');
  });

  it('leaves a manual line unset until it is measured', () => {
    const bill = solve(base(), { entries: [] });
    const line = bill.lines.find((l) => l.id === 'ind.insurance');
    expect(line?.quantity).toBeNull();
    expect(line?.quantityBasis).toBe('unset');
  });
});

describe('the cost basis: rates always available, the bill only when it is priced', () => {
  it('leaves every case on its rates by default', () => {
    expect(defaultInputs('dubai').cost.costBasis).toBe('rates');
    // And the bill existing changes nothing: the reference case prices as it always did.
    const withBill = base((i) => void (i.boq = fullyPriced()));
    expect(buildCapex(withBill).total).toBeCloseTo(buildCapex(base()).total, 6);
  });

  it('will not price a case on a part-priced bill', () => {
    const partly = fullyPriced();
    partly.entries = partly.entries.slice(0, 5);
    const onBoq = base((i) => {
      i.cost.costBasis = 'boq';
      i.boq = partly;
    });
    // Falls back to the rates, so the figure equals the rates case exactly.
    expect(buildCapex(onBoq).total).toBeCloseTo(buildCapex(base()).total, 6);
    expect(runChecks(onBoq, runModel(onBoq)).find((c) => c.id === 'boq-priced-for-cost-basis')?.status).toBe('fail');
  });

  it('prices a case on a complete bill, and does not add soft cost on top', () => {
    const onBoq = base((i) => {
      i.cost.costBasis = 'boq';
      i.boq = fullyPriced();
    });
    const capex = buildCapex(onBoq);
    const bill = solve(onBoq, fullyPriced());
    // Direct cost is the bill, and the percentage-based soft cost and contingency are
    // suppressed: the bill already carries preliminaries, PM, design fees, insurance,
    // commissioning and its own contingency line.
    expect(capex.directTotal).toBeCloseTo(bill.pricedTotal as number, 6);
    expect(capex.softCost).toBe(0);
    expect(capex.contingency).toBe(0);
    expect(runChecks(onBoq, runModel(onBoq)).find((c) => c.id === 'boq-priced-for-cost-basis')?.status).toBe('pass');
  });

  it('raises no check at all while the case is on rates', () => {
    // The check is about honouring a choice, so it has nothing to say until one is made.
    const i = base();
    expect(runChecks(i, runModel(i)).find((c) => c.id === 'boq-priced-for-cost-basis')).toBeUndefined();
  });

  it('does not apply the regional index to a priced bill', () => {
    // A bill priced from real packages is already in the market it was priced in.
    const a = base((i) => { i.cost.costBasis = 'boq'; i.boq = fullyPriced(); i.cost.regionalCostIndex = 1; });
    const b = base((i) => { i.cost.costBasis = 'boq'; i.boq = fullyPriced(); i.cost.regionalCostIndex = 1.4; });
    expect(buildCapex(b).directTotal).toBeCloseTo(buildCapex(a).directTotal, 6);
  });
});

/*
 * Per-line provenance. The same discipline the repository applies to reference values,
 * applied where it costs the most: a bill of forty allowances and a bill of forty awarded
 * contracts print the same total and are not the same answer.
 */
describe('a priced line carries what its rate rests on', () => {
  const AS_OF = new Date('2026-10-09T00:00:00Z');
  const withLine = (over: Partial<BoqInputs['entries'][number]>) =>
    solveBoq(
      base(),
      deriveArchitecture(base().technical, base().energy.gridIntensityKgPerKwh),
      {
        entries: [
          {
            id: 'mech.cdu',
            rate: 100,
            manualQuantity: null,
            quantityOverride: null,
            basis: 'quoted',
            source: 'a vendor',
            pricedOn: '2026-09-01',
            note: '',
            ...over,
          },
        ],
      },
      AS_OF,
    );
  const cdu = (over: Partial<BoqInputs['entries'][number]>) =>
    withLine(over).lines.find((l) => l.id === 'mech.cdu')!;

  it('has no basis at all while the line is unpriced', () => {
    // A basis without a rate is a claim about nothing, so it is not carried.
    const line = cdu({ rate: null, basis: 'awarded' });
    expect(line.basis).toBeNull();
    expect(line.basisUndeclared).toBe(false);
  });

  it('flags a rate with no basis declared', () => {
    const line = cdu({ basis: null });
    expect(line.basisUndeclared).toBe(true);
    expect(withLine({ basis: null }).undeclaredCount).toBe(1);
  });

  it('flags a basis that needs a source and names none', () => {
    // `quoted` with no vendor is somebody remembering a quotation.
    expect(cdu({ source: '' }).sourceMissing).toBe(true);
    expect(cdu({ source: '   ' }).sourceMissing).toBe(true);
    // An allowance needs no source: it is not claiming one.
    expect(cdu({ basis: 'allowance', source: '' }).sourceMissing).toBe(false);
  });

  it('reports the weakest basis, not the strongest', () => {
    const bill = solveBoq(
      base(),
      deriveArchitecture(base().technical, base().energy.gridIntensityKgPerKwh),
      {
        entries: [
          { id: 'mech.cdu', rate: 100, manualQuantity: null, quantityOverride: null, basis: 'awarded', source: 'v', pricedOn: '2026-09-01', note: '' },
          { id: 'mech.fanwalls', rate: 100, manualQuantity: null, quantityOverride: null, basis: 'allowance', source: '', pricedOn: '2026-09-01', note: '' },
        ],
      },
      AS_OF,
    );
    // Quoting 'awarded' here would flatter a bill half of which is a planning number.
    expect(bill.weakestBasis).toBe('allowance');
    expect(bill.basisMix.awarded).toBe(1);
    expect(bill.basisMix.allowance).toBe(1);
  });

  it('strikes the committed share on value, not on line count', () => {
    const inputs = base();
    const arch = deriveArchitecture(inputs.technical, inputs.energy.gridIntensityKgPerKwh);
    const bill = solveBoq(
      inputs,
      arch,
      {
        entries: [
          // One awarded line worth little...
          { id: 'ind.insurance', rate: 1, manualQuantity: 1, quantityOverride: null, basis: 'awarded', source: 'v', pricedOn: '2026-09-01', note: '' },
          // ...against one allowance worth a great deal.
          { id: 'ind.preliminaries', rate: 999, manualQuantity: 1, quantityOverride: null, basis: 'allowance', source: '', pricedOn: '2026-09-01', note: '' },
        ],
      },
      AS_OF,
    );
    // Half the lines are awarded; a tenth of a percent of the money is.
    expect(bill.committedValueShare).toBeCloseTo((1 / 1000) * 100, 6);
  });

  it('treats an undated rate as of unknown age, not as fresh', () => {
    const line = cdu({ pricedOn: '' });
    expect(line.ageMonths).toBeNull();
    expect(line.stale).toBe(false);
    // Not stale, but counted separately so it cannot pass as current.
    expect(withLine({ pricedOn: '' }).undatedCount).toBe(1);
    expect(withLine({ pricedOn: '' }).oldestRateMonths).toBeNull();
  });

  it('calls a rate older than the window stale', () => {
    expect(cdu({ pricedOn: '2026-09-01' }).stale).toBe(false);
    const old = cdu({ pricedOn: '2024-01-01' });
    expect(old.ageMonths).toBe(33);
    expect(old.stale).toBe(true);
    expect(withLine({ pricedOn: '2024-01-01' }).staleCount).toBe(1);
  });

  it('ignores a date it cannot parse rather than inventing an age', () => {
    expect(cdu({ pricedOn: 'last spring' }).ageMonths).toBeNull();
  });
});

describe('the checks that report a bill’s provenance', () => {
  const verdict = (inputs: ModelInputs, id: string) =>
    runChecks(inputs, runModel(inputs)).find((c) => c.id === id)?.status ?? 'absent';

  it('says nothing at all while nothing is priced', () => {
    const i = base();
    expect(verdict(i, 'boq-basis-declared')).toBe('absent');
    expect(verdict(i, 'boq-rates-current')).toBe('absent');
  });

  it('fails on an undeclared rate, whichever instrument the case uses', () => {
    // Deliberately on rates: an undeclared rate is a defect in the bill either way.
    const i = base((x) => {
      x.boq = { entries: [{ id: 'mech.cdu', rate: 100, manualQuantity: null, quantityOverride: null, basis: null, source: '', pricedOn: '2026-09-01', note: '' }] };
    });
    expect(i.cost.costBasis).toBe('rates');
    expect(verdict(i, 'boq-basis-declared')).toBe('fail');
  });

  it('passes a fully declared and evidenced bill', () => {
    const i = base((x) => void (x.boq = fullyPriced()));
    expect(verdict(i, 'boq-basis-declared')).toBe('pass');
  });

  it('warns rather than fails on an undated rate', () => {
    // An old rate is a known risk, not a broken model.
    const i = base((x) => {
      x.boq = { entries: [{ id: 'mech.cdu', rate: 100, manualQuantity: null, quantityOverride: null, basis: 'quoted', source: 'v', pricedOn: '', note: '' }] };
    });
    expect(verdict(i, 'boq-rates-current')).toBe('warn');
    expect(verdict(i, 'boq-basis-declared')).toBe('pass');
  });
});
