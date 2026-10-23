import { runChecks } from '../../src/engine/checks.js';
import { defaultInputs } from '../../src/engine/defaults.js';
import { withSizedDebt } from '../../src/engine/debtSizing.js';
import { runFinancing } from '../../src/engine/financing.js';
import { runModel } from '../../src/engine/model.js';
import type { ModelInputs, ModelResults, RegionKey } from '../../src/engine/types.js';
import { CHECK_TAGS, CRITERION_TAGS, INTEGRITY_TAGS, type AuditTag } from '../../api/_lib/auditTags.js';
import { runIntegrity, type StoredResults } from '../../api/_lib/integrity.js';
import { CONTROLS, DEFECTS, type Defect } from './defects.js';

/**
 * Scores every review layer against seeded defects.
 *
 * A layer catches a defect when the seeded case raises a finding at warning or
 * worse, tagged with one of the defect's expected areas, that the clean case it
 * was seeded into did not raise. Measured against the delta rather than the
 * absolute so a layer gets no credit for a warning the clean case already had.
 */

export type Layer = 'checks' | 'criteria' | 'integrity' | 'llm';
export interface Finding {
  layer: Layer;
  /** Stable identity within a layer; for the LLM, its tag (it has no ids). */
  key: string;
  tag: AuditTag;
  detail: string;
}
export type Reviewer = (name: string, inputs: ModelInputs, results: ModelResults, deterministic: Finding[]) => Promise<Finding[]>;

export const BASE_REGIONS: RegionKey[] = ['dubai', 'riyadh', 'frankfurt'];

export function cleanBase(region: RegionKey): ModelInputs {
  return withSizedDebt(defaultInputs(region));
}

/**
 * The three deterministic layers, normalised. Only warn/fail-equivalent findings.
 *
 * `blind` suppresses a layer entirely, which is how the selftest proves this harness is
 * measuring the detectors rather than reporting success unconditionally. A hundred per
 * cent recall is exactly the suspiciously perfect reading this repository has been caught
 * by before, and it means nothing until blinding the stack drives it to zero.
 */
export function deterministic(
  inputs: ModelInputs,
  results: ModelResults,
  blind: ReadonlySet<Layer> = new Set(),
): Finding[] {
  const out: Finding[] = [];
  for (const c of blind.has('checks') ? [] : runChecks(inputs, results)) {
    if (c.status === 'pass') continue;
    out.push({ layer: 'checks', key: c.id, tag: CHECK_TAGS[c.id] ?? 'technical-design', detail: `${c.label}: ${c.detail}` });
  }
  for (const c of blind.has('criteria') ? [] : runFinancing(inputs, results).criteria) {
    if (c.status !== 'fail' && c.status !== 'marginal') continue;
    out.push({ layer: 'criteria', key: c.id, tag: CRITERION_TAGS[c.id] ?? 'covenant', detail: `${c.label}: ${c.detail}` });
  }
  for (const c of blind.has('integrity') ? [] : runIntegrity(inputs, results as unknown as StoredResults)) {
    if (c.status === 'pass') continue;
    out.push({ layer: 'integrity', key: c.id, tag: INTEGRITY_TAGS[c.id] ?? 'data-integrity', detail: `${c.label}: ${c.detail}` });
  }
  return out;
}

export interface CaseScore {
  defect: string;
  base: string;
  expect: AuditTag[];
  /** Per layer: did it catch it, and with what. */
  layers: Record<Layer, { caught: boolean; findings: string[] } | null>;
}

const keyOf = (f: Finding) => `${f.layer}:${f.key}`;

