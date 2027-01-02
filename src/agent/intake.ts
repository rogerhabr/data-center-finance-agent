/**
 * The premises: what is asked first, in a fixed order, on a case that has not been defined yet.
 *
 * The driver asks the question whose answer would settle the most of what the case owes, and
 * that is the right rule for a case that exists. It is the wrong rule for a case that does not.
 * Measured on a blank case (2027-01-02): 20 obligations outstanding, and only 3 of 113 askable
 * inputs move any of them, because every engine check needs several premises at once. The IT
 * load, the location, the design ambient, the liquid share, the gearing, the price and the
 * tariff each measured as moving NOTHING, so none was ever asked. The voice opened on "How
 * much direct liquid cooled load are we building?", asked the air load and the construction
 * months, and then reported that there was nothing left to ask, on a case that was still empty.
 *
 * His ruling, 2027-01-02: the bot starts with the data centre's IT capacity, its location, the
 * ambient temperature and the liquid-to-air ratio, then the main financial assumptions. So on an
 * undefined case the interview opens on these, in this order, and only once each has been put
 * does the measured agenda take over. Each premise is asked only while the case does not hold
 * it, so a seeded or saved case is driven exactly as before and nothing here asks for a figure
 * the case already has.
 *
 * The IT capacity and the liquid share are not fields the engine stores. `technical.itLoadMw`
 * is derived from the two loads on every run, and there is no share field at all: the case
 * holds `dlcLoadKw` and `airLoadKw`. A person does not think in those. They say "twenty
 * megawatts" and then "sixty per cent liquid", so the interview asks in those terms and writes
 * the two loads from the pair. The share is the one virtual field in the agent, declared here
 * and nowhere else, so that `FIELD_BY_PATH` stays an honest map of what the engine stores.
 */
import type { ModelInputs } from '../engine/types.js';
import type { Question } from './driver.js';
import { FIELD_BY_PATH, type Field } from './fieldMap.js';
import { question } from './phrasing.js';

/** Where the liquid share is kept between being said and being written as two loads. */
export const LIQUID_SHARE_PATH = 'technical.liquidSharePct';

/**
 * The share of the IT load on liquid cooled racks. Virtual: never stored, expanded by
 * `writePremise` into `dlcLoadKw` and `airLoadKw` off the IT capacity already given.
 */
export const LIQUID_SHARE: Field = Object.freeze({
  path: LIQUID_SHARE_PATH,
  section: 'technical',
  key: 'liquidSharePct',
  kind: 'number',
  unit: 'percent',
  name: 'the liquid cooled share',
  phrases: ['liquid cooled share', 'liquid share', 'share liquid cooled', 'liquid to air ratio', 'liquid to air split'],
  nullable: false,
  curated: true,
}) as Field;

/** A field by path, the virtual share included. */
export function fieldAt(path: string): Field | undefined {
  return path === LIQUID_SHARE_PATH ? LIQUID_SHARE : FIELD_BY_PATH.get(path);
}

interface Premise {
  path: string;
  /** Whether the case still lacks it. */
  owed: (inputs: ModelInputs) => boolean;
  /** Why it is asked up front: shown, never spoken. */
  because: string;
  /** Its own wording, where the general frames would not do. */
  ask?: (inputs: ModelInputs) => string;
}

const loadsKw = (t: ModelInputs['technical']): number => t.dlcLoadKw + t.airLoadKw;
const zero = (v: number | null | undefined): boolean => v === null || v === undefined || v === 0;

/**
 * In the order they are asked. The first four define the hall; the rest are the financial
 * assumptions every lender test reads, the horizon first because the others are judged against
 * it. Reorder here and nowhere else.
 */
