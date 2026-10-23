import { describe, expect, it } from 'vitest';
import { agentProgress, panelProgress } from '../progress.js';
import { runPanel } from '../panel.js';
import { blankInputs, defaultInputs, withDerivedInputs } from '../../engine/defaults.js';
import { runModel } from '../../engine/model.js';
import { DISCIPLINES } from '../types.js';
import type { ModelInputs } from '../../engine/types.js';
import { improvePueInPlace, worsenPueInPlace } from '../../testing/pue.js';

/**
 * The progress strip's measure.
 *
 * A bar at the top of every page is a claim, made continuously, that something
 * is happening. The two ways it can be a lie:
 *
 * - **It fills when nothing has been settled.** A denominator that quietly
 *   excludes the unresolved, or a divide-by-zero reading as complete, gives a
 *   full bar for an agent that has looked at nothing.
 * - **It flashes when nothing has changed.** The pulse is driven by a
 *   signature, and a signature that moves on every re-run would light the strip
 *   on every keystroke regardless of whether a single number differed.
 *
 * Both are tested here, along with the arithmetic that has to hold whatever the
 * case does.
 */

const caseOf = (mutate: (i: ModelInputs) => void = () => {}): ModelInputs => {
  const i = structuredClone(defaultInputs('dubai'));
  mutate(i);
  return withDerivedInputs(i);
};
const progressFor = (inputs: ModelInputs) => agentProgress(runPanel(inputs, runModel(inputs)));

describe('every discipline appears, always', () => {
  it('reports one row per discipline, in the panel order', () => {
    expect(progressFor(caseOf()).map((r) => r.discipline)).toEqual(DISCIPLINES);
  });

  it('reports all five even on a case nobody has filled in', () => {
    const rows = agentProgress(runPanel(blankInputs('dubai'), runModel(blankInputs('dubai'))));
    expect(rows).toHaveLength(5);
    expect(rows.every((r) => r.pending)).toBe(true);
  });

  it('gives every row a label short enough to sit on a bar', () => {
    for (const r of progressFor(caseOf())) {
      expect(r.label.length, r.discipline).toBeLessThanOrEqual(14);
      expect(r.label.trim().length).toBeGreaterThan(3);
    }
  });
});

describe('the bar cannot fill without something being settled', () => {
  /**
   * The failure that would make the whole strip decorative: an agent with
   * nothing to judge showing a full bar because zero out of zero is one.
   */
  it('reads empty, not complete, when a discipline has nothing to judge', () => {
    for (const r of agentProgress(runPanel(blankInputs('dubai'), runModel(blankInputs('dubai'))))) {
      expect(r.progress, r.discipline).toBe(0);
      expect(r.pending, r.discipline).toBe(true);
    }
  });

  it('never reports a progress outside nought and one', () => {
    const cases = [
      caseOf(),
      caseOf((i) => { i.technical.dlcLoadKw = 0; i.technical.airLoadKw = 0; }),
      caseOf((i) => { i.technical.electricalRedundancy = 'N'; i.technical.targetTierLevel = 4; }),
      caseOf((i) => { i.finance.gearingPct = 90; i.finance.interestRatePct = 25; }),
      caseOf((i) => { i.commercial.priceUsdPerKwMonth = 1; }),
      withDerivedInputs(blankInputs('dubai')),
    ];
    for (const inputs of cases) {
      for (const r of progressFor(inputs)) {
        expect(r.progress).toBeGreaterThanOrEqual(0);
        expect(r.progress).toBeLessThanOrEqual(1);
      }
    }
  });

  it('keeps settled, outstanding and total consistent with each other', () => {
    for (const r of progressFor(caseOf())) {
      expect(r.settled + r.outstanding, r.discipline).toBe(r.total);
      expect(r.failing, r.discipline).toBeLessThanOrEqual(r.outstanding);
      if (r.total > 0) expect(r.progress).toBeCloseTo(r.settled / r.total, 9);
    }
  });

  /**
   * A note is something the agent volunteered, not a test it ran. Counting one
   * as unsettled would leave a discipline permanently short of its own total
   * for having said something useful.
   */
  it('leaves notes out of the denominator', () => {
    const inputs = caseOf();
    const report = runPanel(inputs, runModel(inputs));
    const rows = agentProgress(report);
    for (const row of rows) {
      const agent = report.agents.find((a) => a.discipline === row.discipline)!;
      const notes = agent.findings.filter((f) => f.status === 'note').length;
      expect(row.total, row.discipline).toBe(agent.findings.length - notes);
    }
    // And there is at least one note somewhere, or this proves nothing.
    expect(
      report.agents.some((a) => a.findings.some((f) => f.status === 'note')),
    ).toBe(true);
  });
});

