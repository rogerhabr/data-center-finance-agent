/**
 * Every assumption input, addressable.
 *
 * `settable.ts` named thirty fields. The seven assumption sections hold a hundred and
 * sixteen, and because `named.ts` uses that same table as the vocabulary an autonomous run
 * is confined to, the missing eighty-six were not merely unsayable — they were unnameable.
 * No goal could authorise a change to them, so a brief asking for a case with a sixty-week
 * transformer, a 4% churn or an insurance load got a case with none of them and no sign that
 * anything had been dropped.
 *
 * So the map is DERIVED, not listed. It walks a real `defaultInputs` object, which is the
 * only thing that always carries every key the engine reads, and names what it finds from
 * the house naming convention. A field added to `ModelInputs` is therefore addressable in the
 * same commit that adds it, and `verify:rodge2` asserts the set difference is empty rather
 * than trusting anybody to remember.
 *
 * The hand-written phrasings in `settable.ts` are kept and win where they exist: "share
 * funded by debt" is a better thing to say than the derived "gearing", and the derived names
 * are a floor, not a replacement.
 */
import { defaultInputs } from '../engine/defaults.js';
import { FIELD_SECTIONS, type FieldSection } from '../engine/ledger.js';
import { ELECTRICAL_REDUNDANCY, MECHANICAL_REDUNDANCY, REGIONS, TIER_LABELS } from '../engine/reference.js';
import type {
  CapexCurve,
  CommercialInputs,
  CostInputs,
  CriteriaInputs,
  CoolingKey,
  CoverDenominator,
  DiscountBasis,
  EnergyInputs,
  EnergyRechargeBasis,
  FinanceInputs,
  OpexInputs,
  PressureBand,
  PricingMode,
  TechnicalInputs,
  TerminalValueBasis,
} from '../engine/types.js';
import { SETTABLE } from './settable.js';

export type FieldKind = 'number' | 'option' | 'boolean' | 'text';

export interface Field {
  /** `finance.gearingPct` — the same path the ledger and the provenance grid use. */
  path: string;
  section: FieldSection;
  key: string;
  kind: FieldKind;
  /** How a spoken number is read into the stored unit. */
  unit: Unit;
  /** How the field is named when read back, with its article. */
  name: string;
  /** What somebody might call it. Longest match wins at parse time. */
  phrases: readonly string[];
  /** For an option field: each stored value and the ways it can be said. */
  options?: Readonly<Record<string, readonly string[]>>;
  optionLabel?: Readonly<Record<string, string>>;
  /** True where the engine accepts null, meaning "let the model derive it". */
  nullable: boolean;
  /** True where the phrasing came from `settable.ts` rather than the convention. */
  curated: boolean;
}

export type Unit =
  | 'kw' | 'mw' | 'mw-or-kw' | 'percent' | 'years' | 'months' | 'usd'
  | 'usd-per-kwh' | 'usd-per-kw-month' | 'usd-per-mw' | 'usd-per-mw-year'
  | 'usd-per-year' | 'usd-per-ton' | 'kg-per-kwh' | 'kpa' | 'celsius'
  | 'plain' | 'option' | 'boolean' | 'text';

/**
 * The key's trailing unit, longest form first.
 *
 * Longest first is not cosmetic: `UsdPerMwYear` ends in `Year`, `UsdPerKwh` ends in `Kwh`
 * and both end in `Usd`. Matching the short form first would price a per-MW-year opex line
 * as a one-off dollar figure, which is the hundredfold class of error the tariff already
 * taught us once.
 */
const UNIT_SUFFIX: ReadonlyArray<readonly [string, Unit, string]> = [
  ['UsdPerKwMonth', 'usd-per-kw-month', 'dollars per kW-month'],
  ['UsdPerMwYear', 'usd-per-mw-year', 'dollars per MW-year'],
  ['UsdPerYear', 'usd-per-year', 'dollars a year'],
  ['UsdPerKwh', 'usd-per-kwh', 'dollars per kWh'],
  ['UsdPerTon', 'usd-per-ton', 'dollars a tonne'],
  ['UsdPerMw', 'usd-per-mw', 'dollars per MW'],
  ['KgPerKwh', 'kg-per-kwh', 'kg per kWh'],
  ['Months', 'months', 'months'],
  ['Years', 'years', 'years'],
  ['Kpa', 'kpa', 'kPa'],
  ['Pct', 'percent', 'per cent'],
  ['Usd', 'usd', 'dollars'],
  ['Mw', 'mw', 'MW'],
  ['Kw', 'kw', 'kW'],
  ['C', 'celsius', 'degrees'],
];