export const PREMISES: readonly Premise[] = Object.freeze([
  {
    path: 'technical.itLoadMw',
    owed: (i) => loadsKw(i.technical) <= 0 && i.technical.itLoadMw <= 0,
    because: 'Asked first: the IT capacity is what every other figure in the case is sized against.',
  },
  {
    /* The blank case carries a region because a dropdown cannot be empty, so it is owed
     * whenever the interview opened on an undefined case and has not yet put it. */
    path: 'technical.region',
    owed: () => true,
    because: 'Asked up front: the location sets the climate and the reference data the case reads.',
  },
  {
    path: 'technical.designDryBulbC',
    owed: (i) => i.technical.designDryBulbC === 0,
    because: 'Asked up front: the design ambient the cooling plant is sized to.',
  },
  {
    path: LIQUID_SHARE_PATH,
    owed: (i) => loadsKw(i.technical) <= 0 && i.technical.itLoadMw > 0,
    because: 'Asked up front: splits the IT capacity into its liquid cooled and air cooled loads.',
    ask: (i) => `Of the ${i.technical.itLoadMw.toLocaleString('en-US')} megawatts, what share is liquid cooled?`,
  },
  {
    /* Before the tenor, which the advice judges against it: a tenor heard while the horizon is
     * still zero is doubted for running past a horizon nobody has given yet. */
    path: 'technical.horizonYears',
    owed: (i) => i.technical.horizonYears === 0,
    because: 'Asked up front: how many years the case is modelled over.',
  },
  {
    path: 'commercial.priceUsdPerKwMonth',
    owed: (i) => zero(i.commercial.priceUsdPerKwMonth),
    because: 'Asked up front: the revenue line every lender test reads.',
  },
  {
    path: 'energy.tariffUsdPerKwh',
    owed: (i) => zero(i.energy.tariffUsdPerKwh),
    because: 'Asked up front: the largest operating cost in the case.',
  },
  {
    path: 'finance.gearingPct',
    owed: (i) => i.finance.gearingPct === 0,
    because: 'Asked up front: how much of the cost is debt.',
  },
  {
    path: 'finance.interestRatePct',
    owed: (i) => i.finance.interestRatePct === 0,
    because: 'Asked up front: the cost of that debt.',
  },
  {
    path: 'finance.debtTenorYears',
    owed: (i) => i.finance.debtTenorYears === 0,
    because: 'Asked up front: how long the debt runs.',
  },
  {
    path: 'commercial.targetOccupancyPct',
    owed: (i) => i.commercial.targetOccupancyPct === 0,
    because: 'Asked up front: how full the hall is once stabilised.',
  },
]);

/** Whether an interview should open on the premises: nothing about the hall has been entered. */
export function opensUndefined(inputs: ModelInputs): boolean {
  return loadsKw(inputs.technical) <= 0 && inputs.technical.itLoadMw <= 0;
}

/**
 * The next premise the case still lacks and the reader has not been asked, or null.
 *
 * `intake` is whether this interview opened on an undefined case: the premises are an opening,
 * not a standing rule, so a case that arrived defined is never put through them even where one
 * of its figures happens to be zero.
 */
export function nextPremise(inputs: ModelInputs, asked: ReadonlySet<string>, intake: boolean, seed = 0): Question | null {
  if (!intake) return null;
  for (const p of PREMISES) {
    if (asked.has(p.path) || !p.owed(inputs)) continue;
    const field = fieldAt(p.path);
    if (!field) continue;
    return {
      field,
      ask: p.ask ? p.ask(inputs) : question(field, seed),
      because: p.because,
      settles: [],
      /* Above any measured weight: the premises come before the agenda by construction. */
      weight: Number.POSITIVE_INFINITY,
      kind: 'premise',
    };
  }
  return null;
}

/**
 * Write a premise the engine does not store as such, or return null where the field is an
 * ordinary one and the caller's own write applies.
 *
 * The share is written as the two loads off the IT capacity already given: twenty megawatts
 * at sixty per cent is 12,000 kW on the liquid side and 8,000 kW on air, and the derived
 * `itLoadMw` is set to the same total so the case agrees with itself before the next run.
 */
export function writePremise(inputs: ModelInputs, field: Field, value: number | string | boolean | null): ModelInputs | null {
  if (field.path !== LIQUID_SHARE_PATH) return null;
  const share = typeof value === 'number' ? value : 0;
  const mw = inputs.technical.itLoadMw;
  const totalKw = mw * 1000;
  /* The same arithmetic `populateProject` uses for a brief, so the two roads agree. */
  const dlcLoadKw = Math.round((totalKw * share) / 100);
  const airLoadKw = Math.max(0, Math.round(totalKw) - dlcLoadKw);
  /*
   * The topology follows the share where nobody has chosen one, by the populator's rule: no
   * liquid is an all-air hall, all liquid is cold plate, anything between is hybrid. `none` is
   * the blank case's starting selection, so a share against it is a choice being made; a
   * topology somebody already set is theirs and stays.
   */
  const coolingType = inputs.technical.coolingType === 'none'
    ? share <= 0 ? 'none' : share >= 100 ? 'liquid-dlc' : 'hybrid'
    : inputs.technical.coolingType;
  return { ...inputs, technical: { ...inputs.technical, dlcLoadKw, airLoadKw, itLoadMw: mw, coolingType } };
}

/** What a virtual premise holds now: the share the two loads imply, or null where there are none. */
export function readPremise(inputs: ModelInputs, field: Field): number | null | undefined {
  if (field.path !== LIQUID_SHARE_PATH) return undefined;
  const total = loadsKw(inputs.technical);
  return total > 0 ? Math.round((inputs.technical.dlcLoadKw / total) * 1000) / 10 : null;
}