export async function evaluate(opts: { regions?: RegionKey[]; defects?: Defect[]; controls?: Defect[]; reviewer?: Reviewer; blind?: ReadonlySet<Layer> } = {}) {
  const regions = opts.regions ?? BASE_REGIONS;
  const blind = opts.blind ?? new Set<Layer>();
  const defects = opts.defects ?? DEFECTS;
  const controls = opts.controls ?? CONTROLS;
  const scores: CaseScore[] = [];
  const cleanNoise: Record<string, Finding[]> = {};
  /** New findings on a near-miss control: each one is a false alarm. */
  const falseAlarms: Array<{ control: string; base: string; finding: string }> = [];
  /** Reviewer calls that failed after retries: excluded from its score, never counted as a miss. */
  const reviewerErrors: Array<{ name: string; error: string }> = [];
  const review = async (name: string, inputs: ModelInputs, results: ModelResults, det: Finding[]): Promise<Finding[] | null> => {
    if (!opts.reviewer) return [];
    try {
      return await opts.reviewer(name, inputs, results, det);
    } catch (e) {
      reviewerErrors.push({ name, error: e instanceof Error ? e.message : String(e) });
      return null;
    }
  };

  for (const region of regions) {
    const baseInputs = cleanBase(region);
    const baseResults = runModel(baseInputs);
    const baseDet = deterministic(baseInputs, baseResults, blind);
    const baseLlm = (await review(`clean ${region}`, baseInputs, baseResults, baseDet)) ?? [];
    cleanNoise[region] = [...baseDet, ...baseLlm];
    const before = new Set([...baseDet, ...baseLlm].map(keyOf));

    for (const d of defects) {
      const inputs = structuredClone(baseInputs);
      d.inputs?.(inputs);
      const results = d.results ? structuredClone(baseResults) : runModel(inputs);
      d.results?.(results);
      const det = deterministic(inputs, results, blind);
      const llmOrNull = await review(`${d.id} @ ${region}`, inputs, results, det);
      const llm = llmOrNull ?? [];
      const fresh = [...det, ...llm].filter((f) => !before.has(keyOf(f)) && d.expect.includes(f.tag));
      const layers = {} as CaseScore['layers'];
      for (const layer of ['checks', 'criteria', 'integrity', 'llm'] as Layer[]) {
        if (layer === 'llm' && (!opts.reviewer || llmOrNull === null)) {
          layers[layer] = null;
          continue;
        }
        const hits = fresh.filter((f) => f.layer === layer);
        layers[layer] = { caught: hits.length > 0, findings: hits.map((f) => `${f.key} — ${f.detail}`) };
      }
      scores.push({ defect: d.id, base: region, expect: d.expect, layers });
    }

    for (const c of controls) {
      const inputs = structuredClone(baseInputs);
      c.inputs?.(inputs);
      const results = runModel(inputs);
      const det = deterministic(inputs, results, blind);
      const llm = (await review(`${c.id} @ ${region}`, inputs, results, det)) ?? [];
      for (const f of [...det, ...llm].filter((x) => !before.has(keyOf(x)))) {
        falseAlarms.push({ control: c.id, base: region, finding: `${keyOf(f)} — ${f.detail}` });
      }
    }
  }
  return { scores, cleanNoise, falseAlarms, controlsRun: controls.length * regions.length, reviewerErrors };
}

/** Recall per layer, and for the stack as a whole (any layer). */
export function summarise(scores: CaseScore[]) {
  const layers: Layer[] = ['checks', 'criteria', 'integrity', 'llm'];
  const per = Object.fromEntries(
    layers.map((l) => {
      const scored = scores.filter((s) => s.layers[l] !== null);
      const caught = scored.filter((s) => s.layers[l]!.caught).length;
      return [l, scored.length ? { caught, of: scored.length } : null];
    }),
  ) as Record<Layer, { caught: number; of: number } | null>;
  const deterministicCaught = scores.filter((s) => ['checks', 'criteria', 'integrity'].some((l) => s.layers[l as Layer]?.caught)).length;
  const anyCaught = scores.filter((s) => layers.some((l) => s.layers[l]?.caught)).length;
  const missedByDeterministic = [...new Set(
    scores.filter((s) => !['checks', 'criteria', 'integrity'].some((l) => s.layers[l as Layer]?.caught)).map((s) => s.defect),
  )];
  /*
   * Sole catches: defects no other deterministic layer would have caught.
   *
   * The number that says whether a layer is load-bearing for detection. A layer with
   * none of these is not useless — the criteria layer's job is reporting covenant status
   * and it does that whether or not it is the first to notice — but it is not what is
   * holding the recall up, and a report that implied otherwise would be flattering three
   * layers for the work of one.
   */
  const det: Layer[] = ['checks', 'criteria', 'integrity'];
  const sole = Object.fromEntries(
    det.map((l) => [
      l,
      scores.filter((s) => s.layers[l]?.caught && det.every((o) => o === l || !s.layers[o]?.caught))
        .length,
    ]),
  ) as Record<string, number>;
  const soleDefects = Object.fromEntries(
    det.map((l) => [
      l,
      [...new Set(
        scores
          .filter((s) => s.layers[l]?.caught && det.every((o) => o === l || !s.layers[o]?.caught))
          .map((s) => s.defect),
      )],
    ]),
  ) as Record<string, string[]>;
  return { per, deterministic: { caught: deterministicCaught, of: scores.length }, any: { caught: anyCaught, of: scores.length }, missedByDeterministic, sole, soleDefects };
}
