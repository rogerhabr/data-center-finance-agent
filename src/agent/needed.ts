import type { ModelInputs } from '../engine/types.js';

/**
 * What a conversation has to learn, and what it may take from the reference case.
 *
 * This is the piece the intake never had, and its absence is why it could not hold a
 * conversation. The brief opened on a blank case and handed the model every labelled
 * scalar the engine has — around a hundred of them, each reading `now: 0` — with no
 * statement of which ones a person could possibly answer and no way to know when it had
 * enough. A hundred unset fields and an instruction not to sound like a form is a
 * contradiction, and what came out was a form that apologised for itself.
 *
 * A data centre case is not a hundred independent questions. It is about a dozen facts
 * only the person has, and ninety-odd figures that follow from where the site is — rates
 * per megawatt, tariffs, escalation, carbon intensity, design conditions — which this
 * product already holds, per region, with provenance, and which a person asked to supply
 * from memory would invent. So the conversation asks for the dozen and takes the rest
 * from the region's reference case.
 *
 * THE HONESTY THAT MAKES THAT ALLOWABLE. A case built this way contains numbers nobody
 * said out loud, and in a model that goes to a lender that is only acceptable if it is
 * visible. So the conversation carries `told` — the set of paths the person actually
 * stated — and it is what this file measures. A field holding the Dubai reference rate is
 * not settled; it is merely populated. The screen shows the two apart, the model is told
 * which is which, and nothing here ever counts a benchmark as an answer.
 *
 * ESSENTIAL means no reference case can stand in for it. There are three, and the reason
 * each is essential is that getting it wrong is not a smaller version of the right answer:
 * the region selects every benchmark in the model, the load is the quantity every cost and
 * every revenue is per unit of, and with no revenue basis there is no case at all — only a
 * cost estimate. Everything else has a defensible regional figure behind it, so the
 * conversation raises it, says what it is assuming, and moves on unless the person has a
 * view.
 */

export interface Need {
  /** Stable id. Used by the screen and by the turn, never shown to the person. */
  id: string;
  /** What is being learned, in the product's own words. */
  topic: string;
  /** The fields this settles, as `section.key`. */
  paths: readonly string[];
  /**
   * No reference case can stand in for it: the case is not a case until it is known.
   * The conversation may not finish while one of these is outstanding.
   */
  essential: boolean;
  /**
   * Why it matters and what turns on it. Given to the model as context for its own
   * judgement about what to ask next — never as a line to read out. A conversation that
   * recites its reasons for asking is an interrogation.
   */
  why: string;
}

/**
 * The spine, in the order a person describes a project rather than the order the engine
 * consumes it.
 *
 * Somebody with a data centre in their head says where it is and how big it is, then how
 * it is cooled, then what it costs, then what it earns, then how it is paid for. The model
 * is free to take these in any order, to take four at once from one sentence, and to
 * follow the person somewhere else entirely — this is what it needs, not a running order.
 */
export const SPINE: readonly Need[] = Object.freeze([
  {
    id: 'where',
    topic: 'where the site is',
    paths: ['technical.region'],
    essential: true,
    why: 'Selects every benchmark in the model — construction rates, tariff, tax, grid intensity, design conditions. Nothing else can be assumed until it is known.',
  },
  {
    id: 'size',
    topic: 'how much IT load it carries, and how much of that is liquid-cooled',
    paths: ['technical.dlcLoadKw', 'technical.airLoadKw'],
    essential: true,
    why: 'Every cost and every revenue in the model is per unit of this. The liquid and air split also sets the cooling plant and the achievable density.',
  },
  {
    id: 'revenue',
    topic: 'what it earns — a contract rate, or a yield to solve a rate from',
    paths: ['commercial.priceUsdPerKwMonth', 'commercial.targetYieldOnCostPct'],
    essential: true,
    why: 'Without one of these there is no case, only a cost estimate. Either is enough: a rate values the deal, a target yield solves the rate the deal needs.',
  },
  {
    id: 'name',
    topic: 'what the project is called',
    paths: ['technical.projectName'],
    essential: false,
    why: 'Only so the saved case and the exported workbook carry the name the team uses for it.',
  },
  {
    id: 'density',
    topic: 'rack power, for the liquid and the air halls',
    paths: ['technical.dlcRackKw', 'technical.airRackKw'],
    essential: false,
    why: 'Sets the rack count and the cooling distribution. A named accelerator platform settles it without asking.',
  },
  {
    id: 'resilience',
    topic: 'the availability class the site is built to',
    paths: ['technical.targetTierLevel'],
    essential: false,
    why: 'Drives electrical and mechanical redundancy, and through them a large part of the capital cost.',
  },
  {
    id: 'programme',
    topic: 'how long it takes to build, and how long the case runs',
    paths: ['technical.constructionMonths', 'technical.horizonYears'],
    essential: false,
    why: 'Sets interest during construction and the length of the cash flow. A phased build also needs the spacing between phases.',
  },
  {
    id: 'cost',
    topic: 'what it costs to build, if they have a number better than the regional rates',
    paths: [
      'cost.shellUsdPerMw',
      'cost.electricalUsdPerMw',
      'cost.mechanicalUsdPerMw',
      'cost.fitOutUsdPerMw',
    ],
    essential: false,
    why: 'The regional rates are a benchmark. A real tender or a signed contract beats them and the person usually has one.',
  },
  {
    id: 'land',
    topic: 'the land — bought, leased, or already held',
    paths: ['cost.landUsd', 'opex.landLeaseUsdPerYear'],
    essential: false,
    why: 'Site-specific and the one capital figure no regional benchmark predicts. Land already held is a real answer and means nil.',
  },
  {
    id: 'takeup',
    topic: 'how full it gets, how fast, and on what lease term',
    paths: ['commercial.targetOccupancyPct', 'commercial.leaseUpMonths', 'commercial.leaseTermYears'],
    essential: false,
    why: 'Stabilised occupancy scales contracted revenue. Lease-up sets how long the ramp takes, and the term sets how long the rate is held.',
  },
  {
    id: 'power',
    topic: 'the power tariff, and whether energy is recharged to the tenant',
    paths: ['energy.tariffUsdPerKwh', 'commercial.powerPassThroughPct'],
    essential: false,
    why: 'Energy is the largest operating cost in the model. Whether it is recharged decides whether that cost reaches the margin at all.',
  },
  {
    id: 'debt',
    topic: 'how it is funded — gearing, rate and tenor',
    paths: ['finance.gearingPct', 'finance.interestRatePct', 'finance.debtTenorYears'],
    essential: false,
    why: 'Sets interest during construction, the debt service the covenant is measured against, and most of the equity return.',
  },
  {
    id: 'exit',
    topic: 'whether there is an exit, and on what multiple',
    paths: ['finance.exitYear', 'finance.exitEbitdaMultiple'],
    essential: false,
    why: 'An exit is usually most of the equity return. A hold to the end of the horizon is a real answer and needs no multiple.',
  },
]);

