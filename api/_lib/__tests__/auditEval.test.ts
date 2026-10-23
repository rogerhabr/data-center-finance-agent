import { describe, expect, it } from 'vitest';
import { evaluate, summarise } from '../../../scripts/audit-eval/evaluate.js';

/**
 * A ratchet on how much of the seeded-defect set the deterministic review stack
 * catches (scripts/audit-eval). Raise the floor whenever a change raises the
 * score; a change that lowers it has made the audit worse and fails here.
 */
// 41/66 on main @ 1dfe14e (2026-10-07); 66/66 once plausibility.ts judged the
// assumptions against the benchmarks; 69/69 with the exact loss-carry-forward
// tax identity and the defect only it can see; 72/72 with
// leverage-covenant-tightened, the defect added so the lender-criteria layer has
// a case no design check can take from it.
const DETERMINISTIC_FLOOR = 72;

/*
 * The case count is asserted separately from the floor, and deliberately.
 *
 * `of` is the size of the defect set times the bases; the floor is how many were
 * caught. Pinning both means a defect added without being caught fails on the
 * floor, and a defect quietly dropped fails on the count — a single assertion of
 * the ratio would see neither. This is also the test that caught the 24th defect
 * going in without its denominators updated.
 */
const CASES = 72;

describe('audit evaluation', () => {
  it('the deterministic stack catches at least the recorded floor of seeded defects', async () => {
    const { scores } = await evaluate();
    const s = summarise(scores);
    expect(s.deterministic.of).toBe(CASES);
    expect(s.deterministic.caught).toBeGreaterThanOrEqual(DETERMINISTIC_FLOOR);
  });

  it('raises nothing on near-miss controls (no recall bought with false alarms)', async () => {
    const { falseAlarms, controlsRun } = await evaluate();
    expect(controlsRun).toBe(21);
    expect(falseAlarms).toEqual([]);
  });

  it('catches every corrupted save through the integrity identities', async () => {
    const { scores } = await evaluate();
    const corrupt = ['phantom-distribution', 'debt-roll-break', 'sources-uses-break', 'tax-overcharge', 'losses-not-used'];
    for (const c of scores.filter((x) => corrupt.includes(x.defect))) {
      expect(c.layers.integrity?.caught, `${c.defect} @ ${c.base}`).toBe(true);
    }
  });
});