describe('the bar moves both ways', () => {
  /**
   * A measure that only ever advanced would be a progress indicator for the act
   * of typing. Breaking something has to take it back down.
   */
  it('falls when a discipline’s own case gets worse', () => {
    const sound = progressFor(caseOf());
    const broken = progressFor(caseOf((i) => {
      i.technical.electricalRedundancy = 'N';
      i.technical.targetTierLevel = 4;
    }));
    const elec = (rows: ReturnType<typeof agentProgress>) =>
      rows.find((r) => r.discipline === 'electrical')!;
    expect(elec(broken).progress).toBeLessThan(elec(sound).progress);
  });

  it('rises when the thing that was wrong is fixed', () => {
    const broken = progressFor(caseOf((i) => {
      i.technical.electricalRedundancy = 'N';
      i.technical.targetTierLevel = 4;
    }));
    const fixed = progressFor(caseOf((i) => {
      i.technical.electricalRedundancy = '2N';
      i.technical.targetTierLevel = 4;
    }));
    const elec = (rows: ReturnType<typeof agentProgress>) =>
      rows.find((r) => r.discipline === 'electrical')!;
    expect(elec(fixed).progress).toBeGreaterThan(elec(broken).progress);
  });
});

describe('the pulse fires on a change and not otherwise', () => {
  /** The same case twice is not activity. */
  it('keeps the signature identical across two runs of one case', () => {
    const inputs = caseOf();
    const a = progressFor(inputs);
    const b = progressFor(inputs);
    expect(a.map((r) => r.signature)).toEqual(b.map((r) => r.signature));
  });

  it('keeps it identical when an unrelated input moves', () => {
    // The project's name changes nothing any specialist computes.
    const before = progressFor(caseOf());
    const after = progressFor(caseOf((i) => { i.technical.projectName = 'Something else entirely'; }));
    expect(after.map((r) => r.signature)).toEqual(before.map((r) => r.signature));
  });

  /**
   * And it must move for the disciplines a change actually reaches — no more,
   * no fewer. A strip that lights every bar on every edit is a strip nobody
   * reads.
   */
  it('moves only for the disciplines a change reaches', () => {
    const before = progressFor(caseOf());
    const after = progressFor(caseOf((i) => { i.cost.electricalUsdPerMw! *= 1.5; }));
    const moved = new Set(
      after.filter((r, n) => r.signature !== before[n].signature).map((r) => r.discipline),
    );
    // A dearer electrical package is priced by the analyst and bought by the
    // buyer; it does not change what the electrical engineer specified.
    expect(moved.has('financial')).toBe(true);
    expect(moved.has('mechanical')).toBe(false);
    expect(moved.size).toBeGreaterThan(0);
    expect(moved.size).toBeLessThan(5);
  });

  it('moves for every discipline a PUE change reaches', () => {
    const before = progressFor(caseOf((i) => { improvePueInPlace(i); }));
    const after = progressFor(caseOf((i) => { worsenPueInPlace(i, 2); }));
    const moved = new Set(
      after.filter((r, n) => r.signature !== before[n].signature).map((r) => r.discipline),
    );
    expect(moved.has('electrical')).toBe(true);
    expect(moved.has('mechanical')).toBe(true);
  });
});

describe('the panel total', () => {
  it('adds up its own rows', () => {
    const rows = progressFor(caseOf());
    const total = panelProgress(rows);
    expect(total.settled).toBe(rows.reduce((a, r) => a + r.settled, 0));
    expect(total.total).toBe(rows.reduce((a, r) => a + r.total, 0));
    expect(total.progress).toBeCloseTo(total.settled / total.total, 9);
  });

  it('counts a waiting discipline as not working, rather than as working badly', () => {
    const blank = panelProgress(agentProgress(runPanel(blankInputs('dubai'), runModel(blankInputs('dubai')))));
    expect(blank.working).toBe(0);
    expect(blank.progress).toBe(0);
    expect(panelProgress(progressFor(caseOf())).working).toBeGreaterThan(0);
  });

  it('does not divide by zero on an empty panel', () => {
    expect(panelProgress([]).progress).toBe(0);
    expect(panelProgress([]).working).toBe(0);
  });
});
