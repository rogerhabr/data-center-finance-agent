import { heatCapacityFromLoadShares } from '../engine/coolingDelivery.js';
import { exitModelYearUncapped } from '../engine/exit.js';
import { REGIONS } from '../engine/reference.js';
import type { CoolingKey, ModelInputs } from '../engine/types.js';
import type { Change } from './voice.js';

/**
 * Building a case from nothing, one question at a time.
 *
 * The product's normal path is thirteen stages of forms, which is the right shape for
 * somebody who knows what they are building. It is the wrong shape for somebody who has
 * just arrived and wants a number: they do not know which of eighty fields matter, and the
 * empty model cannot tell them because every field looks equally blank.
 *
 * So Rodge can ask instead — in the order a project is actually decided, and in the order
 * each quantity depends on the last.
 *
 * **One definition per field, and no second copy of the field registry.** A step carries a
 * question and the stored key of the field it fills. Resolving that key to a field,
 * converting the spoken number and composing the read-back are all `voice.ts`'s job,
 * through the same `changeFor` the dictated path uses — so a number given in an interview
 * is stored and read back identically to one dictated at a form.
 *
 * That split is also what keeps the two modules acyclic. An earlier version imported the
 * field registry here to build the script at module load, which made `voice.ts` and this
 * file import each other the moment the session needed to carry an interview. The
 * conversion and the number parser are both injected instead, which is why `ParseNumber`
 * exists rather than an import of `parseSpokenNumber`.
 *
 * **It is pure.** The whole interview can be driven in a test with no microphone and no
 * browser, which is the only way the Web Speech API half of this product can be proven at
 * all.
 */

/** What a step needs to know about the case to word its question. */
export interface AskContext {
  inputs: ModelInputs | null;
  state: InterviewState;
  /**
   * The capture rate the case will be struck at, %.
   *
   * Injected like everything else here, so this module still does not import the engine's
   * cooling tables. The split step needs it to set capacities that cover the heats rather
   * than the rack draws — the two differ by the liquid racks' air residual.
   */
  capturePct?: number;
  /**
   * The mechanical rate the cost basis would seed for a hybrid hall at these two loads,
   * USD/MW, or null when it cannot be derived. Injected for the same reason as the
   * capture rate: the split step writes the technology as hybrid, and the rate the case
   * was opened with was seeded for a different hall. Nothing was entered by a person in
   * this path, so reseeding overrides no one — and it is said once in the note, like the
   * capacities, rather than written in silence.
   */
  seedMechanicalRate?: (dlcLoadKw: number, airLoadKw: number) => number | null;
  /**
   * The rest of the case, from the brief the first three answers make.
   *
   * Region, total load and split are the populator's brief; everything else it writes is
   * a labelled estimate or a derivation from them. Injected, like the seeder, so this
   * module still imports no engine table: the caller runs the populator and hands back
   * the fields as quiet changes, and the split step applies them before its own, so the
   * figures the person actually said are the ones that stand. Returns the number of
   * fields written alongside the changes, for the note.
   */
  populate?: (dlcLoadKw: number, airLoadKw: number) => { changes: Change[]; written: number; estimates: number; fromKnowledge?: number } | null;
  /** What Rodge says about the documents still to provide, or null when none. Injected. */
  documentsLine?: () => string | null;
  /**
   * The regional estimates re-seeded for a region given again after the case was filled,
   * as quiet changes, with a line saying what moved. Injected like the populator; null
   * when there is nothing to re-seed. The interview decides WHEN (a region answered after
   * the split), the caller decides WHAT (the seeded fields nobody gave a figure for).
   */
  reseedRegion?: (region: keyof typeof REGIONS) => { changes: Change[]; note: string } | null;
}

export interface InterviewStep {
  /** Stable id. For a `field` step it is also the stored key the answer fills. */
  id: string;
  /**
   * What Rodge asks. A function when the wording depends on what is already known — the
   * split quotes the total back, and the tariff names the market and the figure it is
   * about to use.
   */
  ask: string | ((ctx: AskContext) => string);
  /**
   * A second wording, for when the first one did not land.
   *
   * Repeating a question verbatim is the single most common way this interview stalled:
   * the parser returned "unclear", the same sentence came back, and the person said the
   * same thing again. A rephrase that adds the units or an example is what breaks that
   * loop, and it is per-step because the useful hint differs by question.
   */
  retry?: string | ((ctx: AskContext) => string);
  /**
   * What the step does with an answer.
   *
   *   'field'    fills the one stored field named by `id`. The default.
   *   'capture'  holds a figure in interview state for a later step, writing nothing to
   *              the model. The total IT load is this: it is the number a person actually
   *              knows, and no field stores it — the engine holds the two halves and
   *              derives the total from them.
   *   'split'    reads a captured figure and writes several fields at once.
   *   'offer'    Rodge already has a figure and says which one it will use. An answer
   *              overrides it; accepting leaves it alone.
   */
  kind?: 'field' | 'capture' | 'split' | 'offer';
}

/**
 * Turns a spoken answer into a change to one named field.
 *
 * Injected rather than imported, so this module never reaches into the field registry.
 * `voice.ts` supplies `changeFor` against its own `SETTABLE`.
 */
export type Convert = (key: string, said: string) => Change | null;

/**
 * Reads a number out of a spoken phrase, words included.
 *
 * Also injected, and for the same reason: `parseSpokenNumber` lives in `voice.ts` and
 * importing it here would restore the cycle the note above describes.
 */
export type ParseNumber = (said: string) => number | null;

/**
 * The questions, in the order a project is decided rather than the order the stages run.
 *
 * Region first because it moves the cost index, the tariff, the grid intensity, the tax
 * rate and the climate at once — answering it later would mean re-deriving everything
 * already given.
 *
 * THEN THE TOTAL, THEN THE SPLIT, which is the change this order exists for. It used to
 * ask for the liquid load and the air load as two independent absolutes, which is not how
 * anybody holds a project in their head: you know you are building thirty megawatts and
 * then you decide how much of it is liquid. Asking for the halves made the person do the
 * arithmetic, gave nothing to reconcile the two against, and left no moment at which the
 * overlap between them could be raised at all.
 *
 * Money last, because a rate and a gearing mean nothing until there is something to apply
 * them to.
 */
