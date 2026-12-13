import { SETTABLE } from '../../../src/agent/settable.js';
import { DERIVED_INPUTS, defaultInputs } from '../../../src/engine/defaults.js';
import { REGIONS } from '../../../src/engine/reference.js';
import type { ModelInputs } from '../../../src/engine/types.js';
import { fieldLabel } from '../../../src/grid/labels.js';
import { invalidSetInputs } from '../agent/tools.js';

/**
 * What the case chat may write, and the refusals that keep a write honest.
 *
 * Restored from the removed intake. A write must name a field the engine has, in a type
 * and range that field can hold. A figure that is impossible for its unit is refused and
 * the model is told to read it back and ask, never to adjust it.
 */

interface RegistryField {
  section: string;
  key: string;
  unit: string;
  name: string;
  options: readonly string[] | null;
}

const OPTIONS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  'technical.region': Object.keys(REGIONS),
  ...Object.fromEntries(
    SETTABLE.filter((s) => s.options).map((s) => [`${s.section}.${s.key}`, Object.keys(s.options!)]),
  ),
});

function buildRegistry(): RegistryField[] {
  const out: RegistryField[] = [];
  const base = defaultInputs() as unknown as Record<string, Record<string, unknown>>;
  for (const [section, values] of Object.entries(base)) {
    if (!values || typeof values !== 'object') continue;
    for (const [key, held] of Object.entries(values)) {
      const path = `${section}.${key}`;
      if (DERIVED_INPUTS[path]) continue;
      const kind = typeof held;
      if (kind !== 'number' && kind !== 'string' && kind !== 'boolean') continue;
      const label = fieldLabel(path);
      if (!label) continue;
      out.push({ section, key, unit: label.unit, name: label.label, options: OPTIONS[path] ?? null });
    }
  }
  return out;
}

const REGISTRY: readonly RegistryField[] = Object.freeze(buildRegistry());
const FIELD_BY_PATH = new Map(REGISTRY.map((f) => [`${f.section}.${f.key}`, f]));

export const REGISTRY_PATHS: ReadonlySet<string> = new Set(REGISTRY.map((f) => `${f.section}.${f.key}`));

const text = (v: unknown): string => (typeof v === 'string' ? v : '');

export type UnitClass = 'share' | 'duration' | 'temperature' | 'positive' | 'opaque';

export function classifyUnit(unit: string): UnitClass {
  const u = unit.trim().toLowerCase();
  if (u === '') return 'opaque';
  if (u.startsWith('one of') || u.includes(' or ') || u.includes('name') || u.includes('date')) return 'opaque';
  if (u.includes('%')) return 'share';
  if (u.startsWith('years') || u === 'months' || u === 'count' || u.startsWith('tier')) return 'duration';
  if (u.includes('°c')) return 'temperature';
  return 'positive';
}

/** Why a value is impossible for a unit, or null. */
export function impossibleFor(unit: string, value: number): string | null {
  if (!Number.isFinite(value)) return 'it is not a number';
  switch (classifyUnit(unit)) {
    case 'share':
      return value < 0 || value > 100 ? 'a share cannot be negative or above a hundred' : null;
    case 'duration':
      return value < 0 || value > 1_000 ? 'a term cannot be negative, and this one is beyond any asset life' : null;
    case 'temperature':
      return value < -90 || value > 70 ? 'no site on earth has that design condition' : null;
    case 'positive':
      return value < 0 ? 'this quantity cannot be negative' : null;
    case 'opaque':
      return null;
  }
}

/** Why one registered field may not take this value, or null. */
export function refuseWrite(w: { section?: unknown; key?: unknown; value?: unknown }): string | null {
  const path = `${text(w.section)}.${text(w.key)}`;
  const field = FIELD_BY_PATH.get(path);
  if (!field) return `There is no field "${path}" to write. Only the fields listed may be set.`;
  if (field.options) {
    const v = text(w.value);
    if (!field.options.includes(v)) {
      return `"${v}" is not one of the arrangements ${field.name} can hold: ${field.options.join(', ')}.`;
    }
    return null;
  }
  if (typeof w.value !== 'number' || !Number.isFinite(w.value)) {
    return `${field.name} takes a number, in ${field.unit}.`;
  }
  const impossible = impossibleFor(field.unit, w.value);
  if (impossible) {
    return `That figure is not possible for ${field.name}: ${impossible}. Read it back and ask rather than adjusting it.`;
  }
  return null;
}

/** Why a set_inputs call from the chat cannot be made, or null. The agent's refusals and the registry's. */
export function refuseChatWrite(scenario: ModelInputs, args: Record<string, unknown>): string | null {
  const invalid = invalidSetInputs(scenario, args);
  if (invalid) return String(invalid.error ?? 'That change cannot be made.');
  const section = args.section as string;
  const values = args.values as Record<string, unknown>;
  const current = (scenario as unknown as Record<string, Record<string, unknown>>)[section]!;
  if (Object.keys(values).length === 0) return 'values is empty: name at least one field.';
  for (const [key, value] of Object.entries(values)) {
    const path = `${section}.${key}`;
    if (REGISTRY_PATHS.has(path)) {
      const why = refuseWrite({ section, key, value });
      if (why) return why;
      continue;
    }
    const held = current[key];
    if (typeof held !== typeof value || (typeof value === 'object' && value !== null)) {
      return `${path} holds a ${typeof held}; ${JSON.stringify(value)} is not one.`;
    }
    if (typeof value === 'number') {
      const unit = fieldLabel(path)?.unit;
      const impossible = unit ? impossibleFor(unit, value) : Number.isFinite(value) ? null : 'it is not a number';
      if (impossible) return `That figure is not possible for ${path}: ${impossible}. Ask rather than adjusting it.`;
    }
  }
  return null;
}
