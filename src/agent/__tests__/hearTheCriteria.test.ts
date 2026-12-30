import { describe, expect, it } from 'vitest';
import { FIELDS } from '../fieldMap.js';
import { parseNamedWrite } from '../parse.js';

/*
 * THE READER'S OWN PASS/FAIL BAR, HEARD IN THE WORDS THEY USE.
 *
 * `CriteriaInputs` is the one section that is not an assumption: the terms make the numbers, and
 * "these decide what the numbers have to be". The policy is that the agent never proposes one and
 * never offers to move one — so the one thing it must do well is HEAR one.
 *
 * On 30 Dec 2026 it could barely hear them. None of the ten carried a curated entry, so each had a
 * single phrase derived from its key, and the measurement below is what that cost. The wrong-field
 * rows are the serious half: a person stating a LIMIT had the matching assumption overwritten with
 * it, silently, and the case then ran on a figure nobody gave it.
 */

/** said -> the field it must land on. Every row was measured before and after the fix. */
const HEARD: ReadonlyArray<readonly [string, string, number]> = [
  /* Missed entirely before. */
  ['set the minimum DSCR to 1.45', 'finance.dscrCovenant', 1.45],
  ['minimum DSCR of 1.45', 'finance.dscrCovenant', 1.45],
  ['our equity hurdle is fifteen per cent', 'criteria.minEquityIrrPct', 15],
  ['minimum equity IRR of 15', 'criteria.minEquityIrrPct', 15],
  ['interest cover of 2', 'criteria.minIcr', 2],
  ['minimum ICR 2', 'criteria.minIcr', 2],
  ['reserve tail of 3 years', 'criteria.minReserveTailYears', 3],
  ['lock-up at 1.1', 'criteria.lockupDscr', 1.1],
  ['max WAL of 12', 'criteria.maxWeightedAverageLifeYears', 12],
  ['loan life cover of 1.3', 'criteria.minLlcr', 1.3],
  ['minimum development yield 9', 'criteria.minDevelopmentYieldPct', 9],

  /*
   * LANDED ON THE WRONG FIELD BEFORE — the dangerous half.
   *   gearing cap of 60      -> finance.gearingPct = 60   (the actual gearing, not its ceiling)
   *   maximum gearing 60     -> finance.gearingPct = 60
   *   leverage cap of 6      -> finance.gearingPct = 6
   *   yield on cost of 9     -> commercial.pricingMode = yield, and the 9 dropped
   */
  ['gearing cap of 60', 'criteria.maxGearingPct', 60],
  ['maximum gearing 60', 'criteria.maxGearingPct', 60],
  ['leverage cap of 6', 'criteria.maxDebtToEbitda', 6],
  ['yield on cost of 9', 'commercial.targetYieldOnCostPct', 9],
];

/*
 * The non-regression that matters more than any of the above. A ceiling and the thing it caps share
 * a word, and the whole fix rests on the longer phrase winning: if "gearing cap" ever stopped
 * beating "gearing", these would start writing the criterion from a sentence about the assumption,
 * which is the same defect pointing the other way.
 */
const STILL_THE_ASSUMPTION: ReadonlyArray<readonly [string, string, number]> = [
  ['gearing of 65', 'finance.gearingPct', 65],
  ['the gearing is seventy per cent', 'finance.gearingPct', 70],
  ['interest rate of 6', 'finance.interestRatePct', 6],
  ['debt tenor of 8 years', 'finance.debtTenorYears', 8],
  ['target yield on cost of 9', 'commercial.targetYieldOnCostPct', 9],
];

describe('the criteria, in the words people use for them', () => {
  it.each(HEARD)('%s -> %s', (said, path, value) => {
    const got = parseNamedWrite(said);
    expect(got?.field.path, `"${said}" must reach ${path}`).toBe(path);
    expect(got?.parsed.value).toBe(value);
  });

  it.each(STILL_THE_ASSUMPTION)('%s still means %s', (said, path, value) => {
    const got = parseNamedWrite(said);
    expect(got?.field.path, `"${said}" is the assumption, not the criterion`).toBe(path);
    expect(got?.parsed.value).toBe(value);
  });

  /*
   * Every criterion must be reachable by something other than its machine-derived name. "min ICR"
   * is what the key spells, not what anybody says, and a new criterion added without a curated
   * entry would inherit exactly that problem in silence.
   */
  it('gives every criterion a phrase that is not just its key spelled out', () => {
    const criteria = FIELDS.filter((f) => f.section === 'criteria');
    expect(criteria.length, 'the criteria section is non-empty').toBeGreaterThan(0);
    const bare = criteria.filter((f) => !f.curated).map((f) => f.path);
    expect(bare, 'these carry only the phrase derived from their key').toEqual([]);
  });

  /* And each is individually reachable — a curated entry with the wrong key would still be curated. */
  it('reaches each criterion by at least one of its own phrases', () => {
    const unreachable = FIELDS.filter((f) => f.section === 'criteria')
      .filter((f) => !f.phrases.some((p) => parseNamedWrite(`${p} of 2`)?.field.path === f.path))
      .map((f) => f.path);
    expect(unreachable).toEqual([]);
  });
});