const QUESTIONS: readonly InterviewStep[] = Object.freeze([
  {
    id: 'region',
    ask: 'In which city is the data centre built?',
    // The cities are not read out unless asked for (owner, 2026-10-18): "which cities"
    // lists them, in answerFor.
    retry: 'The city, or the nearest one I know. Say "which cities" for the list.',
  },
  {
    /*
     * The design ambient, asked plainly and second, because it belongs to the site. No
     * figure is volunteered (owner, 2026-10-18): the published design day for the city is
     * already on the case from the region, and stays if the question is skipped. A figure
     * given here is the dry-bulb the chillers are sized to; the engine shifts the site's
     * whole climate profile by its difference from the published 0.4% value, so it is the
     * design day that is asked for, not an average maximum.
     */
    id: 'designDryBulbC',
    ask: 'What is the maximum ambient temperature the cooling is designed for, in degrees Celsius?',
    retry: 'The design ambient dry-bulb in degrees Celsius, the hottest condition the chillers are sized for. Or say "skip" to keep the published design day for the city.',
  },
  {
    id: 'totalItLoadKw',
    kind: 'capture',
    ask: 'How much IT capacity, all in?',
    retry: 'Just the total critical load — say it in megawatts or kilowatts, whichever you think in.',
  },
  /*
   * Then the two cooling methods, each as a share of that total, in the order the owner set
   * them out: direct-to-chip first, air second. Air means the racks that need air to be
   * cooled, not the air plant; the engine adds the liquid racks' own residual to the air
   * side itself. The two shares normally sum to the total. Air stated beyond the air racks
   * is read as spare air delivery for a ramp, bought as fan walls and nothing else: the
   * chillers are struck on the IT heat and never see it. Air stated short of the air racks
   * leaves load on neither path, and is asked again rather than written.
   */
  {
    id: 'dlcSharePct',
    kind: 'capture',
    ask: (ctx) => {
      const total = capturedTotal(ctx.state);
      const size = total ? ` of the ${formatLoad(total)}` : '';
      // Re-asked after the total changed: the old share is offered, never assumed.
      const before = capturedShare(ctx.state, 'dlcSharePct');
      if (before !== null && !ctx.state.answered.includes('dlcSharePct')) {
        return `How much${size} is on liquid cooling now? Last time it was ${spokenPct(before)} percent; say "keep" for the same share, or give me another.`;
      }
      return `How much${size} is on liquid cooling? A percentage, or the load itself.`;
    },
    retry:
      'The liquid-cooled racks, as a share of the total — "seventy percent", or "twenty one megawatts", or "none" if every rack is on air.',
  },
  {
    id: 'airSharePct',
    kind: 'split',
    ask: (ctx) => {
      const total = capturedTotal(ctx.state);
      const dlc = capturedShare(ctx.state, 'dlcSharePct');
      const size = total ? ` of the ${formatLoad(total)}` : '';
      const rest = dlc !== null ? ` The rest is ${spokenPct(100 - dlc)} percent; say more than that if you want spare air delivery for a ramp.` : '';
      return `And how much${size} is air-cooled?${rest}`;
    },
    retry:
      'The air-cooled racks, as a share of the total — "thirty percent", or "the rest", or a load in megawatts.',
  },
  /*
   * The electrical side, offered rather than asked cold.
   *
   * The populator writes a redundancy for the tier and the reference UPS and switchgear
   * figures, and said nothing about any of them; the person building a hall by voice was
   * never told what electrical case they had, and could not change it without a form.
   * Each is an offer: the figure Rodge holds is said with its basis, "keep" leaves it, a
   * figure or an arrangement replaces it.
   */
  {
    id: 'electricalRedundancy',
    kind: 'offer',
    ask: (ctx) => {
      const held = ctx.inputs?.technical.electricalRedundancy;
      return held
        ? `On the electrical side I have ${held}, which is what the tier needs. Keep it, or give me another arrangement — two N, two N plus one, four N over three.`
        : 'What is the electrical redundancy — N plus one, two N, four N over three?';
    },
    /*
     * By number on the second go. Roger's "four N over three" reached the grammar as
     * "for n over 3" and, on another day, as something it could not read at all; a
     * digit is the one thing every recogniser transcribes the same way.
     */
    retry:
      'By number, then: one for N plus one, two for two N, three for two N plus one, four for four N over three, five for two times N plus one. Or "keep".',
  },
  {
    id: 'upsEfficiencyPct',
    kind: 'offer',
    ask: (ctx) => {
      const ups = ctx.inputs?.technical.upsEfficiencyPct;
      const loss = ctx.inputs?.technical.switchgearLossPct;
      return ups && ups > 0
        ? `For losses I will use ${spokenPct(ups)} percent UPS efficiency${loss && loss > 0 ? ` and ${spokenPct(loss)} percent switchgear and distribution loss` : ''}, our estimates. Keep them, or give me the UPS efficiency.`
        : 'What UPS efficiency should I use, as a percentage?';
    },
    retry: 'The UPS efficiency at design load, as a percentage — or "keep" for the estimate.',
  },
  {
    id: 'horizonYears',
    // Short, because it is spoken; the construction and IDC point is said with the answer.
    ask: 'What is the project horizon, in years from contract closing?',
    retry: 'The project horizon in years, counted from contract closing with construction included, for example twenty or twenty five.',
  },
  {
    id: 'priceUsdPerKwMonth',
    ask: 'What is the lease rate, in US dollars per kW per month? Or give the target yield on cost, as a percentage.',
    retry: 'Either the lease rate in US dollars per kW per month, for example one hundred and sixty five dollars, or the target yield on cost as a percentage, for example twelve percent.',
  },
  /*
   * The three answers without which the case earns nothing.
   *
   * Driving the interview end to end in a browser built a ten-megawatt hall whose cover
   * ratio Rodge then quoted as minus a third, because occupancy, utilisation and the lease
   * term were never asked and the populator, rightly, will not invent them. A price with
   * no occupancy is revenue of nought, and a figure quoted off that is a confident wrong
   * answer. They are the person's decisions, so they are asked plainly.
   */
  {
    id: 'targetOccupancyPct',
    kind: 'offer',
    ask: (ctx) => {
      const held = ctx.inputs?.commercial.targetOccupancyPct;
      return held && held > 0
        ? `For occupancy I have ${spokenPct(held)} percent once it has leased up, our estimate. Keep it, or give me yours.`
        : 'How full will it be once it has leased up? A percentage of the capacity.';
    },
    retry: 'The stabilised occupancy, as a share of the hall — ninety, a hundred. Or "keep".',
  },
  {
    id: 'leaseTermYears',
    ask: 'What is the lease term, in years from each phase going live? Say zero for a rolling book with no expiry.',
    retry: 'The lease term in years. Zero is a real answer and means a rolling book with no expiry.',
  },
  {
    id: 'itUtilisationPct',
    kind: 'offer',
    ask: (ctx) => {
      const held = ctx.inputs?.technical.itUtilisationPct;
      return held && held > 0
        ? `For the energy bill I have the racks running at ${spokenPct(held)} percent of their rated load on average, our estimate. Keep it, or give me yours.`
        : 'How hard do the racks run on average, as a share of their rated load? It sets the energy bill.';
    },
    retry: 'Average IT utilisation, as a percentage of the connected load. Or "keep".',
  },
  {
    id: 'tariffUsdPerKwh',
    kind: 'offer',
    ask: (ctx) => {
      const offer = tariffOffer(ctx.inputs);
      if (!offer) return 'What is the power tariff, in dollars per kilowatt hour?';
      return (
        `Power in ${offer.region} — I will use ${offer.cents} cents a kilowatt hour. ` +
        `That is ${offer.basis}, so say a number if you have a better one.`
      );
    },
    retry: 'Dollars per kilowatt hour — or say "keep" and I will use the estimate.',
  },
  {
    id: 'gearingPct',
    /*
     * The word "gearing" is gone from the question and kept in the reword.
     *
     * It is the right term and the wrong opening: somebody who knows it loses nothing by
     * being asked plainly, and somebody who does not was being asked to supply a number
     * for a word they would have to look up. The reword names it, so a person who DOES
     * think in the term still meets it on the second pass.
     */
    ask: 'How much of the build will you fund with debt rather than your own cash? A percentage.',
    retry:
      'The share of the total cost coming from the loan — sixty, seventy. Lenders call it ' +
      'gearing, or loan to cost.',
  },
  { id: 'interestRatePct', ask: 'At what rate?', retry: 'The interest rate, as a percentage.' },
  { id: 'debtTenorYears', ask: 'Over how many years?', retry: 'The debt tenor, in years.' },
  { id: 'taxRatePct', ask: 'And tax?', retry: 'The corporate tax rate, as a percentage.' },
  /*
   * The exit, last. It used to be left to the closing line — "one thing still stops it:
   * the exit year, you can give it to me now" — and a year said then had no open question
   * to land in, so it fell to the help text, and the help text came back for every
   * attempt. Roger: "he enters into a loop of explanatory steps about the platform help."
   * A question nobody can answer in the grammar is a trap; it is asked properly now.
   */
  {
    id: 'exitYear',
    ask: 'Last one: what is the exit year? It is counted in years from the first phase going live, the start of the first lease, not from contract closing. The terminal value is taken at the end of that year, for example ten or fifteen. Say "hold" for no exit within the horizon.',
    retry:
      'The exit year, for example ten or fifteen, not a calendar year. Or "hold" for no exit and no terminal value within the horizon.',
  },
]);

