import { REGIONS } from '../engine/reference';
import type { ModelInputs } from '../engine/types';
import type { Change } from './voice';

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
  populate?: (dlcLoadKw: number, airLoadKw: number) => { changes: Change[]; written: number; estimates: number } | null;
  /** What Rodge says about the documents still to provide, or null when none. Injected. */
  documentsLine?: () => string | null;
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
    ask: 'Where is this one going?',
    retry:
      'I need a city I know — Dubai, Riyadh, Doha, Frankfurt, Dublin, Singapore, Mumbai, ' +
      'Northern Virginia, and thirteen more. Which is closest?',
  },
  {
    id: 'totalItLoadKw',
    kind: 'capture',
    ask: 'How much IT capacity, all in?',
    retry: 'Just the total critical load — say it in megawatts or kilowatts, whichever you think in.',
  },
  {
    id: 'liquidSharePct',
    kind: 'split',
    ask: (ctx) => {
      const total = capturedTotal(ctx.state);
      const size = total ? ` of the ${formatLoad(total)}` : '';
      return `And how much${size} sits on liquid? A percentage, or say it as a split.`;
    },
    retry:
      'A share of the total — "seventy percent", or "seventy thirty", or "all of it" if ' +
      'every rack is direct-to-chip.',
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
    retry: 'The electrical arrangement, by name: N plus one, two N, two N plus one, four N over three. Or "keep".',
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
    ask: 'How many years should I run it out to?',
    retry: 'A number of years for the model to cover — ten, fifteen, twenty.',
  },
  {
    id: 'priceUsdPerKwMonth',
    ask: 'What are you getting for it, per kilowatt per month?',
    retry: 'The colocation rate, in dollars per kilowatt per month.',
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
    ask: 'How long are the leases, in years? Nought if it is a rolling book with no expiry.',
    retry: 'The contract term in years; nought is a real answer and means no expiry.',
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
        'That is our own estimate, not a rate I have read off the utility, so say a number ' +
        'if you have a better one.'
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
]);

/** The script: a question and the field it fills. Order is the order above. */
export const INTERVIEW: readonly InterviewStep[] = QUESTIONS;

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
}

export const idleInterview = (): InterviewState => ({
  active: false,
  answered: [],
  captured: {},
  attempts: 0,
});

