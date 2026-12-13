// What a conversation has to learn, and what it may take from the reference case.
//
// The defect these answer is not a wrong number, it is a wrong shape: the brief opened on
// a blank case and handed the model a hundred unset fields, so it could neither tell what
// was worth asking nor know when to stop. These pin the two properties that replace it —
// that a benchmark is never mistaken for an answer, and that the conversation may not
// finish while something no benchmark can supply is still unknown.
import { describe, expect, it } from 'vitest';
import { defaultInputs, withDerivedInputs } from '../../engine/defaults.js';
import { fieldLabel } from '../../grid/labels.js';
import {
  SPINE,
  SPINE_PATHS,
  missingEssentials,
  neededBlock,
  outstanding,
  progress,
  readyToRun,
  settled,
  valueAt,
} from '../needed.js';

const nothingTold = new Set<string>();
const told = (...paths: string[]) => new Set(paths);

describe('the spine itself', () => {
  it('names only fields the engine actually has', () => {
    // A need pointing at a path the engine dropped would have the conversation chase a
    // field that can never be settled, and nothing else would notice.
    const base = defaultInputs() as unknown as Record<string, Record<string, unknown>>;
    expect(SPINE_PATHS.length).toBeGreaterThan(0);
    for (const path of SPINE_PATHS) {
      const [section, key] = path.split('.');
      expect(base[section!], `no section ${section} for ${path}`).toBeDefined();
      expect(Object.hasOwn(base[section!]!, key!), `no field ${path}`).toBe(true);
    }
  });

  it('names only fields the grid has a word for, except the pair it has none for', () => {
    // The conversation shows what it took down using the product's own vocabulary. A path
    // with no label would be read back to the person as a dotted path.
    const unlabelled = SPINE_PATHS.filter((p) => !fieldLabel(p));
    expect(unlabelled).toEqual([]);
  });

  it('keeps the essentials to the three no reference case can supply', () => {
    const essentials = SPINE.filter((n) => n.essential).map((n) => n.id);
    // Deliberately pinned by name. Promoting a fourth makes the conversation refuse to
    // finish over something the region already answers, which is how an interview grows
    // back into a form one defensible addition at a time.
    expect(essentials).toEqual(['where', 'size', 'revenue']);
  });

  it('gives every need a distinct id and a reason', () => {
    expect(new Set(SPINE.map((n) => n.id)).size).toBe(SPINE.length);
    for (const n of SPINE) {
      expect(n.topic.trim()).not.toBe('');
      expect(n.why.trim()).not.toBe('');
      expect(n.paths.length).toBeGreaterThan(0);
    }
  });
});

describe('a benchmark is not an answer', () => {
  it('counts nothing as settled on the full reference case, which is fully populated', () => {
    // The property the whole design rests on. Every field here holds a defensible Dubai
    // figure and the person has said nothing; a ledger that read values rather than what
    // it was told would report the conversation finished before it began.
    const reference = withDerivedInputs(defaultInputs('dubai'));
    expect(valueAt(reference, 'energy.tariffUsdPerKwh')).toBeGreaterThan(0);
    expect(valueAt(reference, 'finance.gearingPct')).toBeGreaterThan(0);
    expect(progress(reference, nothingTold).answered).toBe(0);
    expect(readyToRun(reference, nothingTold)).toBe(false);
    expect(missingEssentials(reference, nothingTold).map((n) => n.id)).toEqual([
      'where',
      'size',
      'revenue',
    ]);
  });

  it('counts a field as settled once the person has said it', () => {
    const c = withDerivedInputs(defaultInputs('dubai'));
    expect(settled(c, told('energy.tariffUsdPerKwh'), SPINE.find((n) => n.id === 'power')!)).toBe(true);
  });
});

