import { describe, expect, it } from 'vitest';
import { blankInputs, defaultInputs, withDerivedInputs } from '../../engine/defaults.js';
import { openInterview, respond, type Interview } from '../interview.js';
import { LIQUID_SHARE_PATH, PREMISES, fieldAt, opensUndefined } from '../intake.js';

/**
 * His ruling, 2027-01-02: the bot starts with the IT capacity, the location, the ambient
 * temperature and the liquid-to-air ratio, then the main financial assumptions. Measured
 * before this, a blank case opened on the liquid cooled load, asked two more things and
 * declared there was nothing left: only 3 of 113 inputs moved a check on an empty case.
 */
const blank = () => withDerivedInputs(blankInputs());

/** The order he gave, as paths. The financial block starts on the horizon the rest are judged against. */
const HIS_ORDER = [
  'technical.itLoadMw',
  'technical.region',
  'technical.designDryBulbC',
  LIQUID_SHARE_PATH,
  'technical.horizonYears',
  'commercial.priceUsdPerKwMonth',
  'energy.tariffUsdPerKwh',
  'finance.gearingPct',
  'finance.interestRatePct',
  'finance.debtTenorYears',
  'commercial.targetOccupancyPct',
];

/** An answer that parses for each premise, so the walk never stalls on a miss. */
const ANSWER: Record<string, string> = {
  'technical.itLoadMw': 'twenty megawatts',
  'technical.region': 'Dubai',
  'technical.designDryBulbC': 'forty six',
  [LIQUID_SHARE_PATH]: 'sixty per cent',
  'technical.horizonYears': '20 years',
  'commercial.priceUsdPerKwMonth': '150',
  'energy.tariffUsdPerKwh': '0.09',
  'finance.gearingPct': '65 per cent',
  'finance.interestRatePct': '7 per cent',
  'finance.debtTenorYears': '12 years',
  'commercial.targetOccupancyPct': '90 per cent',
};

/** Answer every premise in turn; return the state and the questions put, in order. */
function walk(state: Interview, limit = HIS_ORDER.length): { state: Interview; put: { path: string; kind: string }[] } {
  const put: { path: string; kind: string }[] = [];
  for (let i = 0; i < limit && state.question; i += 1) {
    put.push({ path: state.question.field.path, kind: state.question.kind });
    ({ state } = respond(state, ANSWER[state.question.field.path] ?? '10'));
  }
  return { state, put };
}

describe('the opening on an undefined case', () => {
  it('puts the premises in his order, then hands over to the measured agenda', () => {
    const opened = openInterview(blank());
    expect(opened.state.intake).toBe(true);
    const { state, put } = walk(opened.state);
    expect(put.map((p) => p.path)).toEqual(HIS_ORDER);
    expect(put.every((p) => p.kind === 'premise')).toBe(true);
    /* Every premise answered: what follows is measured, not scripted. */
    expect(state.question?.kind).toBe('case');
    expect(state.closed).toBe(false);
    /* The list here is the list there: nothing is owed twice and nothing is skipped. */
    expect(PREMISES.map((p) => p.path)).toEqual(HIS_ORDER);
  }, 120_000);

  it('writes the liquid share as the two loads off the IT capacity, and the topology follows', () => {
    const { state } = walk(openInterview(blank()).state, 4);
    const t = state.inputs.technical;
    expect([t.itLoadMw, t.dlcLoadKw, t.airLoadKw, t.coolingType]).toEqual([20, 12_000, 8_000, 'hybrid']);
    expect(state.writes.map((w) => w.path)).toContain(LIQUID_SHARE_PATH);
    /* The virtual share never lands on the case as a key of its own. */
    expect('liquidSharePct' in t).toBe(false);

    const all: Record<string, string> = { ...ANSWER, [LIQUID_SHARE_PATH]: 'one hundred per cent' };
    let s = openInterview(blank()).state;
    for (let i = 0; i < 4 && s.question; i += 1) ({ state: s } = respond(s, all[s.question.field.path]));
    expect([s.inputs.technical.dlcLoadKw, s.inputs.technical.airLoadKw, s.inputs.technical.coolingType]).toEqual([20_000, 0, 'liquid-dlc']);

    const none: Record<string, string> = { ...ANSWER, [LIQUID_SHARE_PATH]: 'zero per cent' };
    s = openInterview(blank()).state;
    for (let i = 0; i < 4 && s.question; i += 1) ({ state: s } = respond(s, none[s.question.field.path]));
    expect([s.inputs.technical.dlcLoadKw, s.inputs.technical.airLoadKw, s.inputs.technical.coolingType]).toEqual([0, 20_000, 'none']);
  }, 120_000);

  it('puts no premise to a case that arrived defined, even one with a zero in it', () => {
    const defined = withDerivedInputs(defaultInputs('dubai'));
    expect(opensUndefined(defined)).toBe(false);
    expect(opensUndefined(blank())).toBe(true);
    const opened = openInterview({ ...defined, finance: { ...defined.finance, gearingPct: 0 } });
    expect(opened.state.intake).toBe(false);
    expect(opened.state.question?.kind).toBe('case');
    const { put } = walk(opened.state, 6);
    expect(put.filter((p) => p.kind === 'premise')).toEqual([]);
  }, 120_000);

  it('skips a premise the case already holds', () => {
    const inputs = blank();
    inputs.technical.designDryBulbC = 46;
    const { put } = walk(openInterview(inputs).state);
    const paths = put.map((p) => p.path);
    expect(paths).not.toContain('technical.designDryBulbC');
    expect(paths.slice(0, 3)).toEqual(['technical.itLoadMw', 'technical.region', LIQUID_SHARE_PATH]);
  }, 120_000);

  it('moves to the next premise on a skip, and never puts the skipped one again', () => {
    let { state } = openInterview(blank());
    expect(state.question?.field.path).toBe('technical.itLoadMw');
    ({ state } = respond(state, 'skip'));
    expect(state.question?.field.path).toBe('technical.region');
    const { put } = walk(state, 12);
    expect(put.map((p) => p.path)).not.toContain('technical.itLoadMw');
    /* With no IT capacity there is nothing to split, so the share is not owed either. */
    expect(put.map((p) => p.path)).not.toContain(LIQUID_SHARE_PATH);
  }, 120_000);

  it('re-splits the loads when the share is corrected', () => {
    const { state } = walk(openInterview(blank()).state, 4);
    const { state: fixed, lines } = respond(state, 'actually make that forty');
    expect([fixed.inputs.technical.dlcLoadKw, fixed.inputs.technical.airLoadKw]).toEqual([8_000, 12_000]);
    expect(lines.some((l) => /40%/.test(l.text))).toBe(true);
  }, 120_000);

  it('names only fields that exist, the one virtual share included', () => {
    for (const p of PREMISES) expect(fieldAt(p.path), p.path).toBeDefined();
    expect(fieldAt(LIQUID_SHARE_PATH)?.unit).toBe('percent');
    expect(fieldAt('technical.nothingOfTheKind')).toBeUndefined();
  });
});