/** Every region's label, read as a list: "Dubai, Riyadh, ... and Dublin". */
export function listOfCities(): string {
  const labels = Object.values(REGIONS).map((r) => r.label);
  return `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}`;
}

/** The facility a split describes, in words: hybrid only when there is a split. */
function facilityWords(facility: CoolingKey): string {
  if (facility === 'none') return 'an air-cooled facility, because every rack is on air';
  if (facility === 'liquid-dlc') return 'a liquid-cooled facility, because every rack is on liquid cooling';
  return 'hybrid, air and liquid racks together, so the plant is priced at that split';
}

/** What a horizon means for this case, said once it is given. */
export function horizonNote(years: number, inputs: ModelInputs | null): string {
  const months = inputs?.technical.constructionMonths ?? 0;
  const operating =
    months > 0
      ? ` With a ${months}-month build, that is about ${Math.max(0, years - Math.ceil(months / 12))} years of operation.`
      : ' The years of operation are the horizon less the construction period.';
  return `The horizon includes construction, because it is counted from contract closing.${operating} Interest during construction depends on the construction period, not the horizon.`;
}

/**
 * The exit read back: the year as given, from first go-live, and where it lands in the
 * model, which counts from contract closing. Placed by the engine's own derivation.
 */
function exitSpoken(years: number, inputs: ModelInputs | null): string {
  if (!inputs) return `the exit year to ${years} years from first go-live, where the terminal value is taken`;
  const model = exitModelYearUncapped({ technical: inputs.technical, finance: { ...inputs.finance, exitYear: years } });
  return `the exit year to ${years} years from first go-live, model year ${model}, where the terminal value is taken`;
}

/** The arrangements by number, for when no recogniser form of the name gets through. */
const NUMBERED_ARRANGEMENTS: Readonly<Record<number, string>> = Object.freeze({
  1: 'N+1',
  2: '2N',
  3: '2N+1',
  4: '4N/3',
  5: '2(N+1)',
  6: '3N/2',
  7: 'N+2',
  8: 'N',
  9: '5N/4',
  10: '6N/5',
});

/** "Hold", in the ways it is said: no sale within the horizon. */
const HOLDS = /\b(hold|no exit|no sale|never|not selling|don'?t sell|do not sell|to the end|run it out|no)\b/i;

/** The script: a question and the field it fills. Order is the order above. */
export const INTERVIEW: readonly InterviewStep[] = QUESTIONS;

/**
 * What each question is called when somebody asks to go back to it.
 *
 * "Go back to the total", "change the region", "the air share is wrong": the person names
 * the question in their own words, and these are the words. Field steps also answer to
 * the phrases the setting grammar knows for their field; the caller supplies those, so
 * this list only has to carry what the grammar does not — the three capture steps, which
 * fill no field, and the plain names people use for a section ("the money", "cooling").
 *
 * Longest match wins in `stepNamedIn`, so "interest rate" is the rate and not the price,
 * and "electrical side" is the arrangement and not something else with "side" in it.
 */
export const STEP_NAMES: Readonly<Record<string, readonly string[]>> = Object.freeze({
  region: ['region', 'where', 'location', 'city', 'site', 'market', 'the first question', 'first question'],
  designDryBulbC: ['ambient', 'ambient temperature', 'design temperature', 'maximum temperature', 'design day', 'design ambient', 'temperature'],
  totalItLoadKw: ['total', 'it load', 'it capacity', 'capacity', 'size', 'the load', 'load', 'megawatts', 'how big'],
  dlcSharePct: ['dlc', 'direct to chip', 'direct-to-chip', 'liquid', 'liquid share', 'dlc share', 'split', 'cooling', 'cooling split'],
  airSharePct: ['air', 'air share', 'air cooled', 'air-cooled', 'air side'],
  electricalRedundancy: ['electrical', 'electrical side', 'electrical arrangement', 'arrangement', 'redundancy', 'topology'],
  upsEfficiencyPct: ['ups', 'ups efficiency', 'losses', 'efficiency'],
  horizonYears: ['horizon', 'model horizon', 'how many years', 'years to run'],
  priceUsdPerKwMonth: ['price', 'pricing', 'revenue', 'colocation rate', 'per kilowatt per month', 'rent', 'lease rate', 'yield on cost', 'yoc'],
  targetOccupancyPct: ['occupancy', 'how full', 'lease up', 'lease-up'],
  leaseTermYears: ['lease', 'lease term', 'leases', 'contract', 'contract term'],
  itUtilisationPct: ['utilisation', 'utilization', 'how hard the racks run'],
  tariffUsdPerKwh: ['tariff', 'power tariff', 'power price', 'energy cost', 'electricity', 'electricity price', 'power cost'],
  gearingPct: ['gearing', 'debt', 'loan', 'funding', 'money', 'finance', 'financing', 'leverage', 'loan to cost'],
  interestRatePct: ['interest', 'interest rate', 'the rate', 'rate'],
  debtTenorYears: ['tenor', 'debt tenor', 'term of the loan', 'loan term'],
  taxRatePct: ['tax', 'tax rate', 'corporate tax'],
  exitYear: ['exit', 'exit year', 'sale', 'sale year', 'when we sell', 'the hold'],
});

/** How each question is referred to when Rodge says he is going back to it. */
export const STEP_LABELS: Readonly<Record<string, string>> = Object.freeze({
  region: 'the region',
  designDryBulbC: 'the design ambient temperature',
  totalItLoadKw: 'the total IT load',
  dlcSharePct: 'the liquid cooling share',
  airSharePct: 'the air share',
  electricalRedundancy: 'the electrical side',
  upsEfficiencyPct: 'the UPS efficiency',
  horizonYears: 'the horizon',
  priceUsdPerKwMonth: 'the lease rate or yield on cost',
  targetOccupancyPct: 'the occupancy',
  leaseTermYears: 'the lease term',
  itUtilisationPct: 'the utilisation',
  tariffUsdPerKwh: 'the power tariff',
  gearingPct: 'the gearing',
  interestRatePct: 'the interest rate',
  debtTenorYears: 'the tenor',
  taxRatePct: 'the tax rate',
  exitYear: 'the exit year',
});

/**
 * The question named in a sentence, or null.
 *
 * `extra` supplies further names per step — the setting grammar's phrases for a field
 * step — so the two vocabularies count equally without this module importing the field
 * registry. Hyphens are opened out so "direct-to-chip" reads as its spoken form.
 */
export function stepNamedIn(said: string, extra: (id: string) => readonly string[] = () => []): InterviewStep | null {
  const text = said.toLowerCase().replace(/[-/]/g, ' ').replace(/\s+/g, ' ');
  let best: InterviewStep | null = null;
  let bestLength = 0;
  for (const step of INTERVIEW) {
    for (const raw of [...(STEP_NAMES[step.id] ?? []), ...extra(step.id)]) {
      const name = raw.toLowerCase().replace(/[-/]/g, ' ');
      const bounded = new RegExp(`(^|[^a-z0-9])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z0-9])`);
      if (name.length > bestLength && bounded.test(text)) {
        best = step;
        bestLength = name.length;
      }
    }
  }
  return best;
}

/**
 * The questions a corrected answer re-opens along with its own.
 *
 * The shares were chosen against the total: eighty percent of thirty megawatts is not a
 * decision about forty, so a new total re-asks both shares, with the old share offered.
 * The air share follows the direct-to-chip share for the same reason. Every other
 * question stands alone — a new tenor changes nothing else that was asked.
 */
export const DEPENDANTS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  totalItLoadKw: ['dlcSharePct', 'airSharePct'],
  dlcSharePct: ['airSharePct'],
});