describe('finishing', () => {
  const withLoad = (): ReturnType<typeof withDerivedInputs> => {
    const base = defaultInputs('dubai');
    return withDerivedInputs({
      ...base,
      technical: { ...base.technical, dlcLoadKw: 12_000, airLoadKw: 0 },
    });
  };

  it('is refused while an essential is outstanding', () => {
    const c = withLoad();
    // Two of three. The case would run — every other field holds a Dubai figure — and it
    // would be a cost estimate wearing a valuation's clothes.
    const two = told('technical.region', 'technical.dlcLoadKw');
    expect(readyToRun(c, two)).toBe(false);
    expect(missingEssentials(c, two).map((n) => n.id)).toEqual(['revenue']);
  });

  it('is allowed on the three essentials alone, without the rest of the spine', () => {
    const c = withLoad();
    const three = told('technical.region', 'technical.dlcLoadKw', 'commercial.targetYieldOnCostPct');
    expect(readyToRun(c, three)).toBe(true);
    // And it is genuinely not everything: the conversation is finishable with most of the
    // spine still open, which is the point. Holding out for all of it is a form.
    expect(outstanding(c, three).length).toBeGreaterThan(5);
  });

  it('takes either side of an alternative, because a rate and a yield are not both needed', () => {
    const c = withLoad();
    const base = ['technical.region', 'technical.dlcLoadKw'];
    expect(readyToRun(c, told(...base, 'commercial.priceUsdPerKwMonth'))).toBe(true);
    expect(readyToRun(c, told(...base, 'commercial.targetYieldOnCostPct'))).toBe(true);
  });

  it('takes air load alone, for a hall with no liquid in it', () => {
    const base = defaultInputs('dubai');
    const airOnly = withDerivedInputs({
      ...base,
      technical: { ...base.technical, dlcLoadKw: 0, airLoadKw: 8_000 },
    });
    expect(
      readyToRun(airOnly, told('technical.region', 'technical.airLoadKw', 'commercial.priceUsdPerKwMonth')),
    ).toBe(true);
  });

  it('does not take a load of nil as having been told the load', () => {
    // Said, but not an answer: a project with no load is not a project. This is the one
    // place zero is read as an absence, and only for an essential.
    //
    // The load is the only thing wrong here. Built on the reference case rather than a
    // blank one so the price is a real rate — on a blank case the revenue essential is
    // unsettled too, and the test would pass without the load rule existing at all.
    const base = defaultInputs('dubai');
    const noLoad = withDerivedInputs({
      ...base,
      technical: { ...base.technical, dlcLoadKw: 0, airLoadKw: 0 },
      commercial: { ...base.commercial, priceUsdPerKwMonth: 140 },
    });
    const claimed = told('technical.region', 'technical.dlcLoadKw', 'commercial.priceUsdPerKwMonth');
    expect(valueAt(noLoad, 'technical.dlcLoadKw')).toBe(0);
    expect(valueAt(noLoad, 'commercial.priceUsdPerKwMonth')).toBe(140);
    expect(readyToRun(noLoad, claimed)).toBe(false);
    expect(missingEssentials(noLoad, claimed).map((n) => n.id)).toEqual(['size']);
  });

  it('does take a nil answer for something where nil is a real answer', () => {
    // Land already held, and no churn. A guard applied to every field would re-ask both.
    const base = defaultInputs('dubai');
    const c = withDerivedInputs({ ...base, cost: { ...base.cost, landUsd: 0 } });
    expect(settled(c, told('cost.landUsd'), SPINE.find((n) => n.id === 'land')!)).toBe(true);
  });
});

describe('what the model is shown', () => {
  it('shrinks as the conversation goes, rather than re-sending the schema', () => {
    const c = withDerivedInputs(defaultInputs('dubai'));
    const opening = neededBlock(c, nothingTold);
    const later = neededBlock(c, told('technical.region', 'technical.dlcLoadKw', 'commercial.priceUsdPerKwMonth'));
    expect(opening.length).toBeGreaterThan(later.length);
    expect(opening).toContain('[essential]');
    expect(later).not.toContain('[essential]');
  });

  it('says what is outstanding and why, not what the field is called', () => {
    const block = neededBlock(withDerivedInputs(defaultInputs('dubai')), nothingTold);
    expect(block).toContain('where the site is');
    // The old prompt's shape, which is what this replaces: dotted paths and stored units.
    expect(block).not.toContain('technical.region —');
    expect(block).not.toContain('now:');
  });

  it('says plainly when there is nothing left, rather than printing an empty list', () => {
    const c = withDerivedInputs(defaultInputs('dubai'));
    const everything = new Set(SPINE_PATHS);
    expect(outstanding(c, everything)).toEqual([]);
    expect(neededBlock(c, everything)).toContain('Nothing outstanding');
  });
});
