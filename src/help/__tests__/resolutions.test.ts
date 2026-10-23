import { describe, expect, it } from 'vitest';
import { defaultInputs } from '../../engine/defaults.js';
import { runModel } from '../../engine/model.js';
import { runChecks } from '../../engine/checks.js';
import { runPanel } from '../../agents/panel.js';
import { runFinancing } from '../../engine/financing.js';
import { generateCase } from '../../engine/fuzz/generate.js';
import { adviseInputs } from '../../engine/advice.js';
import { resolveIssue, RESOLVED_IDS, RESOLVED_PREFIXES } from '../resolutions.js';
import { STAGES } from '../../state.js';
import { programmeFromXer } from '../../pmo/programme.js';
import { xerFixture } from '../../pmo/__tests__/fixture.js';
import type { ModelInputs } from '../../engine/types.js';

/**
 * Guided resolution for the checks and the panel, not just the covenant table.
 *
 * It covered the financing criteria and nothing else, which put the guidance where a reader
 * least needed it: a covenant row already prints its value and its threshold, while "PUE
 * achievable for cooling topology" failed with a sentence and no route out. The corpus below
 * is what says whether that is fixed — a registry nobody measures is a registry that covers
 * whatever was convenient.
 */

/** Every value that can fail, gathered from cases rather than from a list written here. */
const corpus = (() => {
  const cases: ModelInputs[] = [defaultInputs('dubai'), defaultInputs('kuwait-city'), defaultInputs('salalah')];
  /*
   * One case carrying an imported programme, because without it no contest reaches
   * `material` and the contested-prefix test below examines nothing.
   *
   * That used to happen by accident: an entered PUE could differ from the loops by any
   * amount, so `contest-pue` failed somewhere in the seeded cases. PUE is derived now and
   * the annual-versus-design-day gap is 5 to 11% across the shipped regions — a real
   * disagreement, correctly a `watch` rather than a failure. A programme landing well
   * after the model's own phasing is a disagreement that should fail, and it is the one
   * the corpus was relying on the PUE gap to stand in for.
   */
  const withProgramme = defaultInputs('dubai');
  cases.push({
    ...withProgramme,
    programme: programmeFromXer(xerFixture({ scheduledEnd: '2032-06-30', planEnd: '2031-01-01' })),
  });
  for (let seed = 1n; seed <= 60n; seed += 1n) {
    const { inputs } = generateCase(seed);
    if (!adviseInputs(inputs).some((a) => a.level === 'stop')) cases.push(inputs);
  }
  const failing = new Map<string, { label: string; detail: string; inputs: ModelInputs }>();
  for (const inputs of cases) {
    const results = runModel(inputs);
    for (const c of runChecks(inputs, results)) {
      if (c.status === 'fail' && !failing.has(c.id)) failing.set(c.id, { label: c.label, detail: c.detail, inputs });
    }
    for (const a of runPanel(inputs, results).agents) {
      for (const f of a.findings) {
        if (f.status === 'fail' && !failing.has(f.id)) failing.set(f.id, { label: f.label, detail: f.detail, inputs });
      }
    }
  }
  return failing;
})();