/**
 * Every question, in the order it is asked.
 *
 * Exported so the opening narration can be keyed to it (src/agent/opening.ts): one beat
 * per question, and a test that fails if the two lists drift. `FIELD_STEPS` below is a
 * subset — it drops the load and the two shares, which do not fill a stored field directly
 * — so it is the wrong list to narrate against and gave three beats no question.
 */
export const QUESTION_IDS: readonly string[] = QUESTIONS.map((q) => q.id);

/** Steps that fill a stored field directly, which is what the registry test checks. */
export const FIELD_STEPS: readonly InterviewStep[] = QUESTIONS.filter(
  (q) => (q.kind ?? 'field') === 'field' || q.kind === 'offer',
);

export interface InterviewState {
  /** True while Rodge is driving the questions. */
  active: boolean;
  /** Step ids already answered in this run, in the order they were answered. */
  answered: readonly string[];
  /**
   * Figures held for a later step rather than written to the model.
   *
   * Only the total IT load uses this today. It is kept because the split needs it and
   * because quoting it back ("how much of the thirty megawatts") is what makes the next
   * question answerable without the person re-stating what they just said.
   */
  captured: Readonly<Record<string, number>>;
  /**
   * Consecutive failures to read an answer to the CURRENT question.
   *
   * Reset on every step change. It exists so that the second attempt is worded
   * differently and the third offers a way out, instead of the same sentence arriving
   * forever — which is what "he is stalling a lot" actually was.
   */
  attempts: number;
  /**
   * Answered steps where the person took Rodge's estimate rather than giving a figure.
   *
   * The difference matters when the region changes afterwards: a tariff somebody kept
   * was Abu Dhabi's estimate, and keeping it for Riyadh would be nobody's decision. A
   * figure somebody gave stands whatever the region does.
   */
  kept: readonly string[];
  /**
   * True once a question has been re-opened after the interview had finished.
   *
   * While the interview runs, an answer is applied as soon as it is read, because there
   * is nothing yet to overwrite and the read-back is the check. After it has finished
   * the case is live, and a correction is a dictated change like any other: read back
   * and applied on a "yes".
   */
  confirm: boolean;
  /** The corrected answer waiting on that "yes", in confirm mode. Nothing is written while it is set. */
  held: HeldAnswer | null;
}

/** An interview answer read but not applied, waiting on confirmation. */
export interface HeldAnswer {
  stepId: string;
  changes: readonly Change[];
  /** The read-back, without its question mark. */
  spoken: string;
  note?: string;
}

export const idleInterview = (): InterviewState => ({
  active: false,
  answered: [],
  captured: {},
  attempts: 0,
  kept: [],
  confirm: false,
  held: null,
});

export const beginInterview = (): InterviewState => ({
  active: true,
  answered: [],
  captured: {},
  attempts: 0,
  kept: [],
  confirm: false,
  held: null,
});

/**
 * The question to ask now, or null when there are none left.
 *
 * Driven by what has been answered IN THIS RUN rather than by what the model currently
 * holds. That is deliberate: every field already has a value, because an empty model is
 * full of defaults and zeroes, so "is it set" cannot distinguish a figure somebody chose
 * from one nobody has looked at. Asking the question is what makes the answer the user's.
 */
export function currentStep(state: InterviewState): InterviewStep | null {
  if (!state.active) return null;
  return INTERVIEW.find((step) => !state.answered.includes(step.id)) ?? null;
}

/** The wording to use now: the question, or its rephrase once the first one missed. */
export function askFor(step: InterviewStep, ctx: AskContext): string {
  const base = typeof step.ask === 'function' ? step.ask(ctx) : step.ask;
  if (ctx.state.attempts < 1) return base;
  const retry = typeof step.retry === 'function' ? step.retry(ctx) : step.retry;
  const reworded = retry ?? base;
  // By the third go, say plainly that it can be left — a question with no exit is a trap.
  return ctx.state.attempts >= 2
    ? `${reworded} Or say "skip" and I will leave it for you to set.`
    : reworded;
}

/** How far through, for the screen. Both numbers, never a bare percentage. */
export function interviewProgress(state: InterviewState): { done: number; total: number } {
  return { done: state.answered.length, total: INTERVIEW.length };
}

/**
 * Mark a step answered and move on, clearing the attempt count for the next question.
 * `accepted` records that the person took the offered estimate rather than giving a figure.
 */
export function recordAnswer(state: InterviewState, stepId: string, accepted = false): InterviewState {
  if (state.answered.includes(stepId)) return state;
  const answered = [...state.answered, stepId];
  return {
    ...state,
    answered,
    attempts: 0,
    active: answered.length < INTERVIEW.length,
    kept: accepted ? [...state.kept, stepId] : state.kept,
    held: null,
  };
}

/**
 * Re-open a question so it can be answered again, together with the questions that
 * depended on it.
 *
 * The step and its dependants leave the answered list, so `currentStep` returns to it,
 * and once it is answered again the next unanswered step is the one the interview was
 * on before — the order of the script does the resuming. Captured figures are kept: the
 * old share is what the re-asked question offers. Re-opening a finished interview puts it
 * into confirm mode, because by then the case is live.
 */
export function revisitStep(state: InterviewState, stepId: string): InterviewState {
  const reopened = new Set([stepId, ...(DEPENDANTS[stepId] ?? [])]);
  return {
    ...state,
    active: true,
    answered: state.answered.filter((id) => !reopened.has(id)),
    kept: state.kept.filter((id) => !reopened.has(id)),
    attempts: 0,
    confirm: state.confirm || !state.active,
    held: null,
  };
}

/** The question most recently answered, which is what a bare "go back" means. Null when none. */
export function previousStep(state: InterviewState): InterviewStep | null {
  const id = state.answered[state.answered.length - 1];
  return id ? (INTERVIEW.find((s) => s.id === id) ?? null) : null;
}

/** Hold a corrected answer for a "yes". */
export const holdAnswer = (state: InterviewState, held: HeldAnswer): InterviewState => ({ ...state, held });

/** Drop a held answer; the question stays open. */
export const dropHeld = (state: InterviewState): InterviewState => ({ ...state, held: null });

/** Note that the current question was not understood, without storing anything. */
export const noteAttempt = (state: InterviewState): InterviewState => ({
  ...state,
  attempts: state.attempts + 1,
});

/** Hold a figure for a later step. */
export const captureValue = (
  state: InterviewState,
  key: string,
  value: number,
): InterviewState => ({ ...state, captured: { ...state.captured, [key]: value } });

/** Stop asking, leaving whatever has been answered in place. */
export const abandonInterview = (state: InterviewState): InterviewState => ({
  ...state,
  active: false,
});

/**
 * Declining to answer, as opposed to answering badly.
 *
 * These are matched BEFORE any attempt to read a number, and that order is the whole
 * point. "Skip that one" contains the word "one", and `parseSpokenNumber` reads it as 1 —
 * so without this guard, declining to give a power tariff set it to one dollar per
 * kilowatt hour and moved on. That is the sentinel defect this repository has already paid
 * for twice, arriving through a new door: a number that nobody chose, stored as though
 * somebody had.
 */
