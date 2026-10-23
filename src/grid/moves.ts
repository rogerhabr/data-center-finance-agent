/**
 * What each input moves, measured rather than declared.
 *
 * A grid that says "this cell drives the IRR" is useful only if it is right, and a
 * hand-written dependency map is right on the day it is written. So nothing here is
 * declared: for every field the engine is run once with the field nudged, and the
 * outputs that changed are the outputs it moves. The list is a measurement of the engine
 * as it stands, and it is recomputed from the engine, so it cannot drift from it.
 *
 * A measurement has to say what it could not measure. A text field moves nothing the
 * engine computes; the region and the platform carry other fields with them through
 * their own write paths, so nudging the field alone would measure the wrong thing; the
 * IT load is derived from the two loads and is not an input anybody moves. Each is
 * reported as not measured, with the reason, and never as moving nothing.
 */
import { runModel } from '../engine/model.js';
import type { ModelInputs, ModelResults } from '../engine/types.js';
import { FIELD_SECTIONS } from '../engine/ledger.js';
import { optionsFor } from './model.js';

/** One output the grid watches, read off the results without arithmetic. */
export interface OutputProbe {
  key: string;
  label: string;
  format: 'usd' | 'usdPerMw' | 'mw' | 'ratio' | 'pct' | 'usdPerKwMonth' | 'litres' | 'tons' | 'count';
  read: (r: ModelResults) => number | null;
}

export const PROBES: readonly OutputProbe[] = Object.freeze([
  { key: 'capex', label: 'Capex', format: 'usd', read: (r) => r.capex.total },
  { key: 'capexPerMw', label: 'Capex per MW', format: 'usdPerMw', read: (r) => r.capex.usdPerMwIt },
  { key: 'facilityLoad', label: 'Facility load', format: 'mw', read: (r) => r.architecture.facilityLoadMw },
  { key: 'pue', label: 'Indicative PUE', format: 'ratio', read: (r) => r.architecture.thermal.indicativePue },
  // Installed plant, so a redundancy or a unit duty that moves the equipment count and
  // not the priced rate still shows as moving something: on a case priced on seeded
  // rates, the redundancy is already inside the rate and the capex does not move.
  { key: 'ups', label: 'UPS installed', format: 'mw', read: (r) => r.architecture.upsCapacityMw },
  { key: 'installedCooling', label: 'Cooling installed', format: 'tons', read: (r) => r.architecture.installedCoolingTons },
  { key: 'racks', label: 'Racks', format: 'count', read: (r) => r.architecture.deployment.totalRacks },
  { key: 'wue', label: 'WUE', format: 'litres', read: (r) => r.architecture.wueLitresPerKwh },
  { key: 'ebitda', label: 'Stabilised EBITDA', format: 'usd', read: (r) => r.stabilisedEbitda },
  { key: 'equityIrr', label: 'Equity IRR', format: 'pct', read: (r) => r.equityIrrWithTvPct },
  { key: 'projectIrr', label: 'Project IRR', format: 'pct', read: (r) => r.projectIrrWithTvPct },
  { key: 'npv', label: 'Project NPV', format: 'usd', read: (r) => r.projectNpv },
  { key: 'minDscr', label: 'Minimum DSCR', format: 'ratio', read: (r) => r.minDscr },
  { key: 'levelisedCost', label: 'Levelised cost', format: 'usdPerKwMonth', read: (r) => r.levelisedCostUsdPerKwMonth },
]);

export interface Moved {
  key: string;
  label: string;
  from: number | null;
  to: number | null;
}

export interface Move {
  path: string;
  measured: boolean;
  /** Why not, when not. */
  why?: string;
  /** The nudge applied, when measured. */
  step?: { from: unknown; to: unknown };
  /** The probes whose value changed under the nudge. Empty means the field moved none of them. */
  moved: Moved[];
}

