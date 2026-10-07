import { describe, expect, it } from 'vitest';
import { evaluate, summarise } from '../../../scripts/audit-eval/evaluate';

/**
 * A ratchet on how much of the seeded-defect set the deterministic review stack
 * catches (scripts/audit-eval). Raise the floor whenever a change raises the
 * score; a change that lowers it has made the audit worse and fails here.
 */
// of 66. 41 on main @ 1dfe14e (2026-10-07); 66 once plausibility.ts judged the
// assumptions against the benchmarks.
const DETERMINISTIC_FLOOR = 66;

describe('audit evaluation', () => {
  it('the deterministic stack catches at least the recorded floor of seeded defects', async () => {
    const { scores } = await evaluate();
    const s = summarise(scores);
    expect(s.deterministic.of).toBe(66);
    expect(s.deterministic.caught).toBeGreaterThanOrEqual(DETERMINISTIC_FLOOR);
  });

  it('raises nothing on near-miss controls (no recall bought with false alarms)', async () => {
    const { falseAlarms, controlsRun } = await evaluate();
    expect(controlsRun).toBe(21);
    expect(falseAlarms).toEqual([]);
  });

  it('catches every corrupted save through the integrity identities', async () => {
    const { scores } = await evaluate();
    const corrupt = ['phantom-distribution', 'debt-roll-break', 'sources-uses-break', 'tax-overcharge'];
    for (const c of scores.filter((x) => corrupt.includes(x.defect))) {
      expect(c.layers.integrity?.caught, `${c.defect} @ ${c.base}`).toBe(true);
    }
  });
});