const BY_ID = new Map(SPINE.map((n) => [n.id, n]));

export function needById(id: string): Need | undefined {
  return BY_ID.get(id);
}

/** Every path any need covers. */
export const SPINE_PATHS: readonly string[] = Object.freeze(SPINE.flatMap((n) => n.paths));

/** The value at a dotted path, or undefined. */
export function valueAt(inputs: ModelInputs, path: string): unknown {
  const [section, key] = path.split('.');
  if (!section || !key) return undefined;
  return (inputs as unknown as Record<string, Record<string, unknown>>)[section]?.[key];
}

/**
 * Whether a value is one somebody could have meant.
 *
 * Only ever applied to an essential, and only to decide whether the conversation may
 * finish. A person who says the load is nil has not told you the load; they have told you
 * there is no project. Elsewhere zero is a real answer — nil land cost, no churn, no
 * escalation — and this is deliberately not consulted for those, because the sentinel
 * trap this repository keeps rediscovering is treating a meaningful zero as an absence.
 */
function usable(value: unknown): boolean {
  if (typeof value === 'number') return Number.isFinite(value) && value > 0;
  if (typeof value === 'string') return value.trim() !== '';
  return value !== null && value !== undefined;
}

/**
 * Whether a need has been answered BY THE PERSON.
 *
 * `told` is the record of what they actually said. A field carrying the region's
 * reference figure is populated, not answered, and counting it would have the
 * conversation congratulate itself for the benchmark it loaded.
 *
 * Any one path is enough. The needs that carry several are alternatives or pairs — a rate
 * or a yield, liquid load or air load — and demanding all of them would re-ask for the
 * half the person had no view on, which is the behaviour that made the old interview feel
 * like a form.
 */
export function settled(inputs: ModelInputs, told: ReadonlySet<string>, need: Need): boolean {
  const spoken = need.paths.some((p) => told.has(p));
  if (!spoken) return false;
  if (!need.essential) return true;
  return need.paths.some((p) => told.has(p) && usable(valueAt(inputs, p)));
}

/** What the conversation has not been told yet, in spine order. */
export function outstanding(inputs: ModelInputs, told: ReadonlySet<string>): Need[] {
  return SPINE.filter((n) => !settled(inputs, told, n));
}

/** The essentials still missing. Empty is the condition for finishing. */
export function missingEssentials(inputs: ModelInputs, told: ReadonlySet<string>): Need[] {
  return outstanding(inputs, told).filter((n) => n.essential);
}

/**
 * Whether there is enough to run the case.
 *
 * The three essentials and nothing more. Holding out for the whole spine would make the
 * conversation refuse to finish over an exit multiple, when the reference case has a
 * defensible one and the person has already said what they came to say.
 */
export function readyToRun(inputs: ModelInputs, told: ReadonlySet<string>): boolean {
  return missingEssentials(inputs, told).length === 0;
}

export interface Progress {
  /** Needs the person has answered. */
  answered: number;
  /** Needs in the spine. */
  total: number;
  /** Essentials answered, of three. */
  essentialsAnswered: number;
  essentialsTotal: number;
}

export function progress(inputs: ModelInputs, told: ReadonlySet<string>): Progress {
  const answered = SPINE.filter((n) => settled(inputs, told, n));
  const essentials = SPINE.filter((n) => n.essential);
  return {
    answered: answered.length,
    total: SPINE.length,
    essentialsAnswered: answered.filter((n) => n.essential).length,
    essentialsTotal: essentials.length,
  };
}

/**
 * What the model is told it still needs, as a block for the prompt.
 *
 * Needs, not fields. The old prompt sent every labelled scalar with its current value,
 * which is a schema dump: it tells the model what may be written and nothing whatever
 * about what is worth asking. This says what is not known, why it matters, and which few
 * cannot be assumed — and it shrinks as the conversation goes, so the model is never
 * re-reading a hundred lines to find the one thing left.
 */
export function neededBlock(inputs: ModelInputs, told: ReadonlySet<string>): string {
  const left = outstanding(inputs, told);
  if (left.length === 0) return 'Nothing outstanding. You have what you need.';
  return left
    .map((n) => `${n.id}${n.essential ? ' [essential]' : ''} — ${n.topic}. ${n.why}`)
    .join('\n');
}