/** Fields the nudge alone would misread, and why. Stated, not silently skipped. */
const NOT_MEASURED: Readonly<Record<string, string>> = Object.freeze({
  'technical.region': 'A region carries its climate, tariff and cost index through its own write path; nudging the key alone would measure a case with the wrong climate.',
  'technical.platformId': 'A platform sets the rack powers and the capture rate through its own write path; nudging the id alone would measure half a change.',
  'technical.itLoadMw': 'Derived from the liquid and air loads; nudge those.',
  'technical.startDate': 'A date moves the calendar, not the figures the probes read.',
});

/** The nudge for a value: a step a reviewer could make by hand, in the field's own unit. */
export function nudge(path: string, value: unknown): { to: unknown; why?: string } {
  const options = optionsFor(path);
  if (options) {
    const at = options.findIndex((o) => o.value === value);
    const next = options[(at + 1) % options.length];
    if (!next || next.value === value) return { to: value, why: 'Only one choice exists.' };
    return { to: next.value };
  }
  if (typeof value === 'boolean') return { to: !value };
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return { to: value, why: 'The value is not a number.' };
    // One unit for a whole number, one per cent otherwise: the smallest change somebody
    // would actually type that the engine cannot round away. A one-per-cent nudge on the
    // construction months (18 → 18.18) was rounded back to 18 on the way in, and the
    // first run of this reported the build window as moving nothing — which was the
    // nudge vanishing, not the engine ignoring it.
    if (value === 0) return { to: 1 };
    return { to: Number.isInteger(value) ? value + 1 : value * 1.01 };
  }
  if (typeof value === 'string') return { to: value, why: 'Text moves nothing the engine computes.' };
  return { to: value, why: 'Not a value the grid can nudge.' };
}

/** Two readings differ when they differ by more than floating noise, or when one is unknown and the other is not. */
export function differs(a: number | null, b: number | null): boolean {
  if (a === null || b === null) return a !== b;
  if (!Number.isFinite(a) || !Number.isFinite(b)) return Number.isFinite(a) !== Number.isFinite(b);
  return Math.abs(a - b) > 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
}

/** The probes read off one run. */
export function readProbes(results: ModelResults): Record<string, number | null> {
  const out: Record<string, number | null> = {};
  for (const p of PROBES) {
    let v: number | null;
    try {
      v = p.read(results);
    } catch {
      v = null;
    }
    out[p.key] = v === undefined ? null : v;
  }
  return out;
}

/**
 * Measure what each of `paths` moves, against a baseline run of `inputs`.
 *
 * `run` is injected so a test can count runs and hand back a scripted engine; the app
 * passes nothing and gets the engine.
 */
export function measureMoves(
  inputs: ModelInputs,
  paths: readonly string[],
  run: (i: ModelInputs) => ModelResults = runModel,
): Record<string, Move> {
  const baseline = readProbes(run(inputs));
  const out: Record<string, Move> = {};
  for (const path of paths) {
    const [section, key] = path.split('.');
    if (!(FIELD_SECTIONS as readonly string[]).includes(section)) {
      out[path] = { path, measured: false, why: 'Not a figure-bearing section.', moved: [] };
      continue;
    }
    const stated = NOT_MEASURED[path];
    if (stated) {
      out[path] = { path, measured: false, why: stated, moved: [] };
      continue;
    }
    const block = inputs[section as keyof ModelInputs] as unknown as Record<string, unknown>;
    const from = block[key];
    const step = nudge(path, from);
    if (step.why) {
      out[path] = { path, measured: false, why: step.why, moved: [] };
      continue;
    }
    const nudged = { ...inputs, [section]: { ...block, [key]: step.to } } as ModelInputs;
    let after: Record<string, number | null>;
    try {
      after = readProbes(run(nudged));
    } catch (error) {
      out[path] = { path, measured: false, why: `The engine refused the nudged case: ${error instanceof Error ? error.message : String(error)}`, moved: [] };
      continue;
    }
    const moved: Moved[] = PROBES.filter((p) => differs(baseline[p.key], after[p.key])).map((p) => ({
      key: p.key,
      label: p.label,
      from: baseline[p.key],
      to: after[p.key],
    }));
    out[path] = { path, measured: true, step: { from, to: step.to }, moved };
  }
  return out;
}
