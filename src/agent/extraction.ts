import { DERIVED_INPUTS } from '../engine/defaults.js';
import { FIELD_HINTS } from './fieldHints.js';
import type { Change } from './settable.js';

/** One finding as the server returns it. Mirrors `api/_lib/agent/extract.ts`. */
export interface Finding {
  path: string;
  found: boolean;
  value: number | null;
  unit: string | null;
  quote: string | null;
  page: number | null;
  refused?: string;
}

export type ExtractOutcome = { kind: 'findings'; findings: Finding[] } | { kind: 'unclear'; why: string };

/*
 * The unit guard.
 *
 * The extractor is told to report the document's own figure and unit and leave the
 * conversion to the reader, which is right: an exchange rate is a reference value with
 * provenance of its own. But the first live run read the DEWA table as 0.38 AED/kWh, and
 * Apply would have written 0.38 into a field stored in USD per kWh, 3.67 times the tariff,
 * with a correct quote beside it and a published basis in the ledger. The extractor had
 * done exactly what it was told; nothing compared its unit with the field's.
 *
 * The comparison is on the leading unit, after a little normalising: "USD per kWh" and
 * "USD/kWh" agree, "AED/kWh" does not, "fils" and "cents" never do against a whole-currency
 * field, and a finding that states no unit for a field that has one is a mismatch too,
 * because an unstated unit is unknown, not matching.
 */
const UNIT_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  $: 'usd', us$: 'usd', dollar: 'usd', dollars: 'usd',
  percent: '%', pct: '%',
  yr: 'year', yrs: 'year', years: 'year',
  mo: 'month', months: 'month',
  megawatt: 'mw', megawatts: 'mw', kilowatt: 'kw', kilowatts: 'kw',
  '°c': 'degc', '℃': 'degc',
});

/**
 * Temperature, read from the whole unit string instead of its leading token.
 *
 * `leadingUnit` takes the first word, which is enough for "USD/kWh" and wrong for a
 * temperature: "deg C" and "degrees F" have the same leading token and differ only in the
 * part that matters. Aliasing bare "deg" to Celsius would therefore let a Fahrenheit
 * figure through — the same shape as the live defect where 0.38 AED/kWh was about to be
 * written into a field stored in USD/kWh, and worse here, because 95 °F and 95 °C are both
 * numbers a chilled-water schedule could plausibly carry.
 *
 * Fahrenheit is tested first and named in the refusal, because "convert this" is a more
 * useful answer than "this is not a °C".
 */
const FAHRENHEIT = /(^|[^a-z])(°\s*f|℉|deg(?:rees?)?\.?\s*f|f|fahrenheit)([^a-z]|$)/i;
const CELSIUS = /(^|[^a-z])(°\s*c|℃|deg(?:rees?)?\.?\s*c|c|celsius|centigrade)([^a-z]|$)/i;

/** Fractions of a currency unit: a figure in these is never a figure in the whole unit. */
const SUBUNITS = /\b(cents?|fils?|halalas?|baisas?|piastres?|pence|p)\b/i;

/** Field units that carry no dimension to compare, so any stated unit is accepted. */
const DIMENSIONLESS = new Set(['ratio', 'count']);

function leadingUnit(unit: string): string {
  const first = unit.trim().toLowerCase().replace(/\s+per\s+/g, '/').split('/')[0].trim().split(/\s+/)[0] ?? '';
  return UNIT_ALIASES[first] ?? first;
}

/**
 * Why a finding cannot be applied to its field as it stands, or null when it can.
 * A field with no hint, or a non-numeric unit, is not checked here.
 */
export function unitMismatch(finding: Finding): string | null {
  const hint = FIELD_HINTS[finding.path];
  if (!hint) return null;
  const field = leadingUnit(hint.unit);
  if (!field || /^(one|iso|vendor|even|tier)$/.test(field)) return null;
  if (finding.unit === null || !finding.unit.trim()) {
    if (DIMENSIONLESS.has(field)) return null;
    return `The document's unit was not stated; the field is ${hint.unit}. Confirm the unit before applying.`;
  }
  const stated = leadingUnit(finding.unit);
  if (field === 'degc') {
    if (FAHRENHEIT.test(finding.unit)) {
      return `${finding.value} ${finding.unit} is in Fahrenheit; the field is ${hint.unit}. Convert before applying.`;
    }
    return CELSIUS.test(finding.unit)
      ? null
      : `${finding.value} ${finding.unit}; the field is ${hint.unit}. Convert before applying.`;
  }
  if (DIMENSIONLESS.has(field)) {
    return stated === '%' || /^[a-z]{3}$/.test(stated) && stated !== field
      ? `${finding.value} ${finding.unit} is not a ${hint.unit}.`
      : null;
  }
  if (field === 'usd' && SUBUNITS.test(finding.unit)) {
    return `${finding.value} ${finding.unit} is in a fraction of a currency unit; the field is ${hint.unit}. Convert before applying.`;
  }
  if (stated !== field) {
    return `${finding.value} ${finding.unit}; the field is ${hint.unit}. Convert before applying.`;
  }
  return null;
}

/**
 * Why a finding cannot be applied at all, or null when it can: a field the engine derives
 * and would overwrite, then a unit that is not the field's.
 */
export function applyBlocker(finding: Finding): string | null {
  const derived = DERIVED_INPUTS[finding.path];
  if (derived) return `${finding.path} cannot be applied: ${derived}`;
  return unitMismatch(finding);
}

/**
 * The changes a set of findings proposes — never applies. Each is a pending change the
 * person confirms, read back with its document and page so what is being accepted is the
 * evidence, not the number. A finding without a finite value proposes nothing, and nor
 * does one the engine would overwrite or whose unit is not the field's: it is shown with
 * the reason instead.
 */
export function changesFromFindings(findings: readonly Finding[], documentName: string): Change[] {
  const out: Change[] = [];
  for (const f of findings) {
    if (!f.found || f.value === null || !Number.isFinite(f.value)) continue;
    if (applyBlocker(f)) continue;
    const [section, key] = f.path.split('.');
    if (!section || !key) continue;
    const where = f.page !== null ? `page ${f.page} of ${documentName}` : documentName;
    out.push({
      section: section as Change['section'],
      key,
      value: f.value,
      spoken: `${key} to ${f.value}${f.unit ? ` ${f.unit}` : ''}, from ${where}`,
    });
  }
  return out;
}
