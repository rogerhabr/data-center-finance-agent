/**
 * The dozen facts only the person has, restored from the removed intake so the case chat
 * shows the model the inputs that matter rather than every labelled field.
 *
 * Only the list and its paths are used here: the chat puts these inputs in its case
 * summary, and the figure gate treats them as figures in play. Nothing in this file decides
 * when a conversation is finished; the chat answers questions about a case, it does not
 * take a brief.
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