export const beginInterview = (): InterviewState => ({
  active: true,
  answered: [],
  captured: {},
  attempts: 0,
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

/** Mark a step answered and move on, clearing the attempt count for the next question. */
export function recordAnswer(state: InterviewState, stepId: string): InterviewState {
  if (state.answered.includes(stepId)) return state;
  const answered = [...state.answered, stepId];
  return {
    ...state,
    answered,
    attempts: 0,
    active: answered.length < INTERVIEW.length,
  };
}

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
  | { kind: 'change'; changes: readonly Change[]; note?: string }
  /** A figure to hold for a later step. Nothing is written to the model. */
  | { kind: 'capture'; key: string; value: number; spoken: string }
  /** Rodge's own offered figure was accepted. Nothing to write; it is already there. */
  | { kind: 'accept'; spoken: string }
  /** The user declined. Move on, and remember it was never answered. */
  | { kind: 'skip' }
  /** Nothing usable. Ask again rather than storing anything. */
  | { kind: 'unclear' };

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
    const key = matchRegionName(said);
    if (!key) return { kind: 'unclear' };
    return {
      kind: 'change',
      changes: [
        {
          section: 'technical',
          key: 'region',
          value: key,
          spoken: `the region to ${REGIONS[key].label}`,
        },
      ],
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
    if (total === null) {
      // No total to split. Fall back to asking for the liquid load outright rather than
      // inventing a denominator — a share of an unknown is not a quantity.
      const direct = convert('dlcLoadKw', said);
      return direct ? { kind: 'change', changes: [direct] } : { kind: 'unclear' };
    }
    const share = parseShare(said, parseNumber);
    if (share === null) return { kind: 'unclear' };

    const liquid = Math.round(total * (share / 100));
    const air = Math.round(total) - liquid;
    const dlc = convert('dlcLoadKw', `${liquid} kilowatts`);
    const airChange = convert('airLoadKw', `${air} kilowatts`);
    if (!dlc || !airChange) return { kind: 'unclear' };

    /*
     * The cooling capacities move with the split, because they are a share of it.
     *
     * Found by driving this interview end to end: a 10 MW hall at 70% liquid inherited the
     * reference case's 64/36 capacities, which are exact coverage for the REFERENCE case's
     * load split and not for this one. The hall came out 800 kW short on its air path and
     * failed `cooling-capacity-vs-deployed` — a case Rodge had just built, failing Rodge's
     * own engine, which is the worst possible first impression.
     *
     * Exact coverage of the heats, no overlap, which is the configuration with no
     * assumption in it and the same one `withDerivedInputs` reconstructs and the agent
     * populator writes. An overlap is a real choice about a deployment ramp and is not
     * Rodge's to invent; the architecture stage is where it gets raised.
     *
     * These two are built directly rather than through `convert` even though the capacity
     * fields are now in the dictation registry, because `convert` parses a spoken phrase
     * and these are already numbers — routing them through it would mean formatting a
     * figure into words only to read it back out again.
     *
     * No capture rate means the heat split is UNKNOWN, not zero. This read `?? 0`, which
     * put the whole load on air and wrote 0/100 — a confident wrong answer, reachable
     * whenever `respond` has no inputs yet. Unknown now writes no capacity at all and the
     * note stops claiming a sizing it did not do; the loads still land, and the capacities
     * stay at whatever the case already holds for the Architecture stage to settle.
     */
    const capture = ctx.capturePct;
    const liquidHeat = capture === undefined ? 0 : liquid * (capture / 100);
    const airHeat = liquid - liquidHeat + air;
    const totalHeat = liquidHeat + airHeat;
    const capacity: Change[] =
      capture !== undefined && totalHeat > 0
        ? [
            {
              section: 'technical',
              key: 'liquidCapacityPct',
              value: Number(((liquidHeat / totalHeat) * 100).toFixed(1)),
              spoken: 'the liquid cooling capacity',
              quiet: true,
            },
            {
              section: 'technical',
              key: 'airCapacityPct',
              value: Number(((airHeat / totalHeat) * 100).toFixed(1)),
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
    const technology: Change = {
      section: 'technical',
      key: 'coolingType',
      value: 'hybrid',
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
      note: splitNote(share, capacity.length > 0, seeded, populated, ctx.documentsLine?.() ?? null),
    };
  }

  const change = convert(step.id, said);
  return change ? { kind: 'change', changes: [change] } : { kind: 'unclear' };
}

/** What was kept, by step, for the read-back. */
function acceptedLine(step: InterviewStep, ctx: AskContext): string {
  if (step.id === 'tariffUsdPerKwh') {
    const offer = tariffOffer(ctx.inputs);
    return offer ? `the power tariff at ${offer.cents} cents, our estimate rather than a published rate` : 'that one as it stands';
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
 * What Rodge says after writing a split, about the thing the two halves do not settle.
 *
 * The engine treats the liquid load and the air load as two disjoint populations of racks:
 * it sums them for the critical load, counts each separately for white space, and sizes the
 * air plant off the air figure alone. That is a real convention and it is not the only one
 * a person might mean. Direct-to-chip captures 85 to 90% of a rack's heat to water on the
 * platforms in `platforms.ts`, and the remainder — power supplies, memory, network — still
 * needs air from the same rack. Whether that residual is already inside the air figure is
 * a question only the person can answer, and before this note nothing ever asked it.
 *
 * Said once, after the figures, and only when there is a liquid side for it to apply to.
 */
function splitNote(
  share: number,
  sized: boolean,
  seededRate: number | null,
  populated: { written: number; estimates: number } | null,
  documentsLine: string | null,
): string | undefined {
  /*
   * Said the way a person would say it: what was done, what it rests on, what would
   * improve it, then the next question. Each sentence is one fact. The phrases the tests
   * hold are kept word for word — "cooling technology to hybrid", "sized the cooling
   * plant to cover that exactly", "left the cooling plant capacities", "reseeds to …
   * million dollars a megawatt", "separate racks" — because they are what a listener
   * checks the case against, not decoration.
   */
  const parts: string[] = [];
  parts.push(
    sized
      ? 'I have set the cooling technology to hybrid, so the plant is priced at that split, and sized the cooling plant to cover that exactly — no ramp headroom; the Architecture stage is where you would add some.'
      : 'I have set the cooling technology to hybrid, so the plant is priced at that split, and left the cooling plant capacities where they are for now.',
  );
  if (seededRate !== null && Number.isFinite(seededRate) && seededRate > 0) {
    parts.push(
      `The mechanical plant rate reseeds to ${(seededRate / 1e6).toFixed(2)} million dollars a megawatt; you can change on the cost basis stage if you have a better figure.`,
    );
  }
  if (populated) {
    parts.push(
      `I have filled the rest of the case from the regional references — ${countWord(populated.written)} fields, ${countWord(populated.estimates)} of them estimates, each tagged with the document that would settle it.`,
    );
    if (documentsLine) parts.push(documentsLine);
  }
  if (share > 0) {
    parts.push(
      'One thing to be clear about: I am treating those as separate racks. Direct-to-chip usually leaves ten to fifteen percent of its heat on air, so if that residual belongs in the air figure rather than beside it, say so and I will move it.',
    );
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
): { region: string; usdPerKwh: number; cents: string } | null {
  const key = inputs?.technical?.region;
  const region = key ? REGIONS[key] : undefined;
  if (!region) return null;
  return {
    region: region.label,
    usdPerKwh: region.tariffUsdPerKwh,
    cents: (region.tariffUsdPerKwh * 100).toFixed(1).replace(/\.0$/, ''),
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
  const load =
    t && t.itLoadMw > 0
      ? ` ${formatLoad(t.itLoadMw * 1000)} of IT, ${formatLoad(Math.max(0, t.dlcLoadKw))} on liquid and ${formatLoad(Math.max(0, t.airLoadKw))} on air, ${t.electricalRedundancy} electrical and ${t.mechanicalRedundancy} mechanical.`
      : '';
  return (
    `That is me done. The case for ${region} is on the stages now:${load} The figures you gave me stand, ` +
    'and the rest is filled from the references and labelled as estimates.' +
    (documentsLine ? ` ${documentsLine}` : '') +
    ' Ask me for the capex, the equity return or the cover whenever you want them.'
  );
}
