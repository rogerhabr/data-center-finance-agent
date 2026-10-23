import { describe, expect, it } from 'vitest';
import { defaultInputs } from '../engine/defaults.js';
import { runModel } from '../engine/model.js';
import { runChecks } from '../engine/checks.js';
import { runPanel } from '../agents/panel.js';
import { runProcurement } from '../procurement/engine.js';
import { readProgramme } from '../pmo/pmo.js';
import { hydrate } from '../state.js';
import type { ModelInputs } from '../engine/types.js';

/**
 * A model saved against the account before the delivery section existed.
 *
 * This is the shape `/api/models` actually returns for a case saved months ago:
 * whatever JSON was written that day, with no `procurement` key and no
 * `programme` key at all. It reached the app without passing through `hydrate`,
 * so the first thing to read `procurement.packages` threw, React unmounted the
 * whole tree, and the user was left looking at an empty black page — on the
 * Expert panel and on Delivery alike, with no message and no way back.
 *
 * Every stage has to survive it, and a saved model from any source has to be
 * hydrated before it is handed to anything.
 */
function legacyAccountModel(): Partial<ModelInputs> {
  const full = structuredClone(defaultInputs('dubai')) as Partial<ModelInputs> &
    Record<string, unknown>;
  delete full.procurement;
  delete full.programme;
  return full;
}

describe('a model saved before the delivery section existed', () => {
  it('really is missing the keys, or this test proves nothing', () => {
    const legacy = legacyAccountModel();
    expect(legacy.procurement).toBeUndefined();
    expect(legacy.programme).toBeUndefined();
  });

  it('is filled in by hydrate, whatever source it came from', () => {
    const filled = hydrate(legacyAccountModel());
    expect(filled.procurement).toBeDefined();
    expect(filled.procurement.packages).toEqual([]);
    expect(filled.programme).toBeNull();
  });

  /**
   * The crash itself. Guarded inside the engine as well as at the boundary,
   * because a payload can reach it from a route nobody has thought of yet and
   * an unentered BOQ is an empty one, not an exception.
   */
  it('does not throw even unhydrated, on any stage that reads it', () => {
    const legacy = legacyAccountModel() as ModelInputs;
    const results = runModel(legacy);

    expect(() => runChecks(legacy, results), 'Review').not.toThrow();
    expect(() => runProcurement(legacy, results.capex, null), 'Delivery').not.toThrow();
    expect(() => readProgramme(legacy, results), 'Delivery programme').not.toThrow();
    expect(() => runPanel(legacy, results), 'Expert panel').not.toThrow();
  });

  it('reports an empty position rather than inventing one', () => {
    const legacy = legacyAccountModel() as ModelInputs;
    const position = runProcurement(legacy, runModel(legacy).capex, null);
    expect(position.empty).toBe(true);
    expect(position.packages).toEqual([]);
    expect(position.budget).toBe(0);
  });

  it('still gives the panel all five disciplines', () => {
    const legacy = legacyAccountModel() as ModelInputs;
    const report = runPanel(legacy, runModel(legacy));
    expect(report.agents).toHaveLength(5);
    expect(report.agents.map((a) => a.discipline)).toContain('procurement');
    expect(report.agents.map((a) => a.discipline)).toContain('pmo');
  });

  it('survives a payload missing packages inside an otherwise present section', () => {
    // A half-written or hand-edited row, which is not hypothetical once a model
    // has been through more than one schema.
    const half = structuredClone(defaultInputs('dubai')) as ModelInputs;
    (half.procurement as { packages?: unknown }).packages = undefined;
    expect(() => runProcurement(half, runModel(half).capex, null)).not.toThrow();
  });
});