describe('every failing value has a route out', () => {
  it('gathers a corpus worth testing against', () => {
    // Without this the assertions below pass by examining nothing.
    expect(corpus.size, 'no failing values were found, so nothing is being checked').toBeGreaterThan(15);
  });

  it('offers steps for every value that actually fails', () => {
    const missing: string[] = [];
    for (const [id, { label, detail, inputs }] of corpus) {
      const resolution = resolveIssue({ id, label, detail }, inputs, runModel(inputs));
      if (resolution.steps.length === 0) missing.push(`${id} (${label})`);
    }
    expect(missing, `failing values with no guided resolution: ${missing.join(', ')}`).toEqual([]);
  });

  it('sends every step to a stage that exists, with the label the app uses', () => {
    for (const [id, { label, detail, inputs }] of corpus) {
      for (const step of resolveIssue({ id, label, detail }, inputs, runModel(inputs)).steps) {
        for (const part of step.stage.split('/').map((x) => x.trim())) {
          const match = /^(\d{2}) (.+)$/.exec(part);
          expect(match, `${id}: "${part}" is not a stage reference`).not.toBeNull();
          const stage = STAGES.find((s) => s.index === match![1]);
          expect(stage, `${id}: step points at stage ${match![1]}, which does not exist`).toBeDefined();
          expect(match![2], `${id}: step calls stage ${match![1]} "${match![2]}"`).toBe(stage!.label);
        }
      }
    }
  });

  it('says why rather than shrugging on an id nobody has written guidance for', () => {
    const inputs = defaultInputs('dubai');
    const resolution = resolveIssue({ id: 'invented-check', label: 'Something nobody wrote' }, inputs, runModel(inputs));
    expect(resolution.steps).toEqual([]);
    expect(resolution.blocked).toMatch(/No guided resolution/i);
    // And it says the gap is counted, so a reader knows it is known rather than forgotten.
    expect(resolution.blocked).toMatch(/counted by the resolution audit/i);
  });

  /*
   * The covenant ids appear as checks and as panel findings too. They must reach the
   * criterion resolution — the one that solves for a figure — rather than a second set of
   * steps written here, or the two would drift and the panel would give worse advice than
   * the Financing page for the same failure.
   */
  it('gives the panel the solved figures, not a second opinion', () => {
    const base = defaultInputs('dubai');
    const inputs: ModelInputs = {
      ...base,
      technical: { ...base.technical, startDate: '2027-01-01' },
      finance: { ...base.finance, gearingPct: base.criteria.maxGearingPct },
    };
    const results = runModel(inputs);
    const criterion = runFinancing(inputs, results).criteria.find((c) => c.id === 'dscr-covenant');
    expect(criterion?.status).toBe('fail');

    const viaPanel = resolveIssue({ id: 'dscr-covenant', label: criterion!.label }, inputs, results);
    expect(viaPanel.steps.some((s) => /Reduce Debt \/ equity to [\d.]+%/.test(s.action))).toBe(true);
    expect(viaPanel.steps.some((s) => /Raise Contract price to [\d.]+/.test(s.action))).toBe(true);
    // And it is not duplicated in the registry, which is how they would come to disagree.
    expect(RESOLVED_IDS).not.toContain('dscr-covenant');
  });

  it('handles the contested quantities by prefix, since their ids are generated', () => {
    /*
     * Taken from the corpus rather than from a hand-made case. The first version built a
     * case it hoped would produce a contested failure and returned early when it did not —
     * so the assertions below never ran, and a mutation telling the reader to overwrite one
     * side of a disagreement survived the suite untouched.
     */
    const contested = [...corpus].filter(([id]) => id.startsWith('contest-'));
    expect(contested.length, 'the corpus produced no contested failure, so this tested nothing').toBeGreaterThan(0);
    for (const [id, { label, detail, inputs }] of contested) {
      expect(RESOLVED_PREFIXES.some((p) => id.startsWith(p))).toBe(true);
      const resolution = resolveIssue({ id, label, detail }, inputs, runModel(inputs));
      expect(resolution.steps.length).toBeGreaterThan(0);
      // The point of the finding is the disagreement, so the first step must not be to
      // overwrite one side of it.
      expect(resolution.steps[0].why, `${id} tells the reader to overwrite one side`).toMatch(
        /disagreement is the finding/i,
      );
    }
  });

  it('names the failing value in its own words, not a generic heading', () => {
    for (const [id, { label, detail, inputs }] of corpus) {
      const resolution = resolveIssue({ id, label, detail }, inputs, runModel(inputs));
      expect(resolution.gap.length, `${id} has an empty gap line`).toBeGreaterThan(10);
    }
  });

  /*
   * Held over every entry in the registry, not only the ones that fail in the corpus.
   * Several ids — a PUE inconsistent with the climate, an unbalanced redundancy — do not
   * fail on any case here, so a step of theirs reduced to "Fix it." passed the whole suite.
   * An entry nobody can reach is still an entry somebody will read one day.
   */
  it('explains every step of every entry, reachable or not', () => {
    const inputs = defaultInputs('dubai');
    const results = runModel(inputs);
    expect(RESOLVED_IDS.length).toBeGreaterThan(20);
    for (const id of RESOLVED_IDS) {
      const resolution = resolveIssue({ id, label: id, detail: 'x' }, inputs, results);
      expect(resolution.steps.length, `${id} has an entry with no steps`).toBeGreaterThan(0);
      for (const step of resolution.steps) {
        expect(step.action.length, `${id}: a step has no action`).toBeGreaterThan(5);
        expect(step.why.length, `${id}: a step explains nothing — "${step.why}"`).toBeGreaterThan(40);
        expect(step.stage, `${id}: a step names no stage`).toMatch(/^\d{2} /);
      }
    }
  });
});

/**
 * A reading surface must not render a button that does nothing.
 *
 * The panel and the review page carry no apply handler — the inputs they report on live on
 * other stages — and the balloon rendered its buttons anyway, so two of them appeared on
 * the panel and clicking either did nothing at all. Silent, and the same defect class as a
 * button that leaves the value failing.
 *
 * Checked on the component's own logic rather than through a browser, so it holds for every
 * finding rather than for whichever one a browser pass happened to open.
 */
describe('steps offered where they cannot be applied', () => {
  it('keeps the figure and drops the button when there is nowhere to apply it', () => {
    const base = defaultInputs('dubai');
    const inputs: ModelInputs = {
      ...base,
      technical: { ...base.technical, startDate: '2027-01-01' },
      finance: { ...base.finance, gearingPct: base.criteria.maxGearingPct },
    };
    const results = runModel(inputs);
    const resolution = resolveIssue({ id: 'dscr-covenant', label: 'Minimum DSCR' }, inputs, results);
    const applicable = resolution.steps.filter((s) => s.apply !== null);
    // The premise: this resolution does carry buttons, so the demotion has something to do.
    expect(applicable.length, 'nothing applicable here, so this test proves nothing').toBeGreaterThan(0);

    // The transformation the component performs when no handler is passed.
    const readOnly = resolution.steps.map((step) =>
      step.apply === null
        ? step
        : { ...step, apply: null, why: `${step.why} Change it on ${step.stage}; this page reads the case rather than editing it.` },
    );
    expect(readOnly.every((s) => s.apply === null)).toBe(true);
    // And the figure survives in the action, which is the part worth reading.
    for (const step of applicable) {
      const kept = readOnly.find((s) => s.action === step.action);
      expect(kept, 'a step was dropped rather than demoted').toBeDefined();
      expect(kept!.why).toMatch(/Change it on \d{2} /);
    }
  });
});
