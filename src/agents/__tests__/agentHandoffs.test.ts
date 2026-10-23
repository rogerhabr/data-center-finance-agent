import { describe, expect, it } from 'vitest';
import { generateCase } from '../../engine/fuzz/generate.js';
import { checkPanelInvariants } from '../fuzz/agentInvariants.js';
import { checkInvariants } from '../../engine/fuzz/invariants.js';
import { runModel } from '../../engine/model.js';
import { runPanel } from '../panel.js';
import { adviseInputs } from '../../engine/advice.js';
import { defaultInputs, withDerivedInputs } from '../../engine/defaults.js';
import { DISCIPLINES } from '../types.js';

/**
 * The panel, end to end: five agents, their verdicts, and the work between them.
 *
 * The engine tier measures arithmetic. This one measures the joins — a verdict
 * that follows from its own findings, an edge that both sides agree happened, a
 * disagreement priced honestly or not at all. Those are the failures that survive
 * an arithmetically perfect engine.
 */

const CORPUS = 300;

function scoredCases(n: number) {
  const out: Array<ReturnType<typeof generateCase>> = [];
  for (let s = 1; out.length < n && s < n * 3; s += 1) {
    const c = generateCase(BigInt(s));
    if (adviseInputs(c.inputs).some((a) => a.level === 'stop')) continue;
    out.push(c);
  }
  return out;
}

describe('the panel holds together across a generated corpus', () => {
  it('violates no panel invariant', { timeout: 300_000 }, () => {
    const failures: string[] = [];
    for (const { seed, inputs } of scoredCases(CORPUS)) {
      const results = runModel(inputs);
      const panel = runPanel(inputs, results);
      for (const v of [
        ...checkInvariants(inputs, results),
        ...checkPanelInvariants(inputs, results, panel),
      ]) {
        failures.push(`${seed} [${v.id}] ${v.detail}`);
      }
      if (failures.length > 4) break;
    }
    expect(failures).toEqual([]);
  });

  /**
   * The panel must be a pure function of its inputs. If it is not, a finding
   * might not reproduce, and nothing downstream of it can be reasoned about.
   */
  it('is deterministic', { timeout: 120_000 }, () => {
    for (const { inputs } of scoredCases(40)) {
      const results = runModel(inputs);
      expect(JSON.stringify(runPanel(inputs, results))).toBe(
        JSON.stringify(runPanel(inputs, results)),
      );
    }
  });

  it('gives every discipline a card, in the order the work happens', () => {
    const inputs = withDerivedInputs(defaultInputs('dubai'));
    const panel = runPanel(inputs, runModel(inputs));
    expect(panel.agents.map((a) => a.discipline)).toEqual(DISCIPLINES);
  });
});

/**
 * Checks that cannot fail.
 *
 * Three of the panel's checks passed all 198 cases of the first sweep, and
 * widening the generator did not move them, because the quantity each one tests
 * is *derived from* the quantity it is compared against:
 *
 *   upsCapacityMw       = itLoadMw      x electrical.factor   (factor >= 1)
 *   installedCoolingTons = coolingLoad  x mechanical.factor   (factor >= 1)
 *   gensetCapacityMw    = facilityLoad  x electrical.factor
 *
 * So "is the UPS at least as large as the IT load" is not a question about the
 * design — it is a question about whether multiplying by a number no smaller than
 * one produces a result no smaller than the input. It shows the reader a green
 * tick that cannot go red.
 *
 * These tests pin that as a **finding, not a desired property**. They assert the
 * checks are currently incapable of failing, so that anyone who makes one
 * meaningful will see this file go red and can delete the case with the change.
 * A test asserting a defect stays in place is only honest if it says so, which is
 * what this comment is for.
 */
describe('three checks are tautologies and this records it', () => {
  const extreme = () => {
    const base = defaultInputs('dubai');
    // Everything pushed to where a sizing check ought to complain, if it could.
    return withDerivedInputs({
      ...base,
      technical: {
        ...base.technical,
        dlcLoadKw: 400_000,
        airLoadKw: 100_000,
        dlcRackKw: 400,
        airRackKw: 60,
        electricalRedundancy: 'N',
        mechanicalRedundancy: 'N',
      },
    });
  };

  it.each([
    'elec-ups-sizing',
    'mech-installed-duty',
    'elec-genset-loading',
    'air-handler-redundancy',
  ])(
    '%s passes even at the extreme, because its comparison is circular',
    (id) => {
      const inputs = extreme();
      const panel = runPanel(inputs, runModel(inputs));
      const finding = panel.agents.flatMap((a) => a.findings).find((f) => f.id === id);
      expect(finding, `${id} was not raised at all`).toBeDefined();
      expect(
        finding!.status,
        `${id} now reports ${finding!.status} — if the check was made meaningful, delete this case`,
      ).toBe('pass');
    },
  );

  /**
   * And the counterpart: checks that *can* fail do fail here, so the test above
   * is not merely describing a case nothing complains about.
   */
  it('while checks with a real comparison do fire on the same case', () => {
    const inputs = extreme();
    const panel = runPanel(inputs, runModel(inputs));
    const raised = panel.agents
      .flatMap((a) => a.findings)
      .filter((f) => f.status === 'fail' || f.status === 'warn')
      .map((f) => f.id);
    expect(raised.length).toBeGreaterThan(3);
  });
});
