/**
 * The fields a goal names, so an autonomous run may change those and nothing else.
 *
 * On the first live run, asked for the equity IRR of a thirty-megawatt Kuwait case, the
 * agent cut the gearing, lengthened the tenor and realigned the cooling split, said so, and
 * reported the IRR of the case it had made. Every figure was true and the disclosure was
 * there, but the case answered was not the case asked about. The owner's decision was to
 * confine autonomous changes to what the goal names and park the rest for a person.
 *
 * "Names" is decided here, mechanically, from the same registries the voice parser reads,
 * so the agent and the person share one vocabulary:
 *
 *  - a field whose spoken phrase appears in the goal ("gearing", "design PUE", "tenor");
 *  - a region named in the goal, which names the fields that region seeds — measured as the
 *    inputs whose default differs between regions, not typed out, so a new seeded field
 *    cannot be left behind;
 *  - a load stated in the goal together with its direct-to-chip and air shares, which names
 *    the two loads the engine derives it from; a load without its split names neither;
 *  - the project name, which is a label and never a figure.
 *
 * Anything the owner says in a steer counts the same as the goal: a steer is the goal
 * continued.
 */
import { defaultInputs } from '../engine/defaults.js';
import { FIELD_SECTIONS } from '../engine/ledger.js';
import { REGIONS } from '../engine/reference.js';
import type { ModelInputs, RegionKey } from '../engine/types.js';
import { SETTABLE } from './settable.js';

/** Inputs whose default differs between regions: what choosing a region sets. Measured. */
export const REGION_SEEDED: ReadonlySet<string> = (() => {
  const cases = (Object.keys(REGIONS) as RegionKey[]).map((k) => defaultInputs(k) as unknown as Record<string, Record<string, unknown>>);
  const out = new Set<string>();
  for (const section of FIELD_SECTIONS as readonly string[]) {
    const fields = new Set(cases.flatMap((c) => Object.keys(c[section] ?? {})));
    for (const field of fields) {
      const values = new Set(cases.map((c) => JSON.stringify(c[section]?.[field])));
      if (values.size > 1) out.add(`${section}.${field}`);
    }
  }
  return out;
})();

/** What a stated load names: the two inputs the IT load is derived from. */
export const LOAD_FIELDS: readonly string[] = Object.freeze(['technical.dlcLoadKw', 'technical.airLoadKw']);

/** Never a figure, so never confined. */
export const ALWAYS_FREE: readonly string[] = Object.freeze(['technical.projectName']);

const STATES_A_LOAD = /\b(megawatts?|mw|kilowatts?|kw|it load)\b/;
/*
 * A load alone does not name the two loads: the owner's rule is that the total, the
 * direct-to-chip share and the air share are three answers, and a goal that gives one of
 * the three leaves the split to the model. So the loads are named only when the goal also
 * states the split: a percentage next to liquid, direct to chip or air, or an "all air" /
 * "all liquid" form.
 */
const STATES_A_SPLIT = /\b(percent|%|per cent)\b[^.]*\b(liquid|dlc|direct to chip|air)\b|\b(liquid|dlc|direct to chip|air)\b[^.]*\b(percent|%|per cent)\b|\b(all air|all liquid|air only|liquid only|all direct to chip|all dlc)\b/;

const word = (phrase: string) => new RegExp(`(^|[^a-z0-9])${phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z0-9])`);

/** Lower-cased, hyphens and slashes opened out, so "direct-to-chip" reads as its phrase. */
function plain(text: string): string {
  return text.toLowerCase().replace(/[-/]/g, ' ').replace(/\s+/g, ' ');
}

export function fieldsNamedBy(...texts: readonly string[]): Set<string> {
  const text = plain(texts.join(' \n '));
  const out = new Set<string>(ALWAYS_FREE);
  for (const s of SETTABLE) {
    if (s.phrases.some((p) => word(plain(p)).test(text))) out.add(`${s.section}.${s.key}`);
  }
  for (const r of Object.values(REGIONS)) {
    const names = [r.label, r.key, r.country].map(plain);
    if (names.some((n) => word(n).test(text))) {
      out.add('technical.region');
      for (const f of REGION_SEEDED) out.add(f);
    }
  }
  if (STATES_A_LOAD.test(text) && STATES_A_SPLIT.test(text)) for (const f of LOAD_FIELDS) out.add(f);
  return out;
}

/** The keys of a set_inputs call that the named set does not cover. */
export function unnamedIn(section: string, values: Record<string, unknown>, named: ReadonlySet<string>): string[] {
  return Object.keys(values).filter((k) => !named.has(`${section}.${k}`));
}

export type { ModelInputs };