/** `fixedOpexUsdPerMwYear` -> `['fixed', 'opex']` plus the unit it carried. */
function split(key: string): { words: string[]; unit: Unit; spoken: string } {
  for (const [suffix, unit, spoken] of UNIT_SUFFIX) {
    if (key.endsWith(suffix) && key.length > suffix.length) {
      return { words: words(key.slice(0, -suffix.length)), unit, spoken };
    }
    /* `PctOfRevenue` and `PctOfCapex`: the qualifier trails the unit, so it is read off
     * the middle rather than the end and kept in the name — "management fee, per cent of
     * revenue" says what a bare "management fee" does not. */
    const mid = key.match(new RegExp(`^(.*)${suffix}Of(.*)$`));
    if (suffix === 'Pct' && mid) {
      return {
        words: words(mid[1]),
        unit: 'percent',
        spoken: `per cent of ${words(mid[2]).join(' ')}`,
      };
    }
  }
  return { words: words(key), unit: 'plain', spoken: '' };
}

/** camelCase to lower-case words, with the house abbreviations kept as they are said. */
const SAID_AS: Readonly<Record<string, string>> = {
  dlc: 'direct to chip',
  dsra: 'DSRA',
  dscr: 'DSCR',
  icr: 'ICR',
  llcr: 'LLCR',
  plcr: 'PLCR',
  ebitda: 'EBITDA',
  irr: 'IRR',
  sga: 'SG&A',
  ups: 'UPS',
  crah: 'CRAH',
  cdu: 'CDU',
  tcs: 'TCS',
  fws: 'FWS',
  it: 'IT',
  me: 'mechanical and electrical',
  pct: 'per cent',
};

function words(camel: string): string[] {
  return camel
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => SAID_AS[w] ?? w);
}

/**
 * The option domains, as `Record<Union, …>` so the compiler enforces completeness.
 *
 * Written out rather than derived because a string union leaves nothing behind at runtime.
 * The `Record` is the guard: adding a variant to `CoolingKey` or `PressureBand` fails the
 * typecheck here until it is given something to say, so no option can go unsayable the way
 * 4N/3 once did.
 */
const COOLING: Record<CoolingKey, readonly string[]> = {
  none: ['none', 'air only', 'all air', 'no liquid loop', 'air cooled only'],
  'liquid-dlc': ['direct to chip', 'direct liquid', 'liquid dlc', 'dlc only', 'dlc', 'd l c'],
  immersion: ['single phase immersion', 'immersion'],
  hybrid: ['hybrid', 'dlc and air', 'dlc plus air', 'liquid and air', 'air and liquid', 'mixed'],
};
const PRESSURE: Record<PressureBand, readonly string[]> = {
  low: ['low', 'low band', 'the low band'],
  typical: ['typical', 'normal', 'the typical band'],
  high: ['high', 'high band', 'the high band'],
  custom: ['custom', 'measured', 'my own figure'],
};
const PRICING: Record<PricingMode, readonly string[]> = {
  price: ['a price', 'price', 'priced', 'a rate per kilowatt'],
  yield: ['a yield', 'yield', 'yield on cost', 'target yield'],
};
const CURVE: Record<CapexCurve, readonly string[]> = {
  even: ['even', 'straight line', 'flat', 'evenly'],
  sCurve: ['s curve', 'an s curve', 'front loaded', 'curved'],
};
const DISCOUNT: Record<DiscountBasis, readonly string[]> = {
  wacc: ['wacc', 'weighted average cost of capital', 'the wacc'],
  entered: ['entered', 'my own rate', 'a rate i give', 'given'],
};
const DENOMINATOR: Record<CoverDenominator, readonly string[]> = {
  atPeriodStart: ['at period start', 'period start', 'opening balance'],
  includingDrawdown: ['including drawdown', 'with drawdown', 'after drawdown'],
};
const TERMINAL: Record<TerminalValueBasis, readonly string[]> = {
  multiple: ['a multiple', 'multiple', 'an ebitda multiple'],
  entered: ['entered', 'a value i give', 'my own value'],
};
const RECHARGE: Record<EnergyRechargeBasis, readonly string[]> = {
  net: ['net', 'net of pue', 'it only', 'net energy'],
  gross: ['gross', 'including pue', 'all in', 'gross energy'],
};
const COST_BASIS: Record<'rates' | 'boq', readonly string[]> = {
  rates: ['rates', 'rate card', 'benchmark rates', 'per megawatt rates'],
  boq: ['boq', 'bill of quantities', 'the bill of quantities', 'measured'],
};
const LEASE_UP: Record<'rentFree' | 'absorption', readonly string[]> = {
  rentFree: ['rent free', 'a rent free period', 'rent free period'],
  absorption: ['absorption', 'absorption curve', 'ramped', 'a ramp'],
};