const DECLINES =
  /\b(skip|pass|next|leave it|leave that|not sure|no idea|don'?t know|do not know|dunno|later|move on|whatever you think|you decide|unsure)\b/i;

/**
 * Accepting a figure Rodge offered, which is not the same as declining to give one.
 *
 * On an `offer` step the model already holds a number and Rodge has just said which one.
 * "Keep" and "that is fine" accept it; they are an answer, not a refusal, and the
 * difference matters because a refusal is remembered as never answered.
 */
const ACCEPTS = /\b(keep|keep it|that'?s fine|thats fine|fine|use that|go with that|ok|okay|yes|yep|sure|agreed)\b/i;

export type AnswerOutcome =
  /** One or more values were heard. `note` is said after the read-back when present. */
  | {
      kind: 'change';
      changes: readonly Change[];
      note?: string;
      /**
       * Asked before the change is applied, when the answer is valid but unusual enough
       * that a slip is likelier than intent. The answer is held for a yes, as a correction
       * to a live case is.
       */
      confirm?: string;
    }
  /** A figure to hold for a later step. Nothing is written to the model. */
  | { kind: 'capture'; key: string; value: number; spoken: string }
  /** Rodge's own offered figure was accepted. Nothing to write; it is already there. */
  | { kind: 'accept'; spoken: string }
  /** The user declined. Move on, and remember it was never answered. */
  | { kind: 'skip' }
  /** Nothing usable. Ask again rather than storing anything. `why` is said first when the answer was read but cannot stand. */
  | { kind: 'unclear'; why?: string };

/**
 * Turn what was said into the change this step is waiting for.
 *
 * Five outcomes rather than two, because "I don't know", "keep that one", a total to hold
 * and a split to write are different events and treating any two alike gets one of them
 * wrong. A decline moves on with the field as it was; anything merely unusable is asked
 * again, reworded. Neither ever stores a number.
 */
export function answerFor(
  step: InterviewStep,
  said: string,
  convert: Convert,
  parseNumber: ParseNumber,
  ctx: AskContext,
): AnswerOutcome {
  const kind = step.kind ?? 'field';

  // An offer is accepted before it is declined, because "fine" and "ok" read as neither a
  // number nor a refusal and would otherwise loop.
  if (kind === 'offer' && ACCEPTS.test(said) && !DECLINES.test(said)) {
    return { kind: 'accept', spoken: acceptedLine(step, ctx) };
  }

  if (DECLINES.test(said)) return { kind: 'skip' };

  if (step.id === 'region') {
    // The list, only when asked for.
    if (/\b(which|what)\b[^.]*\b(cities|regions|places|options)\b|\blist\b/i.test(said)) {
      return { kind: 'unclear', why: `The cities I know are ${listOfCities()}.` };
    }
    const key = matchRegionName(said);
    if (!key) return { kind: 'unclear' };
    const region: Change = { section: 'technical', key: 'region', value: key, spoken: `the region to ${REGIONS[key].label}` };
    // Given again after the split filled the case: the regional estimates follow it.
    const reseeded = ctx.state.answered.includes('airSharePct') ? (ctx.reseedRegion?.(key) ?? null) : null;
    return {
      kind: 'change',
      changes: reseeded ? [region, ...reseeded.changes] : [region],
      note: reseeded?.note,
    };
  }

  if (kind === 'capture' && step.id === 'dlcSharePct') {
    /*
     * The direct-to-chip share, held for the air step. A percentage, or a load that is
     * turned into one against the held total. With no total held, a load is held as a
     * load and the air step takes a load too; a share of nothing is not a quantity.
     */
    const total = capturedTotal(ctx.state);
    const asLoad = convert('dlcLoadKw', said);
    const stated = /\b(kw|kilowatts?|mw|megawatts?)\b/i.test(said) && asLoad && typeof asLoad.value === 'number' && asLoad.value >= 0 ? asLoad.value : null;
    // "Keep" after a re-opened total: the share offered in the question, against the new total.
    const before = capturedShare(ctx.state, 'dlcSharePct');
    if (before !== null && total !== null && ACCEPTS.test(said) && !DECLINES.test(said) && stated === null && parseNumber(said) === null) {
      return {
        kind: 'capture',
        key: step.id,
        value: before,
        spoken: `${spokenPct(before)} percent on liquid cooling, ${formatLoad(Math.round(total * (before / 100)))}`,
      };
    }
    if (total === null) {
      if (stated === null) return { kind: 'unclear' };
      return { kind: 'capture', key: 'dlcLoadKw', value: stated, spoken: `${formatLoad(stated)} on liquid cooling` };
    }
    const share = stated !== null ? (stated / total) * 100 : parseShare(said, parseNumber);
    if (share === null) return { kind: 'unclear' };
    if (share > 100) {
      return { kind: 'unclear', why: `${formatLoad(total * (share / 100))} on liquid cooling is more than the ${formatLoad(total)} in total.` };
    }
    return {
      kind: 'capture',
      key: step.id,
      value: Number(share.toFixed(1)),
      spoken: `${spokenPct(Number(share.toFixed(1)))} percent on liquid cooling, ${formatLoad(Math.round(total * (share / 100)))}`,
    };
  }

  if (kind === 'capture') {
    /*
     * Parsed through the liquid load's own converter, not a second number parser.
     *
     * The total is a load in the same units as the halves — "thirty megawatts" has to
     * become 30,000 — and `changeFor` already knows that conversion and is tested on it.
     * Borrowing it and keeping only the number means there is one place that decides what
     * a spoken load means, which is the rule this file is built around.
     */
    const parsed = convert('dlcLoadKw', said);
    if (!parsed || typeof parsed.value !== 'number' || !(parsed.value > 0)) {
      return { kind: 'unclear' };
    }
    return {
      kind: 'capture',
      key: step.id,
      value: parsed.value,
      spoken: `${formatLoad(parsed.value)} in total`,
    };
  }

  if (kind === 'split') {
    const total = capturedTotal(ctx.state);
    const dlcShare = capturedShare(ctx.state, 'dlcSharePct');
    const asLoad = convert('airLoadKw', said);
    const statedLoad = /\b(kw|kilowatts?|mw|megawatts?)\b/i.test(said) && asLoad && typeof asLoad.value === 'number' && asLoad.value >= 0 ? asLoad.value : null;

    let liquid: number;
    let air: number;
    let overlapKw = 0;
    let ramp: { liquidPct: number; airPct: number; itKw: number } | null = null;
    if (total === null) {
      // No total to share. Both answers were loads, or nothing was held: write the two
      // loads outright rather than invent a denominator.
      const heldDlc = ctx.state.captured.dlcLoadKw;
      if (statedLoad === null || typeof heldDlc !== 'number') return { kind: 'unclear' };
      liquid = Math.round(heldDlc);
      air = Math.round(statedLoad);
    } else {
      const d = dlcShare ?? 0;
      // "Keep" on a re-asked air share means the rest, which is what the question offers.
      const rest =
        /\b(the rest|the remainder|remainder|what'?s left|whatever is left|the balance)\b/i.test(said) ||
        (ACCEPTS.test(said) && !DECLINES.test(said) && statedLoad === null && parseNumber(said) === null);
      const share = rest ? 100 - d : statedLoad !== null ? (statedLoad / total) * 100 : parseShare(said, parseNumber);
      if (share === null) return { kind: 'unclear' };
      const gap = 100 - d - share;
      if (gap > 0.5) {
        return {
          kind: 'unclear',
          why: `${spokenPct(d)} percent on liquid cooling and ${spokenPct(Number(share.toFixed(1)))} percent on air leaves ${formatLoad(Math.round(total * (gap / 100)))} on neither. Say the air share again, or "the rest".`,
        };
      }
      liquid = Math.round(total * (d / 100));
      air = Math.round(total) - liquid;
      overlapKw = Math.round(total * (Math.max(0, -gap) / 100));
      ramp = { liquidPct: d, airPct: Number(share.toFixed(1)), itKw: Math.round(total) };
    }
    const dlc = convert('dlcLoadKw', `${liquid} kilowatts`);
    const airChange = convert('airLoadKw', `${air} kilowatts`);
    if (!dlc || !airChange) return { kind: 'unclear' };
    const totalKw = liquid + air;
    const share = totalKw > 0 ? (liquid / totalKw) * 100 : 0;

    /*
     * The cooling capacities, from the HEATS, with any overlap on the air side only.
     *
     * Liquid delivery covers the liquid heat exactly. Air delivery covers the air racks
     * plus the liquid racks' own residual, plus whatever air the person stated beyond the
     * air racks: that overlap is spare fan-wall capacity for a ramp, and `coolingDelivery`
     * charges it as delivery plant and never as heat rejection. The chillers are struck
     * on the IT heat, so a hall stated at 80% liquid and 40% air buys 20% of spare air
     * handling and not one extra ton of chiller.
     *
     * No capture rate means the heat split is UNKNOWN, not zero. This read `?? 0`, which
     * put the whole load on air and wrote 0/100 — a confident wrong answer, reachable
     * whenever `respond` has no inputs yet. Unknown writes no capacity at all and the note
     * stops claiming a sizing it did not do; the loads still land, and the capacities stay
     * at whatever the case already holds for the Architecture stage to settle.
     */
    const capture = ctx.capturePct;
    const liquidHeat = capture === undefined ? 0 : liquid * (capture / 100);
    const residualKw = capture === undefined ? 0 : liquid - liquidHeat;
    const airHeat = residualKw + air;
    const totalHeat = liquidHeat + airHeat;
    // The shares as stated, of the load: liquid as given, air as given including any spare.
    const statedLiquidPct = totalKw > 0 ? (liquid / totalKw) * 100 : 0;
    const statedAirPct = totalKw > 0 ? ((air + overlapKw) / totalKw) * 100 : 0;
    const heat = capture === undefined ? null : heatCapacityFromLoadShares(statedLiquidPct, statedAirPct, capture);
    const capacity: Change[] =
      heat !== null && totalHeat > 0
        ? [
            {
              section: 'technical',
              key: 'liquidCapacityPct',
              value: Number(heat.liquidCapacityPct.toFixed(1)),
              spoken: 'the liquid cooling capacity',
              quiet: true,
            },
            {
              section: 'technical',
              key: 'airCapacityPct',
              value: Number(heat.airCapacityPct.toFixed(1)),
              spoken: 'the air cooling capacity',
              quiet: true,
            },
          ]
        : [];

    /*
     * The technology that reads from the split. Hybrid prices, floors and waters the hall
     * at the heat share these two loads imply, which is the only technology for which a
     * split Rodge has just written is also what the hall is costed on; a fixed liquid
     * technology would price the air racks at liquid figures. Quiet, like the capacities,
     * because it is a consequence of the split rather than a figure the person gave — and
     * stated once in the note so it is not a silent write either.
     */
    /*
     * Hybrid only when there is a split. Every rack on air is an air-cooled facility and
     * every rack on liquid a liquid-cooled one (owner, 2026-10-16): the figures are the same
     * either way, but "hybrid" misdescribes the hall to whoever reads it, and an all-air
     * hybrid trips the liquid-fraction check. Hybrid means air racks and liquid racks
     * together; with either side empty there is no hybrid.
     */
    const facility: CoolingKey = share <= 0 ? 'none' : share >= 100 ? 'liquid-dlc' : 'hybrid';
    const technology: Change = {
      section: 'technical',
      key: 'coolingType',
      value: facility,
      spoken: 'the cooling technology',
      quiet: true,
    };

    /*
     * The mechanical rate, reseeded for the hybrid hall just described. Only when the
     * capacities were also struck — both rest on knowing the capture rate — and only
     * when the seeder was injected. Quiet, and the note quotes the figure once.
     */
    const seeded = capacity.length > 0 ? ctx.seedMechanicalRate?.(liquid, air) ?? null : null;
    const rate: Change[] =
      seeded !== null && Number.isFinite(seeded) && seeded > 0
        ? [
            {
              section: 'cost',
              key: 'mechanicalUsdPerMw',
              value: seeded,
              spoken: 'the mechanical plant rate',
              quiet: true,
            },
          ]
        : [];

    /*
     * The autonomous first run. With region, total and split known, the populator can
     * write the rest of the case — rack powers, redundancy for the tier, the cost basis,
     * the regional tariff and tax, the programme template — each labelled with its basis.
     * Applied first, so the split's own figures and the seeded rate land on top of it.
     */
    const populated = capacity.length > 0 ? ctx.populate?.(liquid, air) ?? null : null;
    const filled = populated?.changes ?? [];

    return {
      kind: 'change',
      changes: [...filled, dlc, airChange, technology, ...capacity, ...rate],
      note: splitNote(
        { share, sized: capacity.length > 0, residualKw, overlapKw, totalHeatKw: totalHeat, totalLoadKw: totalKw, facility, statedLiquidPct, statedAirPct, capturePct: capture ?? 0 },
        seeded,
        populated,
        ctx.documentsLine?.() ?? null,
      ),
      /*
       * Air beyond the air racks is allowed — spare fan walls for a ramp — but it is also
       * what the same share said twice sounds like. Roger's Kuwait City session answered
       * "70%" to the liquid share and "70%" to the air share, and bought 2.6 MW of fan walls
       * nobody had asked about. The question offers the over-provision, so it is not
       * refused; it is said back as the total it makes and held for a yes.
       */
      confirm:
        overlapKw > 0 && ramp !== null
          ? `The IT load stays at ${formatLoad(ramp.itKw)}. Liquid cooling is built for up to ${spokenPct(ramp.liquidPct)} percent of it and air for up to ${spokenPct(ramp.airPct)} percent, so ${formatLoad(overlapKw)} of air is spare capacity for the ramp, not extra load: any mix of the two, never more than the ${formatLoad(ramp.itKw)}. Is that what you meant? Say yes to keep it, or give me the air share again.`
          : undefined,
    };
  }

  if (step.id === 'exitYear') {
    if (HOLDS.test(said) && parseNumber(said) === null) {
      return { kind: 'change', changes: [{ section: 'finance', key: 'exitYear', value: 0, spoken: 'the exit year to hold, so no terminal value is taken within the horizon' }] };
    }
    const n = parseNumber(said);
    if (n === null) return { kind: 'unclear' };
    // A calendar year is not a year of operation, and storing 2035 would exit in year 2035.
    if (n >= 1900) {
      return { kind: 'unclear', why: `${n} is a calendar year. I need the exit year, for example ten or fifteen.` };
    }
    // "Twenty thirty five" sums to fifty-five in the number parser: not a year anyone runs to.
    if (n > 50) {
      return { kind: 'unclear', why: `${n} is past any horizon I run. I need the exit year, for example ten or fifteen.` };
    }
    if (n < 0 || !Number.isInteger(n)) return { kind: 'unclear' };
    return { kind: 'change', changes: [{ section: 'finance', key: 'exitYear', value: n, spoken: n === 0 ? 'the exit year to hold, so no terminal value is taken within the horizon' : exitSpoken(n, ctx.inputs) }] };
  }

  /*
   * The price, in either of the forms it is agreed in. A percentage, or the words "yield on
   * cost", is a target yield on cost: the engine derives the lease rate from it and the
   * capex. Anything else is a lease rate in US dollars per kW per month. The pricing basis
   * is written with the figure, because a rate entered while the case is priced on yield
   * would be silently ignored, and the other way round.
   */
  /*
   * The horizon, with what it means said back. It is counted from contract closing, so it
   * includes construction and the years of operation are fewer than the number given.
   * Interest during construction follows the construction period, not the horizon
   * (measured on the reference case: 25 against 20 years leaves IDC at $60.46M; 22 against
   * 30 months of build takes it to $71.43M).
   */
  if (step.id === 'horizonYears') {
    const change = convert(step.id, said);
    if (!change || typeof change.value !== 'number') return { kind: 'unclear' };
    return { kind: 'change', changes: [change], note: horizonNote(change.value, ctx.inputs) };
  }

  if (step.id === 'priceUsdPerKwMonth') {
    const onYield = /\b(yield|yoc)\b|%|\bper ?cent\b/i.test(said);
    if (onYield) {
      const pct = parseNumber(said);
      if (pct === null || !(pct > 0) || pct >= 100) return { kind: 'unclear' };
      return {
        kind: 'change',
        changes: [
          { section: 'commercial', key: 'pricingMode', value: 'yield', spoken: 'the pricing basis to yield on cost', quiet: true },
          { section: 'commercial', key: 'targetYieldOnCostPct', value: pct, spoken: `the target yield on cost to ${pct} percent` },
        ],
      };
    }
    const rate = convert(step.id, said);
    if (!rate) return { kind: 'unclear' };
    return {
      kind: 'change',
      changes: [{ section: 'commercial', key: 'pricingMode', value: 'price', spoken: 'the pricing basis to a lease rate', quiet: true }, rate],
    };
  }

  const change = convert(step.id, said);
  if (!change && step.id === 'electricalRedundancy') {
    // A bare number, after the numbered reword. Only a bare one: "for n over 3" has a
    // digit in it too, and reading that as number three would store the wrong arrangement.
    const bare = said.trim().toLowerCase().replace(/^(?:number|option|say)\s+/, '').replace(/[.!]+$/, '');
    const n = /^(\d|one|two|three|four|five|six|seven|eight)$/.test(bare) ? parseNumber(bare) : null;
    const key = n !== null ? NUMBERED_ARRANGEMENTS[n] : undefined;
    const numbered = key ? convert(step.id, key) : null;
    if (numbered) return { kind: 'change', changes: [numbered] };
  }
  return change ? { kind: 'change', changes: [change] } : { kind: 'unclear' };
}

/** What was kept, by step, for the read-back. */
function acceptedLine(step: InterviewStep, ctx: AskContext): string {
  if (step.id === 'tariffUsdPerKwh') {
    const offer = tariffOffer(ctx.inputs);
    if (!offer) return 'that one as it stands';
    // The usual case keeps its words; a tariff from the knowledge base or already on the case
    // is read back with the basis it actually has.
    return offer.basis.startsWith('our own estimate')
      ? `the power tariff at ${offer.cents} cents, our estimate rather than a published rate`
      : `the power tariff at ${offer.cents} cents, ${offer.basis}`;
  }
  if (step.id === 'electricalRedundancy') {
    const held = ctx.inputs?.technical.electricalRedundancy;
    return held ? `${held} on the electrical side` : 'the electrical arrangement as it stands';
  }
  if (step.id === 'upsEfficiencyPct') {
    const ups = ctx.inputs?.technical.upsEfficiencyPct;
    return ups ? `the UPS efficiency at ${spokenPct(ups)} percent, our estimate` : 'the losses as they stand';
  }
  if (step.id === 'targetOccupancyPct') {
    const held = ctx.inputs?.commercial.targetOccupancyPct;
    return held ? `the occupancy at ${spokenPct(held)} percent, our estimate` : 'the occupancy as it stands';
  }
  if (step.id === 'itUtilisationPct') {
    const held = ctx.inputs?.technical.itUtilisationPct;
    return held ? `the utilisation at ${spokenPct(held)} percent, our estimate` : 'the utilisation as it stands';
  }
  return 'that one as it stands';
}

/** A percentage as it is said: whole when whole, one decimal otherwise. */
function spokenPct(v: number): string {
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}

/**
 * What Rodge says after writing the two shares: what the air side carries, what any
 * overlap bought, and what the chillers are struck on.
 *
 * Air is the racks that need air; the liquid racks' own residual — power supplies, memory,
 * network, the ten to fifteen percent direct-to-chip leaves on air — is added to the air
 * side by the engine, and this says so, because a person who gave "twenty percent air" is
 * owed the news that the fan walls are sized for more than that. An overlap is read back
 * as the fan-wall capacity it is, and the rejection line is said every time there is a
 * liquid side, because the invariant it states is the one a reviewer asks about first.
 */
function splitNote(
  split: { share: number; sized: boolean; residualKw: number; overlapKw: number; totalHeatKw: number; totalLoadKw: number; facility: CoolingKey; statedLiquidPct: number; statedAirPct: number; capturePct: number },
  seededRate: number | null,
  populated: { written: number; estimates: number; fromKnowledge?: number } | null,
  documentsLine: string | null,
): string | undefined {
  /*
   * Said the way a person would say it: what was done, what it rests on, what would
   * improve it, then the next question. Each sentence is one fact. The phrases the tests
   * hold are kept word for word — "cooling technology to hybrid", "sized the cooling
   * plant to cover the heats exactly", "left the cooling plant capacities", "reseeds to …
   * million dollars a megawatt", "fan-wall capacity only", "chillers are struck on" —
   * because they are what a listener checks the case against, not decoration.
   */
  const parts: string[] = [];
  /*
   * Said in the shares the person gave, of the IT load. The heat behind them is named
   * once, with the capture rate it rests on, so the figure is grounded rather than
   * confusing (owner, 2026-10-18: "these so-called heat split figures" were being said
   * without where they came from).
   */
  const grounded =
    split.share > 0 && split.residualKw > 0
      ? ` At the ${spokenPct(split.capturePct)} percent capture rate of the liquid cooling, ${formatLoad(Math.round(split.residualKw))} of the liquid racks' heat still goes to air, and the plant is sized on that.`
      : '';
  parts.push(
    split.sized
      ? `I have set the cooling technology to ${facilityWords(split.facility)}, built for up to ${spokenPct(split.statedLiquidPct)} percent of the IT load on liquid and up to ${spokenPct(split.statedAirPct)} percent on air.${grounded}`
      : `I have set the cooling technology to ${facilityWords(split.facility)}, and left the cooling plant capacities where they are for now.`,
  );
  if (split.sized && split.overlapKw > 0) {
    parts.push(
      `The IT load stays at ${formatLoad(Math.round(split.totalLoadKw))}. The ${formatLoad(split.overlapKw)} of air you gave beyond the air racks is fan-wall capacity only, spare for the ramp: any mix of liquid and air, never more than the IT load.`,
    );
  }
  if (split.sized && split.share > 0) {
    parts.push(
      `The chillers are struck on the ${formatLoad(Math.round(split.totalHeatKw))} of IT heat and the electrical rooms, never on the overlap.`,
    );
  }
  if (seededRate !== null && Number.isFinite(seededRate) && seededRate > 0) {
    parts.push(
      `The mechanical plant rate reseeds to ${(seededRate / 1e6).toFixed(2)} million dollars a megawatt; you can change on the cost basis stage if you have a better figure.`,
    );
  }
  if (populated) {
    parts.push(
      `I have filled the rest of the case from the regional references — ${countWord(populated.written)} fields, ${countWord(populated.estimates)} of them estimates, each tagged with the document that would settle it.${
        populated.fromKnowledge ? ` ${countWord(populated.fromKnowledge).replace(/^./, (c) => c.toUpperCase())} of them came from your knowledge base instead, each cited to the entry it came from.` : ''
      }`,
    );
    if (documentsLine) parts.push(documentsLine);
  }
  return parts.join(' ');
}

/** Small counts as words, for a spoken line; larger ones as "many". */
function countWord(n: number): string {
  const words = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
    'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'];
  if (n <= 20) return words[n];
  const tens = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
  if (n < 100) return n % 10 === 0 ? tens[n / 10] : `${tens[Math.floor(n / 10)]}-${words[n % 10]}`;
  return 'many';
}

/**
 * A share of the total, from the several ways people say one.
 *
 * "Seventy percent", "70", "seventy thirty", "70/30", "all of it", "none" — all of these
 * arrived in testing and only the first two parsed. A split said as two numbers is read as
 * the liquid side first, which is the order the question asks them in.
 */
export function parseShare(said: string, parseNumber: ParseNumber): number | null {
  const text = said.toLowerCase();

  if (/\b(all of it|all liquid|everything|entirely liquid|all on liquid|hundred percent)\b/.test(text)) {
    return 100;
  }
  if (/\b(none|no liquid|all air|nothing on liquid|air only)\b/.test(text)) return 0;
  if (/\bhalf\b/.test(text)) return 50;

  // A split given as two numbers: "70/30", "70 30", "70 to 30". Speech recognition
  // transcribes spoken numbers as digits, so this is the form a dictated split arrives in.
  const pair = text.match(/(\d{1,3})\s*(?:\/|-|\s+to\s+|\s+)\s*(\d{1,3})/);
  if (pair) {
    const a = Number(pair[1]);
    const b = Number(pair[2]);
    if (a >= 0 && b >= 0 && Math.abs(a + b - 100) <= 1) return clampShare(a);
  }

  const n = parseNumber(text);
  if (n === null) return null;

  /*
   * A hundred that nobody said.
   *
   * `parseSpokenNumber` sums the number words it finds, so a split said in words —
   * "seventy thirty" — comes back as 100, and 100 here means every rack is on liquid. That
   * is the sentinel defect in its purest form: a figure nobody chose, written as though
   * somebody had, and one that would silently build the air plant at zero.
   *
   * So a bare 100 is only taken when the words actually say so. "All of it" and "a hundred
   * percent" are caught above; anything else reaching 100 by addition is refused, and the
   * reword asks for a single percentage instead. The digit form is unaffected, which is
   * what a dictated split is.
   */
  if (n === 100 && !/\b(100|hundred)\b/.test(text)) return null;

  return clampShare(n);
}

function clampShare(n: number): number | null {
  if (!Number.isFinite(n) || n < 0 || n > 100) return null;
  return n;
}

/** The total held by an earlier step, if one was given. */
export function capturedTotal(state: InterviewState): number | null {
  const v = state.captured.totalItLoadKw;
  return typeof v === 'number' && v > 0 ? v : null;
}

/** A share held by an earlier step, in percent, if one was given. */
export function capturedShare(state: InterviewState, key: string): number | null {
  const v = state.captured[key];
  return typeof v === 'number' && v >= 0 && v <= 100 ? v : null;
}

/** A load in the unit a person would say it in. */
function formatLoad(kw: number): string {
  return kw >= 1000
    ? `${Number((kw / 1000).toFixed(kw % 1000 === 0 ? 0 : 1))} MW`
    : `${Math.round(kw).toLocaleString()} kW`;
}

/**
 * The tariff Rodge will use for the market already given, and what it rests on.
 *
 * This is the "pull it yourself" half of the interview: the region carries an all-in
 * industrial tariff for all 21 markets, so there is no reason to make somebody look one up
 * to get a first number out of the model.
 *
 * It is NOT a published rate and must never be offered as one. Every figure in that column
 * is `basis: 'estimated'` and unverified in `provenance.ts`, the regulator and utility
 * sites that would settle them are refused by this sandbox's egress policy, and a figure
 * announced as a DEWA or SEC rate that nobody has read off DEWA or SEC is precisely the
 * unfalsifiable-looking citation the repository's rules forbid. So the offer says whose
 * estimate it is, in the same breath as the number.
 *
 * Returns null when no region is set yet, in which case the step asks outright.
 */
export function tariffOffer(
  inputs: ModelInputs | null,
): { region: string; usdPerKwh: number; cents: string; basis: string } | null {
  const key = inputs?.technical?.region;
  const region = key ? REGIONS[key] : undefined;
  if (!region || !inputs) return null;
  /*
   * The tariff the case holds, not the region's reference row. This read the reference
   * row, so a case filled from the knowledge base — or a tariff typed on the Assumptions
   * stage — was offered and "kept" at a figure it did not hold. The basis is said as the
   * ledger records it, never asserted.
   */
  const held = inputs.energy?.tariffUsdPerKwh;
  const usdPerKwh = typeof held === 'number' && held > 0 ? held : region.tariffUsdPerKwh;
  const ledger = typeof held === 'number' && held > 0 ? inputs.ledger?.entries?.['energy.tariffUsdPerKwh'] : undefined;
  const kind = ledger?.basis === 'published' ? 'a published rate' : ledger?.basis === 'derived' ? 'a derived rate' : 'an estimate';
  const basis =
    ledger?.agent === 'knowledge'
      ? `from your knowledge base, ${kind}`
      : ledger && ledger.agent !== 'populate' && ledger.agent !== 'reference'
        ? `the figure already on the case, ${kind}`
        : 'our own estimate, not a rate I have read off the utility';
  return {
    region: region.label,
    usdPerKwh,
    cents: String(Number((usdPerKwh * 100).toFixed(2))),
    basis,
  };
}

/**
 * The region named in a sentence, by the longest label that matches.
 *
 * Longest wins so "Abu Dhabi" is not taken as "Dubai" on the strength of a shared
 * fragment, which is the same rule the dictated path uses.
 */
function matchRegionName(said: string): keyof typeof REGIONS | null {
  const text = said.toLowerCase();
  let best: keyof typeof REGIONS | null = null;
  let bestLength = 0;
  for (const [key, region] of Object.entries(REGIONS)) {
    const name = region.label.toLowerCase();
    if (text.includes(name) && name.length > bestLength) {
      best = key as keyof typeof REGIONS;
      bestLength = name.length;
    }
  }
  return best;
}

/**
 * What Rodge says when the questions run out.
 *
 * It names what it is about to do rather than claiming a result, because the model is
 * computed by the engine from what was just entered and this file has not seen it.
 *
 * `inputs` is optional because the caller has it as `ModelInputs | null` and used to pass
 * `{} as ModelInputs` when it was null — a cast that reads as a value and throws on the
 * first property access. Taking the null honestly is the fix.
 */
export function closingLine(inputs: ModelInputs | null, documentsLine: string | null = null): string {
  const key = inputs?.technical?.region;
  const region = (key && REGIONS[key]?.label) || 'the market you gave me';
  const t = inputs?.technical;
  // The case, read back in one line: the load and its split, and the electrical side,
  // so what was built is said rather than left for the header to show.
  // The delivery overlap and the electrical rooms, read back from the case because they
  // are the two things a reviewer asks about and neither is a figure the person said.
  const overlapPct = t ? Math.max(0, t.liquidCapacityPct + t.airCapacityPct - 100) : 0;
  const overlap =
    t && t.itLoadMw > 0 && overlapPct > 0.05
      ? ` The IT load is ${formatLoad(Math.round(t.itLoadMw * 1000))}; air delivery is built ${formatLoad(Math.round(t.itLoadMw * 1000 * (overlapPct / 100)))} beyond the air heat, as spare fan walls for the ramp only, and the chillers are struck on the IT load.`
      : '';
  const rooms = t && t.itLoadMw > 0
    ? t.electricalRoomsOnCentralPlant
      ? ' The electrical rooms sit on CRAHs inside the chiller duty.'
      : ' The electrical rooms sit on CRAHs with their own rejection.'
    : '';
  const load =
    t && t.itLoadMw > 0
      ? ` ${formatLoad(t.itLoadMw * 1000)} of IT, ${formatLoad(Math.max(0, t.dlcLoadKw))} on liquid and ${formatLoad(Math.max(0, t.airLoadKw))} on air, ${t.electricalRedundancy} electrical and ${t.mechanicalRedundancy} mechanical.${overlap}${rooms}`
      : '';
  return (
    `That is me done. The case for ${region} is on the stages now:${load} The figures you gave me stand, ` +
    'and the rest is filled from the references and labelled as estimates.' +
    (documentsLine ? ` ${documentsLine}` : '') +
    ' Ask me for the capex, the equity return or the cover whenever you want them.'
  );
}