const regionOptions = (): Record<string, readonly string[]> => {
  const out: Record<string, readonly string[]> = {};
  for (const r of Object.values(REGIONS)) {
    out[r.key] = [...new Set([r.label, r.key, r.country].map((s) => s.toLowerCase()))];
  }
  return out;
};

const tierOptions = (): Record<string, readonly string[]> => {
  const out: Record<string, readonly string[]> = {};
  for (const [level, label] of Object.entries(TIER_LABELS)) {
    out[level] = [...new Set([label.toLowerCase(), `tier ${level}`, level])];
  }
  return out;
};

const spoken = (table: Record<string, unknown>): Record<string, readonly string[]> =>
  Object.fromEntries(Object.keys(table).map((k) => [k, redundancyForms(k)]));

/** The ways an arrangement is said. Shares `settable.ts`'s generator via its own export. */
function redundancyForms(key: string): readonly string[] {
  const entry = SETTABLE.find((s) => s.options && key in s.options);
  return entry?.options?.[key] ?? [key.toLowerCase()];
}

/** Option domains by path. Anything absent is a number, a boolean or free text. */
const OPTIONS: Readonly<Record<string, Record<string, readonly string[]>>> = {
  'technical.region': regionOptions(),
  'technical.targetTierLevel': tierOptions(),
  'technical.coolingType': COOLING as Record<string, readonly string[]>,
  'technical.electricalRedundancy': spoken(ELECTRICAL_REDUNDANCY),
  'technical.mechanicalRedundancy': spoken(MECHANICAL_REDUNDANCY),
  'technical.rackPressureBand': PRESSURE as Record<string, readonly string[]>,
  'technical.cduPressureBand': PRESSURE as Record<string, readonly string[]>,
  'technical.tcsLoopPressureBand': PRESSURE as Record<string, readonly string[]>,
  'technical.capexCurve': CURVE as Record<string, readonly string[]>,
  'cost.costBasis': COST_BASIS as Record<string, readonly string[]>,
  'commercial.pricingMode': PRICING as Record<string, readonly string[]>,
  'commercial.leaseUpMode': LEASE_UP as Record<string, readonly string[]>,
  'commercial.energyRecharge': RECHARGE as Record<string, readonly string[]>,
  'finance.discountRateBasis': DISCOUNT as Record<string, readonly string[]>,
  'finance.coverDenominator': DENOMINATOR as Record<string, readonly string[]>,
  'finance.terminalValueBasis': TERMINAL as Record<string, readonly string[]>,
};

/** Fields the driver does not ask for, each with the reason `verify:rodge2` reports. */
export const NOT_ASKED: Readonly<Record<string, string>> = {
  'technical.projectName': 'a label, carried by the goal rather than asked for',
  'technical.startDate': 'a date, set from the programme or the case, not dictated',
  'technical.platformId': 'chosen from the platform table, which the architecture stage owns',
};

/**
 * The fields the engine will derive when they are left null.
 *
 * Not read off a default: `defaultInputs('dubai')` seeds a real tariff, so a sample value
 * says only what that region happens to carry, not what the type accepts. `NullableKeys`
 * reads it from the type, and the `Record` makes the list exhaustive — a new `number | null`
 * input fails the typecheck here until it is declared, so the driver can never mistake a
 * derivable figure for one it has to extract from somebody.
 *
 * It matters to the question order: a derivable field is a question the driver may SKIP,
 * because the model has an answer and the reader may not. Forcing it is how an interview
 * turns into a form.
 */
type NullableKeys<T> = { [K in keyof T]-?: null extends T[K] ? K : never }[keyof T];

const NULLABLE: {
  cost: Record<NullableKeys<CostInputs>, true>;
  commercial: Record<NullableKeys<CommercialInputs>, true>;
  energy: Record<NullableKeys<EnergyInputs>, true>;
  technical: Record<NullableKeys<TechnicalInputs>, true>;
  opex: Record<NullableKeys<OpexInputs>, true>;
  finance: Record<NullableKeys<FinanceInputs>, true>;
  criteria: Record<NullableKeys<CriteriaInputs>, true>;
} = {
  cost: {
    shellUsdPerMw: true,
    electricalUsdPerMw: true,
    mechanicalUsdPerMw: true,
    fitOutUsdPerMw: true,
  },
  commercial: { priceUsdPerKwMonth: true },
  energy: { tariffUsdPerKwh: true },
  technical: {},
  opex: {},
  finance: {},
  criteria: {},
};

const isNullable = (section: string, key: string): boolean =>
  Boolean((NULLABLE as unknown as Record<string, Record<string, true>>)[section]?.[key]);

function build(): Field[] {
  const sample = defaultInputs('dubai') as unknown as Record<string, Record<string, unknown>>;
  const out: Field[] = [];
  for (const section of FIELD_SECTIONS) {
    for (const key of Object.keys(sample[section] ?? {})) {
      const path = `${section}.${key}`;
      const value = sample[section][key];
      const curatedEntry = SETTABLE.find((s) => s.section === section && s.key === key);
      const options = OPTIONS[path];
      const { words: w, unit, spoken: unitWords } = split(key);
      const kind: FieldKind = options
        ? 'option'
        : typeof value === 'boolean'
          ? 'boolean'
          : typeof value === 'string'
            ? 'text'
            : 'number';
      const derivedName = `the ${w.join(' ')}${unitWords && kind === 'number' ? `, ${unitWords}` : ''}`;
      const derivedPhrases = [...new Set([w.join(' '), w.filter((x) => x !== 'the').join(' ')])];
      out.push({
        path,
        section,
        key,
        kind,
        unit: kind === 'number' ? unit : kind === 'option' ? 'option' : kind,
        name: curatedEntry?.name ?? derivedName,
        /* Curated phrases first so longest-match prefers what a person actually says, with
         * the derived form kept as the floor — somebody who reads the field label off the
         * screen and says that must still be understood. */
        phrases: [...new Set([...(curatedEntry?.phrases ?? []), ...derivedPhrases])],
        ...(options ? { options } : {}),
        ...(curatedEntry?.optionLabel ? { optionLabel: curatedEntry.optionLabel } : {}),
        nullable: isNullable(section, key),
        curated: Boolean(curatedEntry),
      });
    }
  }
  return out;
}

/**
 * Nouns that say what KIND of input something is rather than what it is about.
 *
 * `technical.coolingType` derives the phrase "cooling type", and nobody says that — they say
 * "set the cooling to direct to chip", which matched nothing and was reported as an answer
 * nobody could read. So the head of the phrase is registered too, and only where exactly one
 * field would claim it: a shortened phrase two fields could answer to is worse than none,
 * because it writes to one of them silently.
 */
const GENERIC_TAIL: ReadonlySet<string> = new Set([
  'type', 'mode', 'basis', 'band', 'curve', 'level', 'denominator', 'key',
]);

function withHeads(fields: readonly Field[]): Field[] {
  const taken = new Map<string, number>();
  for (const f of fields) for (const p of f.phrases) taken.set(p, (taken.get(p) ?? 0) + 1);

  const wanted = new Map<string, number>();
  const headOf = new Map<string, string>();
  for (const f of fields) {
    const longest = [...f.phrases].sort((a, b) => b.length - a.length)[0] ?? '';
    const parts = longest.split(' ');
    if (parts.length < 2 || !GENERIC_TAIL.has(parts[parts.length - 1])) continue;
    const head = parts.slice(0, -1).join(' ');
    if (!head || taken.has(head)) continue;
    wanted.set(head, (wanted.get(head) ?? 0) + 1);
    headOf.set(f.path, head);
  }
  return fields.map((f) => {
    const head = headOf.get(f.path);
    return head && wanted.get(head) === 1 ? { ...f, phrases: [...f.phrases, head] } : f;
  });
}

export const FIELDS: readonly Field[] = Object.freeze(withHeads(build()));

export const FIELD_BY_PATH: ReadonlyMap<string, Field> = new Map(FIELDS.map((f) => [f.path, f]));

/** What the driver may ask for: every field but the ones `NOT_ASKED` excuses. */
export const ASKABLE: readonly Field[] = Object.freeze(FIELDS.filter((f) => !(f.path in NOT_ASKED)));
