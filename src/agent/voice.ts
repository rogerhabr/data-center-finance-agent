import { blankInputs, isBlank } from '../engine/defaults.js';
import { FIELD_SECTIONS, writeField } from '../engine/ledger.js';
import { adviseInputs } from '../engine/advice.js';
import { runChecks } from '../engine/checks.js';
import { runModel } from '../engine/model.js';
import {
  INTERVIEW,
  abandonInterview,
  answerFor as interviewAnswerFor,
  askFor,
  beginInterview,
  captureValue,
  closingLine,
  currentStep,
  dropHeld,
  holdAnswer,
  idleInterview,
  noteAttempt,
  previousStep,
  recordAnswer,
  revisitStep,
  stepNamedIn,
  STEP_LABELS,
  STEP_NAMES,
  type InterviewState,
  type InterviewStep,
} from './interview.js';
import { REGION_SEEDED } from './named.js';
import { withKnowledge, type ConversationKnowledge } from '../knowledge/apply.js';
import { FIELD_HINTS } from './fieldHints.js';
import { fieldLabel } from '../grid/labels.js';
import { captureRate } from '../engine/deployment.js';
import { hybridProfile } from '../engine/coolingProfile.js';
import { derivedCostBasis } from '../engine/defaults.js';
import { populateProject } from '../agents/populate.js';
import { populateEntry } from '../engine/ledger.js';
import type { LedgerEntry } from '../engine/types.js';
import { spokenDocumentList } from './documents.js';
import { asksWorkbook } from './workbookAnswers.js';
import { heatCapacityFromLoadShares, loadSharesFromHeatCapacity } from '../engine/coolingDelivery.js';
import { captureRateFor } from '../engine/deployment.js';
import { QUESTION_LIKE, asksHelp, explainTerm, explanationLine, helpLine, navigationIn, stageChoices, stageLabel, stageNamedIn, stillNotLine, type Explanation, type NavigateTarget } from './explain.js';
import { ELECTRICAL_REDUNDANCY, MECHANICAL_REDUNDANCY, REGIONS } from '../engine/reference.js';
import { STAGES } from '../state.js';
import type { ModelInputs, ModelResults, RegionKey } from '../engine/types.js';
import {
  lintReason,
  renderStatement,
  resolveRef,
  type Fragment,
  type RecordedCall,
  type RefFormat,
} from './valueRef.js';

/**
 * Talking to Rodge, and Rodge talking back.
 *
 * The whole of this file is the part that can be reasoned about without a microphone: what
 * a heard sentence means, what may be said in reply, and what a reply is allowed to
 * contain. The browser plumbing is in `useVoice.ts` and is deliberately thin.
 *
 * **The rule that makes a voice interface defensible at all.** A spoken figure cannot be
 * checked. There is no hover, no provenance badge, no cell to click — it is a number
 * arriving in somebody's ear, and if it is wrong they will act on it and never know where
 * it came from. So every answer here is assembled as `Fragment[]` and passed through
 * `renderStatement`, exactly as the agent's written conclusions are: prose fragments are
 * linted for digits and rejected if they carry any, and every quantity is a `ValueRef`
 * resolved against a real engine result. A figure Rodge says out loud is therefore, by
 * construction, a number the engine computed on this case.
 *
 * It also means a null stays a null: `resolveRef` renders it as the word "unknown", so
 * Rodge says "the minimum DSCR is unknown" rather than reading out a zero.
 *
 * **And the rule that makes populating by voice safe.** Speech recognition confuses
 * "forty" with "fourteen" and "sixty" with "sixteen" routinely. A misheard number that
 * silently repriced a case would be the worst defect this product could ship, so an
 * instruction is never applied when it is heard: it is read back with its units and
 * applied only on a confirmation. That is one extra second and it is not negotiable.
 */

/**
 * What the mark is doing.
 *
 * `armed` is the state the session machine added: the microphone is open but Rodge is
 * waiting to be addressed by name, and nothing he hears is acted on or shown. It is a
 * separate state from `listening` precisely because a user is entitled to see the
 * difference between a microphone that is open and one that is taking down what they say.
 */
export type VoiceState = 'off' | 'armed' | 'listening' | 'thinking' | 'speaking' | 'blocked';

/* ------------------------------------------------------------------ what was heard */

/** A question about the case, answerable from the engine with no model in the loop. */
export interface MetricQuery {
  key: string;
  /** How the question gets asked out loud. Matched longest-first. */
  phrases: readonly string[];
  /** Dotted path into `ModelResults`. */
  path: string;
  format: RefFormat;
  /** The sentence around the figure. Must contain no digits; the lint enforces it. */
  lead: string;
  tail?: string;
  /**
   * Zero is not a value this quantity can take, so a zero means nobody entered the input.
   *
   * Declared per figure rather than inferred, and only where it is true by the nature of
   * the measurement: a data centre cannot cost nothing, reject heat at a PUE of nothing,
   * draw nothing at the meter, hold no racks, or buy power for nothing. For those, zero
   * is an absence wearing the clothes of a measurement.
   *
   * It is NOT set on the figures that can legitimately be zero or negative — an NPV, an
   * IRR, a margin — because suppressing a real zero is the same class of error in the
   * other direction.
   *
   * This exists because a browser run caught Rodge saying "total capital expenditure is
   * zero dollars" on a case with no cost basis entered, out loud, where nobody can check
   * it. The engine is arithmetically right: no rates were entered, so the sum is zero. The
   * root cause is that these inputs are plain numbers with no way to express "unset", so
   * zero does double duty as a sentinel — the same defect the cockpit found and the same
   * one that once made the design day disagree with itself. Fixing it properly means
   * `number | null` through the engine and the workbook writer. This is the guard at the
   * one layer where being wrong is unrecoverable, because a spoken figure cannot be
   * checked after the fact.
   */
  zeroMeansUnset?: true;
  /** What to say instead, when zero turns out to mean nobody entered it. */
  unsetBecause?: string;
}

/**
 * The questions Rodge can answer on its own.
 *
 * Deliberately a fixed registry rather than a model call. These are the figures somebody
 * asks about out loud, they all exist on `ModelResults`, and routing them locally means
 * the answer needs no API key, no network, and cannot be hallucinated — the path either
 * resolves or the reply says it could not.
 *
 * Anything not here becomes a handoff to the agent, which is where open-ended questions
 * belong.
 */
export const METRICS: readonly MetricQuery[] = Object.freeze([
  {
    // The one figure the interview is built around, and until now the one it could not
    // be asked for: "what is the total IT load" was handed to a panel.
    key: 'itLoad',
    phrases: ['total it load', 'critical it load', 'it load', 'critical load', 'it capacity', 'how many megawatts', 'how big is the hall', 'size of the hall'],
    path: 'architecture.deployment.totalItKw',
    format: 'kw',
    lead: 'The critical IT load is ',
    zeroMeansUnset: true,
    unsetBecause: 'no liquid or air load has been entered yet',
  },
  {
    key: 'minDscr',
    phrases: ['minimum dscr', 'min dscr', 'lowest dscr', 'dscr', 'debt service cover', 'cover ratio'],
    path: 'minDscr',
    format: 'ratio',
    lead: 'The minimum debt service cover ratio is ',
  },
  {
    key: 'equityIrr',
    phrases: ['equity irr', 'equity return', 'return on equity', 'irr'],
    path: 'equityIrrWithTvPct',
    format: 'percent',
    lead: 'The equity internal rate of return, including the terminal value, is ',
  },
  {
    key: 'projectIrr',
    phrases: ['project irr', 'project return', 'unlevered return'],
    path: 'projectIrrWithTvPct',
    format: 'percent',
    lead: 'The project internal rate of return is ',
  },
  {
    key: 'capex',
    phrases: ['total capex', 'capex', 'capital cost', 'what does it cost to build', 'build cost'],
    path: 'capex.total',
    format: 'usd',
    lead: 'Total capital expenditure is ',
    zeroMeansUnset: true,
    unsetBecause: 'no cost basis has been entered, so the works are unpriced \u2014 which is not the same as costing nothing',
  },
  {
    key: 'capexPerMw',
    phrases: ['capex per megawatt', 'cost per megawatt', 'capex per mw', 'per megawatt'],
    path: 'capex.usdPerMwIt',
    format: 'usd',
    lead: 'Capital expenditure is ',
    zeroMeansUnset: true,
    unsetBecause: 'no cost basis has been entered, so there is no rate per megawatt to report',
    tail: ' per megawatt of critical IT load.',
  },
  {
    key: 'pue',
    phrases: ['effective pue', 'pue', 'power usage effectiveness'],
    path: 'effectivePue',
    format: 'ratio',
    lead: 'The effective power usage effectiveness is ',
    zeroMeansUnset: true,
    unsetBecause: 'no load has been entered, so there is no facility draw to divide by it, and a power usage effectiveness below one is not physically possible',
  },
  {
    key: 'npv',
    phrases: ['net present value', 'npv', 'present value'],
    path: 'projectNpv',
    format: 'usd',
    lead: 'The project net present value is ',
  },
  {
    key: 'wacc',
    phrases: ['wacc', 'weighted average cost of capital', 'cost of capital', 'discount rate'],
    path: 'waccPct',
    format: 'percent',
    lead: 'The weighted average cost of capital is ',
    zeroMeansUnset: true,
    unsetBecause: 'no cost of debt or equity has been entered, and capital with no cost is not a case',
  },
  {
    key: 'revenue',
    phrases: ['stabilised revenue', 'stabilized revenue', 'revenue', 'top line'],
    path: 'stabilisedRevenue',
    format: 'usd',
    lead: 'Revenue at run rate is ',
    zeroMeansUnset: true,
    unsetBecause: 'no colocation price has been entered, so there is no revenue to report rather than none to earn',
    tail: ' a year.',
  },
  {
    key: 'ebitda',
    phrases: ['stabilised ebitda', 'stabilized ebitda', 'ebitda'],
    path: 'stabilisedEbitda',
    format: 'usd',
    lead: 'Earnings before interest, tax, depreciation and amortisation at run rate are ',
    tail: ' a year.',
  },
  {
    key: 'margin',
    phrases: ['ebitda margin', 'margin'],
    path: 'stabilisedEbitdaMarginPct',
    format: 'percent',
    lead: 'The margin on earnings at run rate is ',
  },
  {
    key: 'payback',
    phrases: ['equity payback', 'payback', 'how long to pay back'],
    path: 'equityPaybackYears',
    format: 'years',
    lead: 'Equity pays back in ',
    zeroMeansUnset: true,
    unsetBecause: 'there is no capital outlay and no revenue yet, so nothing has to be paid back',
  },
  {
    key: 'moic',
    phrases: ['moic', 'multiple on invested capital', 'money multiple'],
    path: 'equityMoic',
    format: 'ratio',
    lead: 'The multiple on invested capital is ',
  },
  {
    key: 'facilityLoad',
    phrases: ['facility load', 'total load', 'load at the meter', 'grid load'],
    path: 'architecture.facilityLoadMw',
    format: 'mw',
    lead: 'The facility load at the meter is ',
    zeroMeansUnset: true,
    unsetBecause:
      'the design power usage effectiveness has not been entered, and the load at the meter is the IT load multiplied by it',
  },
  {
    key: 'racks',
    phrases: ['how many racks', 'rack count', 'racks'],
    path: 'architecture.deployment.totalRacks',
    format: 'integer',
    lead: 'The deployment is ',
    zeroMeansUnset: true,
    unsetBecause: 'no rack density has been entered, so the load cannot be divided into racks',
    tail: ' racks.',
  },
  {
    key: 'energyCost',
    phrases: ['blended energy cost', 'energy cost', 'cost of power', 'power cost'],
    path: 'blendedEnergyCostUsdPerKwh',
    format: 'usdPerUnit',
    lead: 'The blended energy cost is ',
    /*
     * No `zeroMeansUnset` here any more, and that is the sentinel fix arriving.
     *
     * The engine now returns null for this when no tariff has been entered, so the ref
     * resolves to the word "unknown" on its own and this layer needs no opinion. It had
     * one — and it was becoming wrong: a deliberate zero tariff, which a captive
     * generation case could legitimately be, would have been reported as "no tariff
     * entered" when one had been entered, as zero.
     */
    tail: ' US dollars per kilowatt hour.',
  },
]);

/** A change an instruction asks for. Never applied when heard; only on confirmation. */
export interface Change {
  section: keyof ModelInputs & string;
  key: string;
  /** The value to write. A region is a string; everything else is a number. */
  value: number | string;
  /** How to read it back, e.g. "the liquid cooled load to 40,000 kW". */
  spoken: string;
  /**
   * Applied, but not read back as a figure the person gave.
   *
   * The read-back exists so a misheard number is audible before it is believed, and that
   * argument only applies to numbers somebody actually said. The cooling capacities Rodge
   * writes alongside a load split are DERIVED from that split, and reciting them as though
   * they had been dictated both misattributes them and buries the two figures that matter
   * under four clauses joined by "and". They are stated once, in prose, instead.
   */
  quiet?: true;
  /**
   * What the ledger records for the write, when the change knows better than "dictated".
   * The populator's quiet changes carry its basis and source; a figure the person said
   * carries nothing, and the ledger records it as dictated with no source stated.
   */
  origin?: LedgerEntry;
}

interface Settable {
  phrases: readonly string[];
  section: Change['section'];
  key: string;
  /** What the spoken number means, and how to turn it into the stored unit. */
  unit: 'kw' | 'mw-or-kw' | 'percent' | 'years' | 'usd' | 'usd-per-kwh' | 'plain' | 'option';
  /** How the field is named when read back. */
  name: string;
  /**
   * For a field whose value is one of a fixed set rather than a number.
   *
   * Maps each stored value to the ways somebody might say it. The electrical and
   * mechanical redundancy fields are the only ones today, and they were the reason an
   * evaluation run could not set 4N/3 by voice at all: the grammar could only ever read a
   * number, so a field whose value is an arrangement was unreachable.
   *
   * Generated from the redundancy tables rather than written out, so adding a topology
   * cannot leave it unsayable.
   */
  options?: Readonly<Record<string, readonly string[]>>;
  /** How a stored option is read back, where the stored key is not sayable as it is. */
  optionLabel?: Readonly<Record<string, string>>;
}

/**
 * The fields that can be populated by voice.
 *
 * A deliberately small set: the handful somebody would actually dictate while looking at a
 * screen, each a single scalar whose units can be said out loud unambiguously. Dictating a
 * bill of quantities is not a thing anybody wants to do, and offering it would make the
 * grammar worse for the cases that matter.
 */
/**
 * The ways somebody might say a redundancy arrangement out loud.
 *
 * Derived from the key rather than listed, so adding a topology to the redundancy tables
 * makes it sayable in the same change. "2N+1" becomes "2n+1", "two n plus one", "2 n plus
 * 1" and so on; the written form is kept because the typed box takes the same grammar and
 * somebody typing will write "4N/3".
 *
 * Speech recognition is the reason the list is this long. It transcribes a spoken "two N
 * plus one" as digits, words, or a mixture, and none of those is wrong.
 */
/*
 * Every digit, not just the multipliers.
 *
 * This held 2, 3 and 4 only, so "N+1" never generated "n plus one" and "2N+1" never
 * generated "two n plus one" — the spoken forms of the two commonest arrangements in the
 * table. Saying either out loud set the wrong topology: "two n plus one" matched 2N's own
 * "two n" and stored 2N, silently, which is a redundancy downgrade nobody asked for.
 */
const WORD_FOR_DIGIT: Record<string, string> = {
  '0': 'zero',
  '1': 'one',
  '2': 'two',
  '3': 'three',
  '4': 'four',
  '5': 'five',
  '6': 'six',
  '7': 'seven',
  '8': 'eight',
  '9': 'nine',
};

/** A number-word running into a letter, e.g. "twon" — a form nobody says. */
const RUN_ON = /(zero|one|two|three|four|five|six|seven|eight|nine)[a-z]/;

function spokenFormsFor(key: string): readonly string[] {
  const lower = key.toLowerCase();
  const tidy = (t: string) => t.replace(/\s+/g, ' ').trim();
  const forms = new Set<string>([lower]);

  /*
   * A bracketed arrangement gets distinctive wording, not the generated kind.
   *
   * "2(N+1)" and "2N+1" both reduce to "two n plus one" if the brackets are simply
   * dropped, and they are different arrangements: two independent N+1 systems against
   * one 2N system with a spare. A form that could mean either must belong to neither, so
   * the brackets keep "two times" and "twice", and the bare "two n plus one" is left to
   * 2N+1 alone. The written "2(n+1)" is unambiguous and stays.
   */
  if (/[()]/.test(lower)) {
    const inner = tidy(lower.replace(/^(\d)\(/, '').replace(/\)$/, '').replace(/\+/g, ' plus '));
    const multiplier = lower.match(/^(\d)/)?.[1] ?? '';
    const word = WORD_FOR_DIGIT[multiplier] ?? multiplier;
    // "twice" is a multiplier of two and nothing else; a 3(N+1) must not inherit it.
    const leads = [`${multiplier} times`, `${word} times`, ...(multiplier === '2' ? ['twice'] : [])];
    for (const lead of leads) {
      forms.add(tidy(`${lead} ${inner}`));
      forms.add(tidy(`${lead} ${inner.replace(/\d/g, (d) => WORD_FOR_DIGIT[d] ?? d)}`));
    }
    return [...forms].filter((f) => f && !RUN_ON.test(f));
  }

  // "n+1" -> "n plus 1"; "4n/3" -> "4n over 3".
  const spelled = tidy(lower.replace(/\+/g, ' plus ').replace(/\//g, ' over '));
  // A leading multiplier is often said as its own word: "2 n" as well as "2n". The space
  // has to go in BEFORE the digits become words, or "4n over 3" becomes "fourn over three".
  const spaced = tidy(spelled.replace(/^(\d)n/, '$1 n'));

  for (const base of [spelled, spaced]) {
    forms.add(base);
    // Each distinct digit may arrive as a digit or as a word, in any combination, because
    // speech recognition picks either and neither is wrong.
    const digits = [...new Set(base.match(/\d/g) ?? [])];
    for (let mask = 0; mask < 1 << digits.length; mask += 1) {
      let variant = base;
      digits.forEach((d, i) => {
        if (mask & (1 << i)) variant = variant.split(d).join(WORD_FOR_DIGIT[d] ?? d);
      });
      forms.add(tidy(variant));
    }
  }
  return [...forms].filter((f) => f && !RUN_ON.test(f));
}

/**
 * An arrangement as Chrome's recogniser writes it, turned back into what was said.
 *
 * Roger said "four N over three" to the electrical question on the live site and the
 * transcript read "for n over 3". The recogniser has no model of "4N/3": it picks the
 * commonest homophone of each sound, writes a spoken "plus" as "+" with spaces, and makes
 * "and", "en" or "in" of a bare "N". So, for the arrangement fields only: digit homophones
 * become digits, a word next to a digit or an operator that sounds like N becomes n, and
 * the spaces around "+" and "/" go. Tried only after the text as said has matched nothing,
 * so "direct to chip" is never turned into "direct 2 chip".
 */
export function arrangementText(said: string): string {
  let t = said.toLowerCase();
  // Whole arrangements the recogniser hears as one word.
  t = t.replace(/\bforeign\b/g, '4 n').replace(/\btune\b/g, '2 n');
  t = t.replace(/\b(for|fore|four)\b/g, '4').replace(/\b(three|tree|free)\b/g, '3').replace(/\b(one|won)\b/g, '1');
  // "To" is the digit only where an answer starts or where a second "to" follows the
  // first: "to n" said alone is two N; "set the redundancy to n" is N, and must stay N.
  t = t.replace(/\btwo\b/g, '2').replace(/(^\s*|\bto\s+|\bis\s+|\bit'?s\s+|,\s*)(to|too)\b/g, '$12');
  // "2 and + 1", "4 and over 3", "and + 1", "in plus one": the N.
  t = t.replace(/(?<=\d\s*)\b(and|en|end|an|in)\b/g, 'n').replace(/\b(and|en|end|an|in)\b(?=\s*(?:\+|plus|over|\/))/g, 'n');
  // "2 + 1" is not "2+1", nor "2 (n+1)" "2(n+1)", nor "2 n+1" "2n+1", until the spaces go.
  // The multiplier is joined to its N so "2 n + 1" reads as the whole 2N+1 and not as the
  // "2 n" at its front, which is 2N and a shorter match than the arrangement said.
  t = t.replace(/\s*\+\s*/g, '+').replace(/\s*\/\s*/g, '/').replace(/(\d)\s+\(/g, '$1(').replace(/\b(\d)\s+n\b/g, '$1n');
  return t;
}

/** Every arrangement in a redundancy table, with the ways it can be said. */
function optionsFrom(table: Record<string, unknown>): Record<string, readonly string[]> {
  const out: Record<string, readonly string[]> = {};
  for (const key of Object.keys(table)) out[key] = spokenFormsFor(key);
  return out;
}

export const SETTABLE: readonly Settable[] = Object.freeze([
  /*
   * Cooling delivery capacity and the two redundancy arrangements.
   *
   * Added because an evaluation run could not set any of them: a brief asking for 4N/3 and
   * a 70% air path produced a case with neither, silently, because the grammar had nine
   * fields and none of these were among them. The capacities are percentages like any
   * other; the redundancies are the first fields whose value is not a number.
   */
  {
    /*
     * The technology, as an option. Hybrid is what the interview writes with a split; this
     * is how it is changed afterwards, or chosen outright. The forms for hybrid include the
     * ways people say "both", and longest-match keeps "dlc and air" from reading as "dlc".
     */
    phrases: ['cooling technology', 'cooling type', 'cooling topology', 'cooling tech'],
    section: 'technical',
    key: 'coolingType',
    unit: 'option',
    name: 'the cooling technology',
    options: {
      none: ['none', 'air only', 'all air', 'no liquid loop', 'air cooled only', 'air cooling only'],
      'liquid-dlc': ['direct to chip', 'direct liquid', 'liquid dlc', 'dlc only', 'dlc', 'd l c'],
      immersion: ['single phase immersion', 'immersion'],
      hybrid: [
        'hybrid',
        'dlc and air',
        'dlc plus air',
        'direct to chip and air',
        'direct liquid and air',
        'liquid and air',
        'air and liquid',
        'air and dlc',
        'mixed',
      ],
    },
    optionLabel: {
      none: 'none, all heat to air',
      'liquid-dlc': 'liquid cooling, cold plate',
      immersion: 'single-phase immersion',
      hybrid: 'hybrid, DLC plus air',
    },
  },
  {
    // "liquid cooled capacity" is longer than the existing "liquid cooled load", so
    // longest-match keeps the two apart.
    phrases: [
      'liquid cooling capacity',
      'liquid cooled capacity',
      'liquid capacity',
      'liquid path capacity',
    ],
    section: 'technical',
    key: 'liquidCapacityPct',
    unit: 'percent',
    name: 'the liquid cooling capacity',
  },
  {
    phrases: [
      'air cooling capacity',
      'air cooled capacity',
      'air capacity',
      'air path capacity',
    ],
    section: 'technical',
    key: 'airCapacityPct',
    unit: 'percent',
    name: 'the air cooling capacity',
  },
  {
    phrases: ['electrical redundancy', 'electrical topology', 'power redundancy', 'on the electrical side', 'electrical side'],
    section: 'technical',
    key: 'electricalRedundancy',
    unit: 'option',
    name: 'the electrical redundancy',
    options: optionsFrom(ELECTRICAL_REDUNDANCY),
  },
  {
    phrases: ['mechanical redundancy', 'cooling redundancy', 'mechanical topology', 'on the mechanical side', 'mechanical side', 'on the cooling side'],
    section: 'technical',
    key: 'mechanicalRedundancy',
    unit: 'option',
    name: 'the mechanical redundancy',
    options: optionsFrom(MECHANICAL_REDUNDANCY),
  },
  /*
   * The electrical side. Every one of these was unsettable by voice: "set the UPS
   * efficiency to ninety-seven percent" was handed to a panel, and "use two N on the
   * electrical side" with it. They are the parameters an electrical engineer actually
   * carries into the room, so they are in the grammar.
   */
  {
    phrases: ['ups efficiency', 'u p s efficiency', 'ups'],
    section: 'technical',
    key: 'upsEfficiencyPct',
    unit: 'percent',
    name: 'the UPS efficiency',
  },
  {
    phrases: ['switchgear loss', 'switchgear and distribution loss', 'distribution loss', 'switchgear'],
    section: 'technical',
    key: 'switchgearLossPct',
    unit: 'percent',
    name: 'the switchgear and distribution loss',
  },
  /*
   * PUE is not settable. It is derived from the loop temperatures and the climate, so
   * "set the design PUE to 1.25" has nothing to write — the phrase now falls through to
   * the question grammar above, where "what is the PUE" answers with the derived figure.
   * Leaving it here would have let somebody dictate a number into a field that does not
   * exist, and `respond` would have read it back as applied.
   *
   * The loop temperatures take its place below, and they have to: this registry is also
   * the vocabulary `fieldsNamedBy` confines an autonomous run to, so a quantity absent
   * from it is a quantity no goal can name. Removing PUE without adding what moves it
   * left the single most-discussed figure in the model readable and unreachable — an
   * owner could ask what it was and say nothing that would change it.
   *
   * The direction is worth saying out loud wherever these are offered, because it is the
   * reverse of the intuition people bring: a COLDER loop is a WORSE PUE. The chillers
   * work against a bigger lift so their COP falls, and the economiser threshold drops
   * below ambient for more of the year so free cooling runs for fewer hours.
   */
  {
    phrases: ['liquid supply temperature', 'liquid loop supply', 'fws liquid supply', 'liquid water supply temperature', 'liquid supply'],
    section: 'technical',
    key: 'fwsLiquidSupplyTempC',
    unit: 'plain',
    name: 'the liquid loop supply temperature',
  },
  {
    phrases: ['liquid return temperature', 'liquid loop return', 'fws liquid return', 'liquid return'],
    section: 'technical',
    key: 'fwsLiquidReturnTempC',
    unit: 'plain',
    name: 'the liquid loop return temperature',
  },
  {
    phrases: ['air supply temperature', 'air loop supply', 'fws air supply', 'chilled water supply temperature', 'air supply'],
    section: 'technical',
    key: 'fwsAirSupplyTempC',
    unit: 'plain',
    name: 'the air loop supply temperature',
  },
  {
    phrases: ['air return temperature', 'air loop return', 'fws air return', 'air return'],
    section: 'technical',
    key: 'fwsAirReturnTempC',
    unit: 'plain',
    name: 'the air loop return temperature',
  },
  {
    phrases: ['design ambient', 'design dry bulb', 'design day', 'ambient temperature', 'design temperature'],
    section: 'technical',
    key: 'designDryBulbC',
    unit: 'plain',
    name: 'the design ambient dry-bulb',
  },
  {
    // "direct to chip racks" is how the first live goal said it; the racks are the field.
    phrases: ['dlc rack density', 'liquid rack density', 'liquid rack power', 'dlc rack power', 'kilowatts per liquid rack', 'direct to chip racks', 'direct to chip rack', 'dlc racks'],
    section: 'technical',
    key: 'dlcRackKw',
    unit: 'kw',
    name: 'the liquid rack power',
  },
  {
    phrases: ['air rack density', 'air rack power', 'kilowatts per air rack', 'air cooled racks', 'air racks'],
    section: 'technical',
    key: 'airRackKw',
    unit: 'kw',
    name: 'the air rack power',
  },
  {
    phrases: ['fan wall unit', 'fan wall duty', 'fan wall'],
    section: 'technical',
    key: 'fanWallUnitKw',
    unit: 'kw',
    name: 'the fan wall unit duty',
  },
  {
    phrases: ['electrical room crah', 'crah duty', 'crah'],
    section: 'technical',
    key: 'electricalRoomCrahKw',
    unit: 'kw',
    name: 'the electrical room CRAH duty',
  },
  {
    phrases: ['liquid cooled load', 'liquid load', 'dlc load', 'direct liquid load'],
    section: 'technical',
    key: 'dlcLoadKw',
    unit: 'mw-or-kw',
    name: 'the direct liquid cooled load',
  },
  {
    phrases: ['air cooled load', 'air load'],
    section: 'technical',
    key: 'airLoadKw',
    unit: 'mw-or-kw',
    name: 'the air cooled load',
  },
  {
    phrases: ['model horizon', 'horizon'],
    section: 'technical',
    key: 'horizonYears',
    unit: 'years',
    name: 'the model horizon',
  },
  {
    /*
     * "Gearing" stays as a phrase because it is what a lender says, and it was the only
     * phrase — so somebody who does not use the word had no way to set the field by
     * voice at all. The plain alternatives are listed first because longest-match wins
     * and "debt share" should not be read as "debt" plus noise.
     */
    phrases: [
      'share funded by debt',
      'debt percentage',
      'debt share',
      'how much debt',
      'loan to cost',
      'gearing',
      'leverage',
    ],
    section: 'finance',
    key: 'gearingPct',
    /*
     * Read back in words rather than as the term.
     *
     * The read-back is the only thing standing between a misheard number and a repriced
     * case, so it has to be understood by whoever is listening. "The gearing to 65
     * percent" is precise and tells somebody who does not know the word nothing at all;
     * "the share funded by debt to 65 percent" tells them what they just agreed to. The
     * stage labels, the workbook and the checks all still say Gearing, which is the term
     * a lender expects to read.
     */
    unit: 'percent',
    name: 'the share of the cost funded by debt',
  },
  {
    phrases: ['interest rate', 'coupon', 'cost of debt'],
    section: 'finance',
    key: 'interestRatePct',
    unit: 'percent',
    name: 'the interest rate',
  },
  {
    phrases: ['debt tenor', 'tenor'],
    section: 'finance',
    key: 'debtTenorYears',
    unit: 'years',
    name: 'the debt tenor',
  },
  {
    phrases: ['tax rate', 'corporate tax'],
    section: 'finance',
    key: 'taxRatePct',
    unit: 'percent',
    name: 'the tax rate',
  },
  {
    phrases: ['stabilised occupancy', 'stabilized occupancy', 'target occupancy', 'occupancy'],
    section: 'commercial',
    key: 'targetOccupancyPct',
    unit: 'percent',
    name: 'the stabilised occupancy',
  },
  {
    phrases: ['lease term', 'contract term', 'term of the lease'],
    section: 'commercial',
    key: 'leaseTermYears',
    unit: 'years',
    name: 'the lease term',
  },
  {
    phrases: ['it utilisation', 'it utilization', 'average utilisation', 'average utilization', 'utilisation', 'utilization'],
    section: 'technical',
    key: 'itUtilisationPct',
    unit: 'percent',
    name: 'the average IT utilisation',
  },
  {
    phrases: ['exit year', 'year of exit', 'sale year', 'exit'],
    section: 'finance',
    key: 'exitYear',
    unit: 'years',
    name: 'the exit year',
  },
  {
    phrases: ['exit ebitda multiple', 'exit multiple', 'ebitda multiple', 'sale multiple'],
    section: 'finance',
    key: 'exitEbitdaMultiple',
    unit: 'plain',
    name: 'the exit EBITDA multiple',
  },
  {
    phrases: ['colocation price', 'colo price', 'price per kilowatt', 'rental rate'],
    section: 'commercial',
    key: 'priceUsdPerKwMonth',
    unit: 'usd',
    name: 'the colocation price',
  },
  {
    phrases: ['power tariff', 'electricity tariff', 'tariff', 'electricity price'],
    section: 'energy',
    key: 'tariffUsdPerKwh',
    /*
     * Dollars per kilowatt hour, said in cents. Stored as `plain`, "nine cents" was
     * written as nine dollars a kilowatt hour — a hundredfold, read back as "9" with no
     * unit, in the one field where everybody speaks in cents. Found by the go-back
     * probe, which gave the tariff as a figure to see whether it survived a region change.
     */
    unit: 'usd-per-kwh',
    name: 'the power tariff',
  },
]);

export type Heard =
  | { kind: 'question'; metric: MetricQuery; said: string }
  /** Asking what a term means. Answered from the lexicon, no model needed. */
  | { kind: 'explain'; explanation: Explanation; said: string }
  /** Asking about the workbook, a formula, or how a figure is arrived at. Answered from the workbook's own index, no model needed. */
  | { kind: 'workbook'; said: string }
  /** Asking to be taken somewhere: the projects page or a stage. */
  | { kind: 'navigate'; target: NavigateTarget; said: string }
  /** Asking what Rodge can do. */
  | { kind: 'help'; said: string }
  /** Asking what an input currently holds: "what is the UPS efficiency". Read off the case, never computed. */
  | { kind: 'current'; field: Settable; said: string }
  /** "Carry on": back to the open interview question after an aside or a move. */
  | { kind: 'resume'; said: string }
  /** "Build me a model" — start the guided interview. */
  | { kind: 'build'; said: string }
  /** "I'm done": the conversation is over; Rodge asks which stage to open and closes. */
  | { kind: 'done'; said: string }
  | { kind: 'instruction'; change: Change; said: string }
  | { kind: 'confirm'; said: string }
  | { kind: 'cancel'; said: string }
  | { kind: 'unknowns'; said: string }
  | { kind: 'handoff'; said: string }
  | { kind: 'nothing'; said: string };

/* -------------------------------------------------------------- hearing a number */

const UNITS: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
  seventeen: 17, eighteen: 18, nineteen: 19,
};
const TENS: Record<string, number> = {
  twenty: 20, thirty: 30, forty: 40, fourty: 40, fifty: 50, sixty: 60, seventy: 70,
  eighty: 80, ninety: 90,
};
const SCALES: Record<string, number> = { hundred: 100, thousand: 1_000, million: 1_000_000 };

/**
 * A number as somebody says it.
 *
 * Recognisers are inconsistent about this: the same engine returns "40" for one utterance
 * and "forty" for the next, and "one point three" rather than "1.3" often enough to matter
 * on a DSCR covenant. So both forms are read, and a decimal spoken as words is handled
 * because the covenant figures in this model are all of that shape.
 *
 * Returns null rather than guessing. A heard instruction with no number in it is a
 * question about a field, not an instruction, and treating an absent number as zero would
 * set somebody's gearing to nothing.
 */
export function parseSpokenNumber(said: string): number | null {
  const text = said.toLowerCase().replace(/,/g, '');

  /*
   * "Six and a half" is six point five, not six. The fraction is read first and added to
   * whatever the rest parses to, in digits or in words; a measured run wrote "six and a
   * half" percent as an interest rate of six, which is the kind of quiet error a lender
   * finds before the author does.
   */
  const fraction = text.match(/\band (?:a |one )?(half|quarter|three quarters)\b/);
  const extra = fraction ? { half: 0.5, quarter: 0.25, 'three quarters': 0.75 }[fraction[1]]! : 0;
  const body = fraction ? text.slice(0, fraction.index) : text;

  // Digits win when present: they are unambiguous and they are what most recognisers emit.
  // But a recogniser also emits digits and words in one figure — "200 and 5", "1 thousand
  // and 50" — so the first digit run is extended across what joins it. See `digitGroup`.
  const digits = body.match(/\d+(?:\.\d+)?/);
  if (digits) {
    const value = digitGroup(body, digits);
    return value === null ? null : value + extra;
  }
  if (fraction) {
    const whole = wordsToNumber(body);
    return whole === null ? (body.trim() === '' ? extra : null) : whole + extra;
  }

  // "one point three" and friends.
  const point = text.match(/\b([a-z\s-]+?)\s+point\s+([a-z\s-]+)\b/);
  if (point) {
    const whole = wordsToNumber(point[1]);
    /*
     * Only the digit words after "point" are decimals; whatever follows them is a unit or
     * the rest of the sentence. The decimals used to be required to run to the end of the
     * text, so "six point five megawatts" matched nothing here and fell through to the
     * word summer, which read it as six plus five: an 11 MW hall from a 6.5 MW one.
     */
    const after = point[2].trim().split(/[\s-]+/);
    const decimals: number[] = [];
    for (const w of after) {
      const d = UNITS[w];
      if (d === undefined || d > 9) break;
      decimals.push(d);
    }
    if (whole !== null && decimals.length) {
      const value = Number(`${whole}.${decimals.join('')}`);
      // "two point seven five million": a scale word right after the decimals scales them.
      const scale = SCALES[after[decimals.length] ?? ''];
      return scale ? value * scale : value;
    }
  }

  return wordsToNumber(text);
}

/**
 * The first digit run, extended across what joins it into one figure.
 *
 * A live session wrote "200 and 5 dollars" as a price of 200: the recogniser returned
 * digits and words in one figure and the parser kept only the first run. "1 thousand and
 * 50" read as 1. The run is now extended, and only across what is unambiguous in speech:
 *
 *  - a scale word after it: "1 thousand", "2 million", "1.5 thousand";
 *  - "and" plus a figure whose place is free: 200 and 5, 100 and 90, a thousand and 50.
 *    "5 and 7" is not one figure, and is left as before — the first run.
 *
 * "5 and 7" is two figures joined, and returns null so the question is asked again: the
 * old reading kept the first, and the word path summed them to twelve.
 *
 * Anything else ends the figure, which is exactly the old reading, so "7 7 years" stays
 * seven and "6.5 megawatt" stays six and a half.
 */
function digitGroup(body: string, first: RegExpMatchArray): number | null {
  let current = Number(first[0]);
  if (!Number.isFinite(current)) return null;
  let total = 0;
  let rest = body.slice((first.index ?? 0) + first[0].length);

  for (;;) {
    const scale = rest.match(/^\s+(hundred|thousand|million)\b/);
    if (scale) {
      const factor = SCALES[scale[1]];
      if (factor === 100) current *= 100;
      else {
        total += current * factor;
        current = 0;
      }
      rest = rest.slice(scale[0].length);
      continue;
    }
    const joined = rest.match(/^\s+and\s+(\d+(?:\.\d+)?|(?:(?:[a-z]+)(?:[\s-]+|$))+)/);
    if (joined) {
      const next = /^\d/.test(joined[1]) ? Number(joined[1]) : wordsToNumber(joined[1]);
      // The place must be free: a whole hundred takes less than a hundred, a closed
      // thousand group takes less than a thousand. Otherwise "and" joins two figures.
      const free =
        next !== null &&
        Number.isInteger(next) &&
        ((current === 0 && total > 0 && next < 1_000) || (current > 0 && current % 100 === 0 && next < 100));
      // Not a number after "and" ("200 and dollars"): the figure simply ends here.
      if (next === null) break;
      // Two numbers joined that cannot be one figure — "5 and 7" — are not read as either:
      // the answer is ambiguous, and the caller asks again rather than write a guess.
      if (!free) return null;
      current += next;
      // Only the figure is consumed; words after it are not part of it.
      const used = /^\d/.test(joined[1]) ? joined[1] : joined[1].trim().split(/[\s-]+/).filter((w) => w in UNITS || w in TENS).join(' ');
      rest = rest.slice(rest.indexOf(used) + used.length);
      continue;
    }
    break;
  }
  return total + current;
}

/** "forty two thousand" → 42000. Null when there is no number in there at all. */
function wordsToNumber(said: string): number | null {
  const words = said.toLowerCase().split(/[\s-]+/).filter(Boolean);
  /*
   * "Two oh five" is 205, said digit by digit, the way prices and room numbers are read
   * out. Summed, it was seven. Read as digits only when every number word in it is a
   * single digit and an "oh" says that is what is happening.
   */
  const numberWords = words.filter((w) => w === 'oh' || (w in UNITS && UNITS[w] <= 9));
  if (numberWords.includes('oh') && numberWords.length === words.filter((w) => w === 'oh' || w in UNITS || w in TENS || w in SCALES).length) {
    return Number(numberWords.map((w) => (w === 'oh' ? '0' : String(UNITS[w]))).join(''));
  }
  let total = 0;
  let current = 0;
  let saw = false;

  // "and" between two number words: legal only where the place is free — "a hundred and
  // five", "a thousand and fifty". "Five and seven" was summed to twelve and "ten and
  // fifteen" to twenty-five, each written as if it had been said; now null, and asked again.
  let joining = false;
  const placeFree = (next: number) =>
    (current > 0 && current % 100 === 0 && next < 100) || (current === 0 && total > 0 && next < 1_000);

  for (let i = 0; i < words.length; i += 1) {
    const word = words[i];
    if (word === 'and') {
      if (saw) joining = true;
      continue;
    }
    if (joining && (word in UNITS || word in TENS)) {
      const next = word in UNITS ? UNITS[word] : TENS[word];
      if (!placeFree(next)) return null;
      joining = false;
    }
    // "A hundred", "a thousand": the article is the one.
    if (word === 'a' && words[i + 1] in SCALES) {
      current += 1;
      saw = true;
      continue;
    }
    if (word in UNITS) {
      current += UNITS[word];
      saw = true;
    } else if (word in TENS) {
      /*
       * A unit straight into a tens word is the spoken hundred: "one ninety" is 190 and
       * "two fifty" is 250. It is not a sum. Summing it wrote a colocation price of one
       * hundred and ninety dollars as ninety-one, in the only turn of the interview where a
       * misread figure is applied without a yes.
       */
      if (saw && current >= 1 && current <= 9) current *= 100;
      current += TENS[word];
      saw = true;
    } else if (word in SCALES) {
      if (!saw) return null;
      const scale = SCALES[word];
      // "a hundred thousand": hundreds multiply what is pending, thousand and million
      // close off a group.
      if (scale === 100) {
        current *= 100;
      } else {
        total += (current === 0 ? 1 : current) * scale;
        current = 0;
      }
    }
  }
  if (!saw) return null;
  return total + current;
}

/** Was a megawatt figure said, or a kilowatt one? */
function scaleForLoad(said: string, value: number): number {
  const text = said.toLowerCase();
  if (/\bmegawatts?\b|\bmw\b/.test(text)) return value * 1_000;
  if (/\bkilowatts?\b|\bkw\b/.test(text)) return value;
  /*
   * Neither unit said. Megawatts, because that is how a data centre's load is spoken —
   * "a forty megawatt hall" — and because the alternative reading is absurd by three
   * orders of magnitude and therefore obvious when it is read back for confirmation.
   * This is a guess, and the confirmation step is what makes guessing acceptable here.
   */
  return value * 1_000;
}

/* ---------------------------------------------------------------- understanding */

/*
 * Finishing. Roger: "he should be able to say I'm done and ask which section the user
 * would like to open, and close the conversational page." Matched at the start, after a
 * courtesy, so an answer that happens to contain "done" is not the end of the session.
 */
const DONE =
  /^\s*(?:(?:ok(?:ay)?|right|thanks?|thank you|great|good)[,.!\s]+)*(?:i'?m done|i am done|that'?s (?:all|it|everything)(?: for now)?|that is (?:all|it|everything)(?: for now)?|that'?ll be all|that will be all|we'?re done|all done|done for now|i'?m finished|finished|wrap (?:it )?up|let'?s (?:stop|finish|wrap up)|close (?:the )?(?:conversation|chat|panel|page|rodge)|nothing else|no more questions|that'?s enough|enough for now|i'?m done here|done)\b[.!]*\s*$/i;

const CONFIRM = /^(yes|yeah|yep|confirm|confirmed|do it|go ahead|apply|correct|that'?s right)\b/;
const CANCEL = /^(no|nope|cancel|stop|forget it|never mind|nevermind|discard)\b/;
const ASKS_UNKNOWN = /(what|which).*(unknown|missing|not known)|what('s| is) unknown/;
const SETS = /\b(set|make|change|use|populate|put|let'?s? (?:use|make)|update)\b/;
const ASKS_CURRENT = /\b(what(?:'s| is| are)|how much is|how high is|tell me|read me|read back)\b/;
const RESUMES = /^\s*(carry on|continue|go on|where were we|next question|back to the questions|ask me again|what was the question)\b/;
/*
 * Asking to be taken through it.
 *
 * Matched before SETS, because "build me a model" contains "make"-adjacent language and
 * "start a new case" would otherwise be read as an instruction with no number in it and
 * handed off to an agent that cannot be reached without a key.
 */
const BUILDS =
  /\b(build (?:me )?(?:a |the )?(?:new )?(?:model|case|project)|start (?:a |the )?new (?:model|case|project)|build (?:it |one )?from scratch|walk me through|take me through|help me build|set (?:it |this )?up from scratch|new project from scratch)\b/;

/*
 * Asking to go back to a question.
 *
 * Roger's ask: "when there is a wrong entry I am not able to ask Rodge to correct it". A
 * misheard total, a region given in haste, a share that was the wrong way round — each
 * was already applied and read back, and the only way to change it was to leave the
 * interview and find the field. So a sentence that says "go back", "change", "correct",
 * "that was wrong" re-opens a question, named or the last one answered, and the interview
 * resumes from where it was once it is answered again.
 *
 * The lead is matched at the start, after any "no" or "wait", so a plain answer that
 * happens to contain "change" ("no change") is not read as a request to go back.
 */
const GOES_BACK =
  /^\s*(?:(?:no|nope|wait|hang on|hold on|actually|sorry|oops|hmm|erm|um|ok|okay|hey|rodge|rodger|roger|rog)[,.!\s]+)*(?:(?<verb>(?:let'?s |can we |could we |can you |could you |please )?(?:go back|goback|go bak|go bag|step back|take me back|take that back|back up|back|rewind|undo(?: that)?|scrap that|previous question|last question|revisit|redo|correct|fix|change|adjust|amend|edit|re-?enter|re-?do))\b|(?<wrong>(?:i (?:gave|said|got|put|entered)|that(?:'s| is| was)|(?:the )?\w+(?: \w+)? (?:is|was|were))(?: the)? wrong\b|wrong answer\b|i meant\b|i mean\b))/i;

/*
 * The verbs that may stand alone and mean the last question. "Go bak", "go bag" and
 * "goback" are what Chrome's recogniser has made of "go back"; "back", "undo" and
 * "previous question" are the other ways people say it. "Change" and "fix" are not here:
 * they need an object.
 */
const BARE_GO_BACK = /\b(go back|goback|go bak|go bag|step back|take me back|take that back|back up|back|rewind|undo|scrap that|previous question|last question|revisit|redo|re-do)\b/i;

/** The words between the lead, the question's name and the answer, when one follows. */
const GO_BACK_FILLER = /^(?:\s*(?:(?:to|the|a|an|is|was|its|it's|it is|should be|should have been|make it|make that|and|please|question|answer|on|of|for)(?![a-z])|[,.:;-])\s*)+/i;

/**
 * Words that can follow a go-back without being an answer to anything. A remainder made
 * only of these re-opens the question rather than answering it.
 */
const NOT_AN_ANSWER =
  /^(?:(?:here|there|now|again|please|then|one|quickly|real quick|for a (?:second|moment|sec)|a (?:second|moment|sec)|ok(?:ay)?|thanks?|thank you|bit|part|thing|for me)(?![a-z])[\s,.!?]*)+$/i;

export interface GoBack {
  /** The question to re-open. */
  step: InterviewStep;
  /** Whatever followed the request, to be read as the new answer; empty when nothing did. */
  remainder: string;
}

/**
 * Is this a request to go back, and to which question?
 *
 * Named questions win; a bare request means the question answered last. A request that
 * names nothing Rodge can place returns null with `named: false` so the caller can say
 * which questions can be re-opened rather than guess one.
 */
export function goBackIn(said: string, state: InterviewState): { back: GoBack | null; asked: boolean } {
  const text = said.trim();
  const lead = text.match(GOES_BACK);
  if (!lead) return { back: null, asked: false };
  // "Correct." on its own is agreement, which `CONFIRM` already reads; it re-opens nothing.
  if (/^correct[.!]?$/i.test(text)) return { back: null, asked: false };
  const named = stepNamedIn(text, (id) => settableByKey(id)?.phrases ?? []);
  let rest = text.slice(lead[0].length);
  if (named) {
    const plain = (s: string) => s.toLowerCase().replace(/[-/]/g, ' ');
    const names = [...(STEP_NAMES[named.id] ?? []), ...(settableByKey(named.id)?.phrases ?? [])].sort((a, b) => b.length - a.length);
    for (const name of names) {
      const at = plain(rest).indexOf(plain(name));
      if (at >= 0) {
        rest = `${rest.slice(0, at)} ${rest.slice(at + name.length)}`;
        break;
      }
    }
  }
  rest = rest.replace(GO_BACK_FILLER, '').trim().replace(/[?.!]+$/, '').trim();
  // "Go back to the exit here": what is left answers nothing, and read as an answer it
  // drew "Sorry — I missed that" on a question that had only just been asked.
  if (NOT_AN_ANSWER.test(rest)) rest = '';
  /*
   * "Go back to the chillers" names a question Rodge does not have. Guessing the last one
   * would re-open the wrong question in silence, so it is asked instead. "I meant forty
   * megawatts" names nothing either, but what follows is an answer, and the question it
   * answers is the last one.
   */
  if (!named && lead.groups?.verb && rest) return { back: null, asked: true };
  /*
   * "Change", "fix", "correct" and the like need an object: "no change" and "fix" alone
   * are not requests to re-open the last question, where "go back" alone is.
   */
  if (!named && !rest && lead.groups?.verb && !BARE_GO_BACK.test(lead.groups.verb)) {
    return { back: null, asked: false };
  }
  const step = named ?? previousStep(state);
  if (!step) return { back: null, asked: true };
  return { back: { step, remainder: rest }, asked: true };
}

/** The question re-opened, said, then asked again — or answered at once when the answer came with the request. */
function goBackTo(session: Session, heard: Heard, back: GoBack, results: ModelResults, now: Date, inputs?: ModelInputs): Reply {
  const at = now.toISOString();
  const reopened: Session = { ...session, pending: null, interview: revisitStep(session.interview, back.step.id) };
  const lead = `Going back to ${STEP_LABELS[back.step.id] ?? back.step.id}.`;
  if (back.remainder) {
    /*
     * The answer came in the same breath. It goes through `respond` on the re-opened
     * session, which is the same path a separate answer takes, so a correction is read,
     * refused, held or applied exactly as an answer would be. The transcript carries the
     * whole sentence as said, and the lead is put in front of whatever Rodge replied.
     */
    const inner = respond(reopened, interpret(back.remainder), results, now, inputs);
    const turns = inner.session.turns.map((t, i, all) => {
      if (i === session.turns.length && t.who === 'you') return { ...t, text: heard.said };
      if (i === all.length - 1 && t.who === 'rodge' && inner.say) return { ...t, text: `${lead} ${inner.say}` };
      return t;
    });
    return { ...inner, say: inner.say ? `${lead} ${inner.say}` : lead, session: { ...inner.session, turns } };
  }
  const say = `${lead} ${askFor(back.step, { inputs: inputs ?? null, state: reopened.interview })}`;
  return {
    session: {
      pending: null,
      turns: [...session.turns, { who: 'you', text: heard.said, at }, { who: 'rodge', text: say, at }],
      interview: reopened.interview,
    },
    say,
    apply: null,
    handoff: null,
  };
}

/**
 * The fields the person answered with a figure of their own, as `section.key` paths.
 *
 * What the populator and the region reseed must never overwrite: an answer accepted from
 * Rodge's offer is an estimate and may be re-seeded; a figure the person gave stands. The
 * first version of the go-back re-ran the populator at the split and wrote the gearing and
 * the price the person had given back to the populator's own — 65 became 53.8 and 190
 * became 160, in silence. This set is what stops that.
 */
function givenPaths(state: InterviewState): Set<string> {
  return new Set(
    state.answered
      .filter((id) => !state.kept.includes(id))
      .map((id) => settableByKey(id))
      .filter((f): f is Settable => Boolean(f))
      .map((f) => `${f.section}.${f.key}`),
  );
}

/** A field's label as it is said: the grid's label first, the hint's, then the key. */
function spokenLabel(path: string): string {
  return fieldLabel(path)?.label ?? FIELD_HINTS[path]?.label ?? path.split('.')[1];
}

/** The questions that can be re-opened, by name, for when a request names none Rodge has. */
function goBackChoices(): string {
  const labels = INTERVIEW.map((s) => STEP_LABELS[s.id] ?? s.id);
  return `${labels.slice(0, -1).join(', ')} or ${labels[labels.length - 1]}`;
}

/**
 * What did that sentence mean?
 *
 * Ordered on purpose. Confirmation and cancellation are matched first and anchored to the
 * start of the utterance, because "no, what is the DSCR" has to cancel a pending change
 * rather than be read as a question that silently leaves it pending. An instruction is
 * matched before a question because "set the gearing" contains "gearing", which is also
 * how somebody asks about it.
 *
 * Phrases are matched longest-first throughout. "min dscr" has to win over "dscr", and
 * "capex per megawatt" over "capex", or every long question collapses into a short one.
 */
export function interpret(said: string): Heard {
  const text = said.toLowerCase().trim();
  if (!text) return { kind: 'nothing', said };

  if (BUILDS.test(text)) return { kind: 'build', said };
  // Before "no" and "stop": "no more questions" is finishing, not refusing.
  if (DONE.test(text)) return { kind: 'done', said };
  if (CONFIRM.test(text)) return { kind: 'confirm', said };
  if (CANCEL.test(text)) return { kind: 'cancel', said };
  if (ASKS_UNKNOWN.test(text)) return { kind: 'unknowns', said };
  if (asksHelp(text)) return { kind: 'help', said };
  if (RESUMES.test(text)) return { kind: 'resume', said };
  // Before the setting grammar, because going somewhere is the clearer intent of a
  // sentence that names a stage and a verb.
  const target = navigationIn(text);
  if (target) return { kind: 'navigate', target, said };
  /*
   * A term asked about is explained, from the lexicon, before anything tries to read a
   * figure out of the sentence. "What is PUE" with no figure in it used to fall through
   * to the hand-off. "What is the PUE", with "the", is the figure and stays a question.
   */
  // Before the lexicon and the metric registry: "how is the equity IRR computed" wants
  // the formula, not the definition and not the figure.
  if (asksWorkbook(text)) return { kind: 'workbook', said };
  const explanation = explainTerm(text);
  if (explanation && !/\bwhat(?:'s| is| are) the\b/.test(text)) return { kind: 'explain', explanation, said };

  if (SETS.test(text)) {
    const region = matchRegion(text);
    if (region) {
      return {
        kind: 'instruction',
        said,
        change: {
          section: 'technical',
          key: 'region',
          value: region,
          spoken: `the region to ${REGIONS[region].label}`,
        },
      };
    }
    const field = longest(SETTABLE, (s) => s.phrases, text);
    if (field) {
      const change = changeFor(field, text);
      if (!change) {
        // An instruction with no number is not an instruction. Handing it off rather than
        // guessing is the only honest option: a zero here would wipe a field.
        return { kind: 'handoff', said };
      }
      return { kind: 'instruction', said, change };
    }
  }

  const metric = longest(METRICS, (m) => m.phrases, text);
  if (metric) return { kind: 'question', metric, said };

  /*
   * An input asked for by name: "what is the UPS efficiency", "what's the gearing". The
   * metric registry answers results; this answers the case as entered, through the same
   * field registry the setting grammar uses, so every settable is also askable.
   */
  if (ASKS_CURRENT.test(text)) {
    const field = longest(SETTABLE, (s) => s.phrases, text);
    if (field) return { kind: 'current', field, said };
  }

  return { kind: 'handoff', said };
}

/** Longest phrase wins, so a specific question is never swallowed by a general one. */
function longest<T>(
  items: readonly T[],
  phrasesOf: (item: T) => readonly string[],
  text: string,
): T | null {
  let best: T | null = null;
  let bestLength = 0;
  for (const item of items) {
    for (const phrase of phrasesOf(item)) {
      if (phrase.length > bestLength && text.includes(phrase)) {
        best = item;
        bestLength = phrase.length;
      }
    }
  }
  return best;
}

function matchRegion(text: string): RegionKey | null {
  let best: RegionKey | null = null;
  let bestLength = 0;
  for (const region of Object.values(REGIONS)) {
    const name = region.label.toLowerCase();
    if (name.length > bestLength && text.includes(name)) {
      best = region.key;
      bestLength = name.length;
    }
  }
  return best;
}

/**
 * A spoken answer turned into a change to one field, or null when no number was heard.
 *
 * Exported because the interview needs exactly this and must not grow a second copy of
 * it. The read-back string is built here too, so a number dictated in an interview is
 * confirmed in the same words as one dictated at a form.
 */
export function changeFor(field: Settable, said: string): Change | null {
  /*
   * An arrangement, matched before any attempt to read a number.
   *
   * Order matters for the same reason the interview's decline guard comes first: "2N+1"
   * contains digits, and reading it as a number would store 21 in a field whose values are
   * "N", "2N" and "2(N+1)". Longest form first, so "2n+1" is never read as "2n".
   */
  if (field.options) {
    const text = said.toLowerCase();
    const match = (candidate: string): { stored: string; length: number } | null => {
      let best: { stored: string; length: number } | null = null;
      for (const [stored, forms] of Object.entries(field.options ?? {})) {
        for (const form of forms) {
          // Bounded, so the bare "n" arrangement does not match the n in "and" or "min".
          const bounded = new RegExp(`(^|[^a-z0-9])${form.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^a-z0-9])`);
          if (bounded.test(candidate) && form.length > (best?.length ?? 0)) best = { stored, length: form.length };
        }
      }
      return best;
    };
    /*
     * The text as said, and as the recogniser writes an arrangement, which is not as
     * said. Where the two readings disagree, the more specific arrangement wins — the
     * one with the longer key. Not "as said first": "for n over 3" contains a bare "n",
     * which is an arrangement, and taking it would have stored N for a person who said
     * 4N/3, a redundancy downgrade from a homophone. And not the longer matched string:
     * "to n plus one" matches the word form "n plus one" as said and the digit form
     * "2n plus 1" as written, and the word form is the longer string and the wrong answer.
     */
    const asSaid = match(text);
    const asWritten = match(arrangementText(text));
    const best = (asWritten?.stored.length ?? 0) > (asSaid?.stored.length ?? 0) ? asWritten?.stored ?? null : asSaid?.stored ?? null;
    if (!best) return null;
    return {
      section: field.section,
      key: field.key,
      value: best,
      spoken: `${field.name} to ${field.optionLabel?.[best] ?? best}`,
    };
  }

  const value = parseSpokenNumber(said);
  if (value === null) return null;
  const stored = storedValue(field, value, said);
  return {
    section: field.section,
    key: field.key,
    value: stored,
    spoken: `${field.name} to ${describe(field, stored)}`,
  };
}

/**
 * A change from a value already in the field's stored unit.
 *
 * `changeFor` parses a spoken phrase and scales it by the unit words inside it. The
 * language layer in `api/_lib/agent/converse.ts` has already done that part and hands back
 * a plain number, so there is nothing left to parse — but the read-back still has to be
 * composed the same way, through the same `describe`, or a figure recovered by the model
 * would be spoken in a different voice from one the parser read.
 *
 * Returns null on anything not finite, so a NaN cannot become a change.
 */
export function changeForStored(field: Settable, stored: number): Change | null {
  if (!Number.isFinite(stored)) return null;
  return {
    section: field.section,
    key: field.key,
    value: stored,
    spoken: `${field.name} to ${describe(field, stored)}`,
  };
}

/** The settable fields, by their stored key, so the interview can name one exactly. */
export function settableByKey(key: string): Settable | undefined {
  return SETTABLE.find((f) => f.key === key);
}

export type { Settable };

function storedValue(field: Settable, value: number, said: string): number {
  if (field.unit === 'mw-or-kw') return Math.round(scaleForLoad(said, value));
  /*
   * A tariff is said in cents and stored in dollars. "Nine cents", "nine fils", "nine" —
   * no retail tariff anywhere is a dollar a kilowatt hour, so a figure of one or more is
   * cents whether or not the word was said, and the read-back says "cents" so a listener
   * who meant something else hears it. A fraction is already in dollars.
   */
  if (field.unit === 'usd-per-kwh') return /\b(cents?|fils|¢)\b/i.test(said) || value >= 1 ? value / 100 : value;
  return value;
}

/** How a value is read back, with its units, so a mishearing is audible. */
function describe(field: Settable, value: number): string {
  switch (field.unit) {
    case 'mw-or-kw':
      return `${value.toLocaleString('en-US')} kilowatts`;
    case 'percent':
      return `${value} percent`;
    case 'years':
      return `${value} years`;
    case 'usd':
      return `${value} US dollars`;
    case 'usd-per-kwh':
      return `${Number((value * 100).toFixed(2))} cents a kilowatt hour`;
    default:
      return String(value);
  }
}

/* ------------------------------------------------------------------- answering */

/** The engine's output, shaped as the recorded call a `ValueRef` resolves against. */
export function asRecordedCall(results: ModelResults): RecordedCall {
  return { id: 'model', tool: 'run_model', result: results };
}

export type Spoken =
  | { ok: true; text: string }
  | { ok: false; text: string; why: string };

/**
 * Build what Rodge says about one figure, or refuse to say anything.
 *
 * Through `renderStatement`, which is the whole point: the lead and tail are prose and are
 * linted for digits, the figure is a reference, and a path that does not resolve produces
 * a refusal rather than a sentence with a hole in it. A voice interface that said "the
 * minimum DSCR is" and trailed off would be better than one that invented the rest, and
 * this does neither — it says it could not answer.
 */
export function answerFor(
  metric: MetricQuery,
  results: ModelResults,
  /*
   * The inputs, so an empty case can be said to be empty.
   *
   * Optional, because every other caller has a real case. Without it a blank model
   * answered sixteen questions with zeros — "revenue at run rate is zero dollars a year",
   * "equity pays back in zero years" — each of which is an absence wearing the clothes of
   * a measurement, and all of which are better answered once, honestly.
   *
   * This is the case-level guard; `zeroMeansUnset` above is the field-level one, for a
   * case that has a load but no cost basis. Two granularities because the two situations
   * are different and conflating them would mean either over-reporting on a real case or
   * under-reporting on an empty one.
   */
  inputs?: ModelInputs,
): Spoken {
  if (inputs && isBlank(inputs)) {
    const loadKw = Math.max(0, inputs.technical.dlcLoadKw) + Math.max(0, inputs.technical.airLoadKw);
    /*
     * A case with a load but no horizon is not empty, and saying so mid-interview — the
     * load is the third answer, the horizon the sixth — told the person the figure they
     * had just given was not there. The load itself is answerable; everything else waits
     * on the horizon, and the line says which.
     */
    if (loadKw > 0 && metric.key !== 'itLoad') {
      return {
        ok: true,
        text: 'The load is in, but the model horizon is not set yet, so nothing has been run. Give me the number of years and I will have figures.',
      };
    }
    if (loadKw <= 0) {
      return {
        ok: true,
        text: 'This case is empty — nothing has been entered yet, so there is no figure to report. Tell me the load to start, or enter it on the Architecture stage.',
      };
    }
  }

  /*
   * A hall at zero occupancy earns nothing, and every money figure struck on nothing is
   * a confident wrong answer: the cover ratio of a case built by the interview read as
   * minus a third, and Rodge said so as though it were a measurement. The absence is
   * named instead, with the field that would settle it.
   * After the empty-case guard, so an empty case is still called empty, once.
   */
  if (inputs && EARNS.has(metric.key) && earnsNothing(inputs)) {
    return {
      ok: true,
      text: `${capitalise(readable(metric.key))} is unknown: the stabilised occupancy is zero, so the hall earns nothing. Tell me the occupancy, or set it on the Assumptions stage.`,
    };
  }

  /*
   * A zero that is really an absence is said as an absence.
   *
   * Checked before the statement is built, because once it is built there is nothing left
   * to distinguish a measured zero from an unentered one — and the figure is about to be
   * spoken, which is the one place a wrong number can never be caught afterwards.
   */
  if (metric.zeroMeansUnset) {
    const probe = resolveRef({ call: 'model', path: metric.path, format: metric.format }, [
      asRecordedCall(results),
    ]);
    if (probe.ok && probe.value === 0) {
      return {
        ok: true,
        text: `${metric.lead}unknown, because ${metric.unsetBecause ?? 'the inputs it depends on have not been entered'}.`,
      };
    }
  }

  const fragments: Fragment[] = [
    { text: metric.lead },
    { ref: { call: 'model', path: metric.path, format: metric.format } },
    { text: metric.tail ?? '.' },
  ];
  const rendered = renderStatement(fragments, [asRecordedCall(results)]);
  if (!rendered.ok) {
    const why = [
      ...rendered.lint.map(lintReason),
      ...rendered.wrong.map((w) => w.detail),
      ...rendered.unresolved.map((u) => u.detail),
    ].join('; ');
    return {
      ok: false,
      text: `I cannot answer that from this case. ${metric.path} did not resolve, so I will not say a number for it.`,
      why,
    };
  }
  return { ok: true, text: rendered.text };
}

/**
 * Which headline figures are unknown on this case.
 *
 * Deliberately names them rather than counting them. A count is a quantity, the lint
 * rejects quantities in prose, and there is no engine path that returns "how many of my
 * outputs are null" — so the honest sentence lists the names and leaves the arithmetic to
 * the person. Which is also the more useful sentence: "three are unknown" tells nobody
 * what to go and fill in.
 */
export function unknownsIn(
  results: ModelResults,
  /*
   * Injectable so the guard below can be tested at all.
   *
   * A mutation that reported an unresolvable path as an unknown survived the whole suite,
   * because every entry in the real registry resolves — which is asserted elsewhere and
   * is the right thing to assert. The distinction the guard draws is real and worth
   * keeping: a path that does not resolve is a defect in this file, not a gap in the
   * user's case, and telling somebody their DSCR is unknown when the truth is that a
   * developer mistyped a path sends them to fill in a field that was never the problem.
   */
  metrics: readonly MetricQuery[] = METRICS,
  /** Passed through so an empty case is reported as empty rather than as all-unknown. */
  inputs?: ModelInputs,
): string[] {
  const call = asRecordedCall(results);
  const names: string[] = [];
  for (const metric of metrics) {
    const rendered = renderStatement(
      [{ ref: { call: 'model', path: metric.path, format: metric.format } }],
      [call],
    );
    // An unresolved path is a defect in this registry, not an unknown on the case, so it
    // is not reported here as one.
    //
    // `answerFor` is asked rather than `renderStatement` alone, so that a figure whose
    // zero means "unset" is listed here too. Otherwise "what is unknown" would answer
    // differently from the question about the figure itself, and the two disagreeing is
    // worse than either being wrong on its own.
    const spoken = answerFor(metric, results, inputs);
    if (spoken.ok && spoken.text.includes('unknown')) names.push(metric.key);
    void rendered;
  }
  return names;
}

/* ------------------------------------------------------------------ the session */

export interface Turn {
  who: 'you' | 'rodge';
  text: string;
  at: string;
}

export interface Session {
  /** A change heard but not yet applied. Nothing is written while this is set. */
  pending: Change | null;
  turns: Turn[];
  /** The guided build, when one is running. */
  interview: InterviewState;
  /** True after "I'm done", while Rodge waits to hear which stage to open. */
  closing?: boolean;
}

export const emptySession = (): Session => ({
  pending: null,
  turns: [],
  interview: idleInterview(),
  closing: false,
});

export interface Reply {
  /** Where the person asked to go, when they did. The app moves; the grammar only says so. */
  navigate?: NavigateTarget | null;
  /** The conversation is over: the app closes the panel and the microphone once this is spoken. */
  close?: boolean;
  session: Session;
  /** What to speak, or nothing. */
  say: string | null;
  /**
   * Changes to apply now, having been confirmed.
   *
   * A list rather than one change because a single answer can settle more than one field:
   * the interview's split question turns "seventy percent" into both halves of the load.
   * They are applied in order, through the same `patch` a form field uses, which is a
   * functional update — so the second cannot overwrite the first.
   */
  apply: readonly Change[] | null;
  /** An utterance to hand to the agent, because this file could not answer it. */
  handoff: string | null;
  /** A question about the workbook, for the hook to answer from the workbook's index once it is built. */
  workbook?: string | null;
}

/* ------------------------------------------------------- the language layer's answer */

/**
 * What the language layer in `api/_lib/agent/converse.ts` came back with.
 *
 * Declared here rather than in `client.ts` so that deciding what to DO with it is a pure
 * function in this file, testable with no network, no hook and no browser — which is the
 * same reason `respond` lives here. `client.ts` imports this type; the dependency does not
 * run the other way.
 */
export type ConverseOutcome =
  | { kind: 'value'; key: string; value: number }
  | { kind: 'answer'; text: string }
  /** A meaning in prose, gated on the server to carry no digit. */
  | { kind: 'explain'; text: string }
  | { kind: 'unclear'; why: string };

/** What the caller should do about it. */
export type HandoffAction =
  /** Say this. `pending` is a change held for confirmation, never applied. */
  | { kind: 'say'; text: string; pending: Change | null }
  /** Nothing to say and nowhere to send it. Kept for the type; no longer produced. */
  | { kind: 'panel' };

/**
 * Decide what one conversational turn is worth, before any of it is said.
 *
 * Pure, and separate from the hook, because this is where the hybrid's judgement lives and
 * a judgement wired into a `useCallback` can only be tested through a browser. The hook is
 * left as the part that cannot be tested any other way: a promise and two setState calls.
 *
 * `fallbackSay` is the reworded question `respond` already composed. It is what gets said
 * when the model had nothing usable — including when there is no model at all, which
 * arrives here as `unclear` and is why a deployment without a key behaves exactly as it
 * did before any of this existed.
 */
export function actOnConverse(
  outcome: ConverseOutcome,
  fallbackSay: string | null,
): HandoffAction {
  if (outcome.kind === 'answer') {
    // Already rendered through `renderStatement` on the server, so every figure in it
    // resolved against the engine's own result and no digit reached it as prose.
    return { kind: 'say', text: outcome.text, pending: null };
  }

  if (outcome.kind === 'explain') {
    // Gated on the server to carry no digit; checked again here, because a figure said
    // out loud cannot be unsaid and the gate is cheap.
    if (/\d/.test(outcome.text) || !outcome.text.trim()) {
      return fallbackSay ? { kind: 'say', text: fallbackSay, pending: null } : { kind: 'say', text: helpLine(), pending: null };
    }
    return { kind: 'say', text: outcome.text, pending: null };
  }

  if (outcome.kind === 'value') {
    const field = settableByKey(outcome.key);
    const change = field ? changeForStored(field, outcome.value) : null;
    /*
     * HELD, not applied.
     *
     * The interview writes a parsed answer straight into the case, because the parser is
     * deterministic and its read-back is exact. A figure reconstructed from a sentence the
     * parser could not read is a weaker claim and is treated as one: it costs a "yes", the
     * same confirmation every dictated change to a live case already goes through.
     *
     * A key naming no real field falls through to the fallback rather than being trusted.
     */
    if (change) {
      return {
        kind: 'say',
        text: `I think you mean ${change.spoken}. Say yes and I will set it.`,
        pending: change,
      };
    }
  }

  if (fallbackSay) return { kind: 'say', text: fallbackSay, pending: null };
  /*
   * Said, not handed to the panel. The panel's agent needs the same key the language
   * layer does, so on a deployment without one "I have put it in the panel for you" sent
   * the person to a second dead end — and on one with it, a sentence the model itself
   * found unreadable will not read better there. What helps is the list of things that
   * can be heard. The caller swaps in the shorter line when this one was just said.
   */
  return { kind: 'say', text: helpLine(), pending: null };
}

/**
 * What Rodge says before asking again, and it changes with each miss.
 *
 * A fixed "I did not catch a figure in that" in front of a fixed question is a loop with
 * no information in it: nothing about the second attempt tells the person that the second
 * attempt is happening, so they repeat themselves and so does Rodge. Admitting it is the
 * thing that makes the reword land.
 */
function missNote(attempts: number): string {
  if (attempts <= 1) return 'Sorry — I missed that.';
  if (attempts === 2) return 'Still not getting it, and that is on me.';
  return 'I am clearly not hearing this one.';
}

/** Sentence case for a read-back fragment that was written to sit mid-sentence. */
function capitalise(text: string): string {
  const trimmed = text.replace(/^the /, 'The ');
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

/**
 * One turn of the conversation.
 *
 * Pure, so the whole grammar can be driven in a test without a microphone, a speaker or a
 * browser — which matters more here than usual, because the Web Speech API cannot be
 * exercised headlessly and this is therefore the only place the behaviour can be proven.
 */
export function respond(
  session: Session,
  heard: Heard,
  results: ModelResults,
  now: Date = new Date(),
  inputs?: ModelInputs,
  /** Approved knowledge for this case's client and the shared base; overlaid where the populator fills. */
  knowledge?: ConversationKnowledge,
): Reply {
  const at = now.toISOString();
  const withYou = (text: string): Turn[] => [...session.turns, { who: 'you', text, at }];

  const reply = (turns: Turn[], say: string, over: Partial<Reply> = {}): Reply => ({
    session: {
      pending: null,
      turns: [...turns, { who: 'rodge', text: say, at }],
      interview: session.interview,
    },
    say,
    apply: null,
    handoff: null,
    ...over,
  });

  /*
   * Finishing: "I'm done", then which stage to open, then the panel and the microphone
   * close. A stage named with or without a verb opens; "none" just closes; anything else
   * is asked once more, with the way out named, so this cannot become the loop the help
   * text was. A build request cancels the closing, because it is plainly not done.
   */
  if (session.closing && heard.kind !== 'build') {
    const target = navigationIn(heard.said) ?? stageNamedIn(heard.said);
    const ended = { ...session.interview, active: false };
    if (target) {
      const say = `Opening ${stageLabel(target)}. I am here when you need me — press Talk, or say my name.`;
      return {
        session: { pending: null, turns: [...withYou(heard.said), { who: 'rodge', text: say, at }], interview: ended, closing: false },
        say,
        apply: null,
        handoff: null,
        navigate: target,
        close: true,
      };
    }
    if (/\b(none|no|nothing|nowhere|neither|just close|close|stay|here|this one)\b/i.test(heard.said)) {
      const say = 'Closing. Press Talk, or say my name, when you need me.';
      return {
        session: { pending: null, turns: [...withYou(heard.said), { who: 'rodge', text: say, at }], interview: ended, closing: false },
        say,
        apply: null,
        handoff: null,
        close: true,
      };
    }
    const out = reply(withYou(heard.said), `Which one? ${stageChoices()}. Or say "none" and I will just close.`);
    return { ...out, session: { ...out.session, closing: true } };
  }

  if (heard.kind === 'done') {
    const kept = session.interview.active ? 'I have kept what you gave me; the rest is yours to set on the stages. ' : '';
    const say = `${kept}Which stage shall I open — ${stageChoices()}? Or say "none" and I will just close.`;
    return {
      session: { pending: null, turns: [...withYou(heard.said), { who: 'rodge', text: say, at }], interview: abandonInterview(session.interview), closing: true },
      say,
      apply: null,
      handoff: null,
    };
  }

  /*
   * The interview takes precedence over the ordinary grammar while it is running.
   *
   * Rodge asked a question; the next thing said is the answer to it. Routing that through
   * `interpret` first would read "forty-eight megawatts" as nothing at all, and "Frankfurt"
   * as nothing at all, because neither is a question or an instruction — they are answers,
   * and only the step that is waiting knows what they mean.
   *
   * Two exceptions, both deliberate: a build request restarts the interview, and anything
   * matching the stop words abandons it. Without the second, a user who changed their mind
   * would be asked the same ten questions until they closed the microphone.
   */
  /*
   * Going back to a question, during the interview or after it.
   *
   * Checked before the interview reads the sentence as an answer, because "change the
   * total to forty megawatts" said while the gearing is being asked is not a gearing of
   * forty. A dictated change with a figure keeps its own path (read back, held for a
   * yes); a yes or no with something pending answers the pending change; "carry on" is
   * the resume it always was. Everything else that asks to go back, goes back.
   */
  const canGoBack =
    session.interview.answered.length > 0 &&
    heard.kind !== 'build' &&
    heard.kind !== 'instruction' &&
    heard.kind !== 'resume' &&
    !(session.pending && (heard.kind === 'confirm' || heard.kind === 'cancel'));
  if (canGoBack) {
    const { back, asked } = goBackIn(heard.said, session.interview);
    if (back) return goBackTo(session, heard, back, results, now, inputs);
    if (asked) return reply(withYou(heard.said), `Which question? I can go back to ${goBackChoices()}.`);
  } else if (session.interview.active && session.interview.answered.length === 0 && heard.kind !== 'build' && goBackIn(heard.said, session.interview).asked) {
    const first = currentStep(session.interview);
    return reply(withYou(heard.said), `Nothing to go back to yet. ${first ? askFor(first, { inputs: inputs ?? null, state: session.interview }) : ''}`.trim());
  }

  if (session.interview.active && heard.kind !== 'build') {
    const step = currentStep(session.interview);
    if (step) {
      /*
       * A corrected answer waiting on a "yes".
       *
       * After the interview has finished the case is live, so a re-opened question's
       * answer is read back and held, like any dictated change. The "yes" applies every
       * change the answer carried — a corrected split carries both loads, the capacities
       * and the re-filled estimates — and the interview carries on from where it was.
       */
      if (session.interview.held) {
        const held = session.interview.held;
        if (heard.kind === 'confirm') {
          const moved = recordAnswer(session.interview, held.stepId);
          const next = currentStep(moved);
          const note = held.note ? ` ${held.note}` : '';
          // Read off the case with the held change applied, for the same reason as the
          // first closing: the stops are those of the case that will exist, not the last one.
          const closing = next ? null : closeOrReopen(moved, withChanges(inputs, held.changes), 'again');
          // "Back to where we were" only after a re-opened question; a held answer in the
          // first pass through the questions simply moves on to the next one.
          const tail = next
            ? `${session.interview.confirm ? 'Back to where we were: ' : ''}${askFor(next, { inputs: inputs ?? null, state: moved })}`
            : closing!.text;
          const say = `Done. I have set ${held.spoken}.${note} ${tail}`;
          return {
            session: { pending: null, turns: [...withYou(heard.said), { who: 'rodge', text: say, at }], interview: closing ? closing.interview : moved },
            say,
            apply: held.changes,
            handoff: null,
          };
        }
        if (heard.kind === 'cancel') {
          const kept = dropHeld(session.interview);
          const out = reply(withYou(heard.said), `Dropped. Nothing was changed. ${askFor(step, { inputs: inputs ?? null, state: kept })}`);
          return { ...out, session: { ...out.session, interview: kept } };
        }
      }

      /*
       * A dictated change in the middle of the interview is a change, not an answer: it
       * is read back and held for a yes, exactly as outside the interview, and the open
       * question waits. "Yes" and "no" with a change pending answer the change; "no"
       * with nothing pending is the stop word it always was.
       */
      if (heard.kind === 'instruction') {
        const say = `${capitalise(heard.change.spoken)} — yes or no?`;
        return {
          session: { pending: heard.change, turns: [...withYou(heard.said), { who: 'rodge', text: say, at }], interview: session.interview },
          say,
          apply: null,
          handoff: null,
        };
      }
      if (heard.kind === 'confirm' && session.pending) {
        const change = session.pending;
        const again = askFor(step, { inputs: inputs ?? null, state: session.interview });
        const out = reply(withYou(heard.said), `Done. I have set ${change.spoken}. ${again}`);
        return { ...out, apply: [change] };
      }
      if (heard.kind === 'cancel' && session.pending) {
        const again = askFor(step, { inputs: inputs ?? null, state: session.interview });
        return reply(withYou(heard.said), `Dropped. Nothing was changed. ${again}`);
      }
      if (heard.kind === 'cancel') {
        const out = reply(
          withYou(heard.said),
          'Stopped. I have kept what you already gave me, and you can set the rest yourself or ask me to carry on.',
        );
        return { ...out, session: { ...out.session, interview: abandonInterview(session.interview) } };
      }

      /*
       * A question in the middle of the interview is a question, not an answer.
       *
       * Every sentence used to be read as the answer to the open step, so "what does N plus
       * one mean" was parsed for a load and became a one-megawatt hall. Now anything the
       * grammar reads as a question, an explanation, a navigation or a request for help is
       * handled as that, the step is asked again at the end, and the miss count does not
       * move — the person did not miss, they asked. A question-shaped sentence the grammar
       * cannot read is offered to the language layer with the step still open, and the
       * fallback says it could not be answered rather than pretending it was a bad answer.
       */
      if (heard.kind === 'resume') {
        return reply(withYou(heard.said), `Where we were: ${askFor(step, { inputs: inputs ?? null, state: session.interview })}`);
      }
      const aside = heard.kind === 'question' || heard.kind === 'explain' || heard.kind === 'workbook' || heard.kind === 'navigate' || heard.kind === 'help' || heard.kind === 'unknowns' || heard.kind === 'current';
      if (aside || (QUESTION_LIKE.test(heard.said) && heard.kind === 'handoff')) {
        const again = askFor(step, { inputs: inputs ?? null, state: session.interview });
        if (heard.kind === 'navigate') {
          const out = reply(withYou(heard.said), `${navigationLine(heard.target)} I will keep the questions where they are; say "carry on" when you are back.`);
          return { ...out, navigate: heard.target };
        }
        const answered = aside ? asideLine(heard, results, inputs) : null;
        if (answered) return reply(withYou(heard.said), `${answered} ${again}`);
        return { ...reply(withYou(heard.said), `I cannot answer that one myself. ${again}`), handoff: heard.said };
      }

      const ctx = {
        inputs: inputs ?? null,
        state: session.interview,
        // The rate the deployment will use, so a split Rodge writes covers its own heats.
        // Hybrid's rate, because the split step writes hybrid; the platform still wins.
        capturePct: inputs ? captureRate('hybrid', inputs.technical.platformId) : undefined,
        // The seed the cost basis would strike for that hybrid hall, through the same
        // function the stage and the reseed action use, so Rodge cannot seed a different
        // figure from the one the screen would show.
        // The rest of the case, from the brief those three answers make, as quiet
        // changes through the same per-field writer a form uses. The populator's own
        // `inputs` is not applied wholesale: that would be a second write path.
        populate: inputs
          ? (dlcKw: number, airKw: number) => {
              const total = dlcKw + airKw;
              if (!(total > 0)) return null;
              const result = populateProject({
                projectName: inputs.technical.projectName?.trim() || `${REGIONS[inputs.technical.region].label} ${(total / 1000).toFixed(0)} MW`,
                region: inputs.technical.region,
                itLoadMw: total / 1000,
                liquidSharePct: (dlcKw / total) * 100,
                platformId: inputs.technical.platformId || undefined,
              });
              /*
               * Every figure the populator wrote, not only the ones it lists.
               *
               * It lists twenty-nine fields with a basis each and writes forty-odd more into
               * the case with none — occupancy, utilisation, the exit year and multiple, the
               * escalations, the operating lines, the loop temperatures. The New project page
               * applies the whole case; this path applied the list, so a hall built by voice
               * had no occupancy, no exit and no escalation, and Rodge quoted a negative cover
               * on it. Both paths now write the same case. A listed field carries the
               * populator's basis; an unlisted one is recorded as the estimate it is, with
               * the gap named, so the grid shows it rather than hiding it.
               */
              const changes: Change[] = [];
              const at = new Date().toISOString();
              const listed = new Map(result.fields.map((f) => [f.path, f]));
              const blank = blankInputs(inputs.technical.region);
              // Answers given as figures stand; the populator fills around them. Matters on
              // a re-run after the total was corrected, when the money has been answered.
              const given = givenPaths(session.interview);
              for (const section of FIELD_SECTIONS) {
                const written = result.inputs[section] as unknown as Record<string, unknown>;
                const empty = blank[section] as unknown as Record<string, unknown>;
                for (const key of Object.keys(written)) {
                  const path = `${section}.${key}`;
                  // The region is the interview's own first answer and carries the climate
                  // through its own write path; writing it here would be a second one.
                  if (path === 'technical.region' || given.has(path)) continue;
                  const value = written[key];
                  if (typeof value !== 'number' && typeof value !== 'string') continue;
                  const f = listed.get(path);
                  if (!f && value === empty[key]) continue;
                  // Floating noise off the populator's arithmetic (56.00000000000001) is not a figure.
                  const clean = typeof value === 'number' ? Math.round(value * 1e6) / 1e6 : value;
                  const origin: LedgerEntry = f
                    ? populateEntry(f, at)
                    : { basis: 'estimated', source: 'Populator default for the region; no per-field basis recorded. The New project page writes the same figure.', agent: 'populate', at };
                  changes.push({ section, key, value: clean, spoken: f?.label ?? key, quiet: true, origin });
                }
              }
              // Approved knowledge replaces the populator's figure where one applies, cited.
              const known = withKnowledge(changes, knowledge, { region: inputs.technical.region, given, at: now });
              return {
                changes: known.changes,
                written: known.changes.length,
                estimates: known.changes.filter((c) => c.origin?.basis === 'estimated').length,
                fromKnowledge: known.supplied,
              };
            }
          : undefined,
        documentsLine: () => (inputs ? spokenDocumentList(inputs) : null),
        /*
         * A region given again, after the case was filled for the first one.
         *
         * `withRegion` carries the climate; nothing carries the tariff, tax, cost index,
         * price, land, water and grid intensity the populator seeded for the old region.
         * They are re-seeded here from the same populator, for the new region, except
         * where the person gave a figure of their own — a tariff they stated stands; a
         * tariff they let Rodge estimate follows the region. Quiet, and said once.
         */
        reseedRegion: inputs
          ? (region: RegionKey) => {
              const t = inputs.technical;
              const total = t.dlcLoadKw + t.airLoadKw;
              if (!(total > 0)) return null;
              const result = populateProject({
                projectName: t.projectName?.trim() || `${REGIONS[region].label} ${(total / 1000).toFixed(0)} MW`,
                region,
                itLoadMw: total / 1000,
                liquidSharePct: (t.dlcLoadKw / total) * 100,
                platformId: t.platformId || undefined,
              });
              const given = givenPaths(session.interview);
              const at = new Date().toISOString();
              const listed = new Map(result.fields.map((f) => [f.path, f]));
              const changes: Change[] = [];
              for (const path of REGION_SEEDED) {
                // The region itself is the answer; the design day travels with it through `withRegion`.
                if (path === 'technical.region' || path === 'technical.designDryBulbC' || given.has(path)) continue;
                const [section, key] = path.split('.') as [string, string];
                const value = (result.inputs[section as keyof ModelInputs] as unknown as Record<string, unknown>)[key];
                if (typeof value !== 'number' && typeof value !== 'string') continue;
                const f = listed.get(path);
                const origin: LedgerEntry = f
                  ? populateEntry(f, at)
                  : { basis: 'estimated', source: 'Populator default for the region; no per-field basis recorded. The New project page writes the same figure.', agent: 'populate', at };
                changes.push({ section: section as Change['section'], key, value, spoken: spokenLabel(path), quiet: true, origin });
              }
              if (changes.length === 0) return null;
              // The new region's approved knowledge, where it has any, in place of its estimates.
              const known = withKnowledge(changes, knowledge, { region, given, at: now });
              const names = known.changes.map((c) => spokenLabel(`${c.section}.${c.key}`).toLowerCase());
              const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0];
              const stood = [...given].length ? ' The figures you gave me stand.' : '';
              const fromKnowledge = known.supplied ? ` ${known.supplied === 1 ? 'One is' : `${known.supplied} are`} from your knowledge base, cited.` : '';
              /*
               * Which of them are estimates, said truly. This read "as estimates" for all of
               * them, while the grid intensity re-seeded with them is Ember's published figure
               * — and a cited knowledge figure may be published or derived too.
               */
              const firm = known.changes.filter((c) => c.origin?.basis !== 'estimated').map((c) => spokenLabel(`${c.section}.${c.key}`).toLowerCase());
              const firmList = firm.length > 1 ? `${firm.slice(0, -1).join(', ')} and ${firm[firm.length - 1]}` : firm[0];
              const bases =
                firm.length === 0
                  ? ', as estimates.'
                  : firm.length === known.changes.length
                    ? ', each from a published or derived source.'
                    : `. The ${firmList} ${firm.length === 1 ? 'rests' : 'rest'} on a published or derived source; the rest are estimates.`;
              return { changes: known.changes, note: `The ${list} now follow ${REGIONS[region].label}${bases}${fromKnowledge}${stood}` };
            }
          : undefined,
        seedMechanicalRate: inputs
          ? (dlcKw: number, airKw: number) => {
              const total = dlcKw + airKw;
              if (!(total > 0)) return null;
              const capture = captureRate('hybrid', inputs.technical.platformId) / 100;
              const profile = hybridProfile((dlcKw * capture) / total, dlcKw / total);
              return derivedCostBasis(
                inputs.technical.region,
                profile,
                inputs.technical.electricalRedundancy,
                inputs.technical.mechanicalRedundancy,
              ).mechanicalUsdPerMw;
            }
          : undefined,
      };
      const outcome = interviewAnswerFor(
        step,
        heard.said,
        (key, said) => {
          const field = settableByKey(key);
          return field ? changeFor(field, said) : null;
        },
        parseSpokenNumber,
        ctx,
      );

      if (outcome.kind === 'unclear') {
        /*
         * Asked again, not stored. The step is NOT recorded, so nothing moves on and
         * nothing is written — a zero here is a number nobody chose, which is the defect
         * this repository has paid for more than once.
         *
         * What IS recorded is the failed attempt, so the question comes back reworded and
         * then with a way out of it. Asking the identical sentence a third time is how
         * this interview used to stall: nothing in the loop ever changed, so nothing the
         * person did could change it either.
         */
        const tried = noteAttempt(session.interview);
        // A reason, when the answer was read and cannot stand, replaces the miss note:
        // "that leaves four megawatts on neither path" is more use than "I did not catch that".
        const out = reply(
          withYou(heard.said),
          `${outcome.why ?? missNote(tried.attempts)} ${askFor(step, { ...ctx, state: tried })}`,
        );
        return {
          ...out,
          session: { ...out.session, interview: tried },
          /*
           * Offered to the language layer, with the reworded question kept in `say` as the
           * fallback.
           *
           * This file stays a parser: it has decided it cannot read the answer, and that
           * decision stands. What the handoff adds is one attempt at understanding the
           * sentence anyway — "about eight and a half cents", or a question asked instead
           * of an answer — before the reword is spoken. The caller speaks whichever it
           * gets, so a deployment with no key behaves exactly as it did.
           */
          handoff: heard.said,
        };
      }

      /*
       * A captured figure does not move the interview's answered list on its own terms —
       * it is answered, but nothing is written to the model. The total IT load is the only
       * one of these: the engine stores the two halves and derives the total, so there is
       * no field for it, and the next question needs it.
       */
      if (outcome.kind === 'capture') {
        const held = captureValue(session.interview, outcome.key, outcome.value);
        const moved = recordAnswer(held, step.id);
        const next = currentStep(moved);
        const lead = `${capitalise(outcome.spoken)}.`;
        const say = next
          ? `${lead} ${askFor(next, { ...ctx, state: moved })}`
          : `${lead} ${closingLine(inputs ?? null)}`;
        const out = reply(withYou(heard.said), say);
        return { ...out, session: { ...out.session, interview: moved }, apply: null };
      }

      /*
       * In confirm mode — a question re-opened after the interview had finished — a
       * change is held for a "yes" rather than applied, because by now there is a live
       * case to overwrite. The first visible change stands in as the pending one so the
       * on-screen Apply and Drop buttons work; the "yes" applies the whole list.
       */
      if (outcome.kind === 'change' && (session.interview.confirm || outcome.confirm)) {
        const visible = outcome.changes.filter((c) => !c.quiet);
        const spoken = visible.map((c) => c.spoken).join(' and ');
        // A question the answer itself raises is asked in place of the bare "yes or no".
        const say = outcome.confirm ? `${capitalise(spoken)}. ${outcome.confirm}` : `${capitalise(spoken)} — yes or no?`;
        const held = holdAnswer(session.interview, { stepId: step.id, changes: outcome.changes, spoken, note: outcome.note });
        return {
          session: { pending: visible[0] ?? outcome.changes[0], turns: [...withYou(heard.said), { who: 'rodge', text: say, at }], interview: held },
          say,
          apply: null,
          handoff: null,
        };
      }

      // A declined question is kept as it stands, exactly like an accepted offer: it is not
      // a figure the person gave, so the populator may still fill it. Counting a skip as
      // given left the design ambient at zero on a voice-built case (2026-10-18).
      const moved = recordAnswer(session.interview, step.id, outcome.kind === 'accept' || outcome.kind === 'skip');
      const next = currentStep(moved);
      const lead =
        outcome.kind === 'skip'
          ? 'Leaving that one unset.'
          : outcome.kind === 'accept'
            ? `Keeping ${outcome.spoken}.`
            : `${capitalise(
                outcome.changes
                  .filter((c) => !c.quiet)
                  .map((c) => c.spoken)
                  .join(' and '),
              )}.`;
      const note = outcome.kind === 'change' && outcome.note ? ` ${outcome.note}` : '';
      // After a re-opened question, the next unanswered one is where the interview was.
      const resumed = next && INTERVIEW.indexOf(next) !== INTERVIEW.indexOf(step) + 1;
      // The case the closing line describes is the case once THIS answer lands. Read off
      // the inputs before it, the line named the exit year as blocking in the same breath
      // as the answer that cleared it (Kuwait City, 2026-10-16), and sent the session into
      // the help line asking for a figure it already had.
      const closing = next ? null : closeOrReopen(moved, withChanges(inputs, outcome.kind === 'change' ? outcome.changes : []), 'first');
      const tail = next
        ? `${resumed ? 'Back to where we were: ' : ''}${askFor(next, { ...ctx, state: moved })}`
        : closing!.text;
      const out = reply(withYou(heard.said), `${lead}${note} ${tail}`);
      return {
        ...out,
        session: { ...out.session, interview: closing ? closing.interview : moved },
        /*
         * Applied now rather than held pending, and this is a deliberate departure from
         * the rule everywhere else in this file.
         *
         * A dictated change to a live case is read back and held, because a misheard
         * number would overwrite something somebody meant. In an interview there is
         * nothing yet to overwrite, and confirming every answer would double the
         * interview into twice as many turns of "yes". What replaces the confirmation is
         * that every answer is read back in the same breath as the next question — the
         * `lead` above — and lands in a visible field. A wrong figure is heard
         * immediately and corrected by saying so.
         *
         * A list rather than one change, because the split writes both halves of the load
         * at once. They are applied in order through the same `patch`, which is a
         * functional update, so the second cannot clobber the first.
         */
        apply: outcome.kind === 'change' ? outcome.changes : null,
      };
    }
  }

  switch (heard.kind) {
    case 'nothing':
      return { session, say: null, apply: null, handoff: null };

    case 'build': {
      const started = beginInterview();
      const first = currentStep(started);
      const opening = first ? askFor(first, { inputs: inputs ?? null, state: started }) : '';
      /*
       * The opening narrative: four parts, one or two sentences each, then the first
       * question. Capabilities (what he sizes, prices and runs), methodology (asks only
       * for what cannot be derived, and every figure carries a basis), outcomes (the case
       * a lender checks), and how to interact (the three steering words, and that any
       * figure or term can be asked for). It does not list the questions: the owner found
       * the list of categories mechanical, and the conversation-design guidance behind
       * reports/Rodge opening narrative design.md is one line of expectation, then hand
       * the turn back. No digit anywhere before the question, and under a minute spoken.
       */
      const say =
        `Rodge here. ` +
        `I size a data centre from its load and cooling, build the electrical and mechanical plant around it, ` +
        `price the build and the running cost, and run the project finance. ` +
        `I ask only for what cannot be derived, derive the rest, and give every figure a basis: published, derived, or an estimate flagged as one. ` +
        `You get a full case, capex, opex, debt cover, returns and exit value, with every assumption traceable, ready for a lender to check. ` +
        `Answer in your own units. ` +
        `Say "skip" to pass a question, "go back" to change an answer, or "stop" to take over, and ask me for any figure, term or formula. ${opening}`.trim();
      const out = reply(withYou(heard.said), say);
      return { ...out, session: { ...out.session, interview: started } };
    }

    case 'confirm': {
      if (!session.pending) {
        return reply(withYou(heard.said), 'There is nothing waiting for me to apply.');
      }
      const change = session.pending;
      const out = reply(withYou(heard.said), `Done. I have set ${change.spoken}.`);
      return { ...out, apply: capacityAsHeat(change, inputs) };
    }

    case 'cancel': {
      if (!session.pending) {
        return reply(withYou(heard.said), 'Nothing was pending, so there was nothing to drop.');
      }
      return reply(withYou(heard.said), 'Dropped. Nothing was changed.');
    }

    case 'instruction': {
      /*
       * Read back, not applied.
       *
       * This is the safeguard, and it is the reason the session carries a `pending` at
       * all. "Forty" and "fourteen" are routinely confused, and so are "sixty" and
       * "sixteen" — a silent apply would reprice a case on a mishearing with nothing on
       * screen to catch it.
       */
      /*
       * Asked, not announced. "I heard: set X. Say yes to apply it, or no to drop it" is a
       * form reading itself out; a person checking a figure says the figure and asks. The
       * yes/no is still named, because that is the grammar the confirmation listens for.
       */
      const say = `${capitalise(heard.change.spoken)} — yes or no?`;
      return {
        session: {
          pending: heard.change,
          turns: [...withYou(heard.said), { who: 'rodge', text: say, at }],
          interview: session.interview,
        },
        say,
        apply: null,
        handoff: null,
      };
    }

    case 'question': {
      const spoken = answerFor(heard.metric, results, inputs);
      // A pending change survives a question: asking what the DSCR is before confirming a
      // gearing change is exactly what somebody would do, and losing the pending change
      // for it would be a rude surprise.
      const turns = [...withYou(heard.said), { who: 'rodge' as const, text: spoken.text, at }];
      return {
        session: { pending: session.pending, turns, interview: session.interview },
        say: spoken.text,
        apply: null,
        handoff: null,
      };
    }

    case 'workbook': {
      // The answer needs the workbook built and indexed, which the hook does; this turn
      // only records the question and holds the floor with a line that carries no figure.
      const say = 'Let me read that off the workbook.';
      const turns = [...withYou(heard.said), { who: 'rodge' as const, text: say, at }];
      return { session: { pending: session.pending, turns, interview: session.interview }, say, apply: null, handoff: null, workbook: heard.said };
    }

    case 'explain': {
      const say = explanationLine(heard.explanation);
      const turns = [...withYou(heard.said), { who: 'rodge' as const, text: say, at }];
      return { session: { pending: session.pending, turns, interview: session.interview }, say, apply: null, handoff: null };
    }

    case 'navigate': {
      const say = navigationLine(heard.target);
      const turns = [...withYou(heard.said), { who: 'rodge' as const, text: say, at }];
      return { session: { pending: session.pending, turns, interview: session.interview }, say, apply: null, handoff: null, navigate: heard.target };
    }

    case 'current': {
      const say = currentLine(heard.field, inputs);
      const turns = [...withYou(heard.said), { who: 'rodge' as const, text: say, at }];
      return { session: { pending: session.pending, turns, interview: session.interview }, say, apply: null, handoff: null };
    }

    case 'resume': {
      const say = 'There is no question open. Say "build me a model" to start one, or ask me anything.';
      const turns = [...withYou(heard.said), { who: 'rodge' as const, text: say, at }];
      return { session: { pending: session.pending, turns, interview: session.interview }, say, apply: null, handoff: null };
    }

    case 'help': {
      const say = helpLine();
      const turns = [...withYou(heard.said), { who: 'rodge' as const, text: say, at }];
      return { session: { pending: session.pending, turns, interview: session.interview }, say, apply: null, handoff: null };
    }

    case 'unknowns': {
      const names = unknownsIn(results, METRICS, inputs);
      const say = names.length
        ? `These are unknown on this case: ${names.map(readable).join(', ')}. Each is unknown because something it depends on has not been entered.`
        : 'Every headline figure on this case is known.';
      const turns = [...withYou(heard.said), { who: 'rodge' as const, text: say, at }];
      return { session: { pending: session.pending, turns, interview: session.interview }, say, apply: null, handoff: null };
    }

    case 'handoff': {
      const turns = withYou(heard.said);
      return {
        session: { pending: session.pending, turns, interview: session.interview },
        say: null,
        apply: null,
        handoff: heard.said,
      };
    }
  }
}

/**
 * Put the answer to a handed-off sentence into the transcript, once.
 *
 * When the interview misses an answer, `respond` has already written its reworded question
 * as Rodge's turn, and offers the sentence to the language layer with that question as the
 * fallback. Whatever comes back — the model's answer, or the same fallback — used to be
 * appended as a further turn, so every miss in a live session was said twice (Kuwait City,
 * 2026-10-16: four doubled lines in thirty-one turns). It now replaces the placeholder the
 * parser wrote. With no placeholder — a sentence outside the interview, where `respond`
 * writes no Rodge turn — it is appended, as before.
 */
export function settleHandoff(
  session: Session,
  placeholder: string | null,
  text: string,
  pending: Change | null,
  at: string,
): Session {
  const turns = [...session.turns];
  const last = turns[turns.length - 1];
  if (placeholder !== null && last && last.who === 'rodge' && last.text === placeholder) {
    turns[turns.length - 1] = { ...last, text };
  } else {
    turns.push({ who: 'rodge', text, at });
  }
  return { pending, turns, interview: session.interview };
}

/**
 * A hall that earns nothing: every revenue figure, and every ratio struck on revenue, is
 * then unknown rather than measured. One rule, for the direct answer and the closing line.
 */
function earnsNothing(inputs: ModelInputs): boolean {
  return !(inputs.commercial.targetOccupancyPct > 0);
}

/** The figures that are revenue, or struck on it. Meaningless at zero occupancy. */
// Not the net present value or the margin: on a case with neither cost nor revenue each is a
// real nought, and the registry's rule that a legitimate zero is never called unknown holds.
const EARNS = new Set(['minDscr', 'equityIrr', 'projectIrr', 'revenue', 'ebitda', 'payback', 'moic']);

/** A metric key as it is said out loud. */
/** The acronyms a phrase carries in lower case for matching, as they are written. */
const ACRONYMS: Readonly<Record<string, string>> = Object.freeze({
  dscr: 'DSCR',
  llcr: 'LLCR',
  irr: 'IRR',
  npv: 'NPV',
  pue: 'PUE',
  wue: 'WUE',
  ups: 'UPS',
  ebitda: 'EBITDA',
  it: 'IT',
});

function readable(key: string): string {
  const metric = METRICS.find((m) => m.key === key);
  if (!metric) return key;
  // The first phrase is the fullest one, by the ordering convention in the registry. The
  // phrases are lower case for matching; written out, an acronym is an acronym — the
  // transcript read "Minimum dscr", and the spoken form could not spell what it could
  // not recognise.
  return metric.phrases[0]
    .split(' ')
    .map((word) => ACRONYMS[word] ?? word)
    .join(' ');
}

/* ------------------------------------------------------------------- the mark */

/**
 * What the mark should look like while a voice session is running.
 *
 * Returns null when voice is not the thing to show, so the mark falls back to the run's
 * own state. Listening and speaking take precedence over everything else when they are
 * happening, because they are the states a person needs to see without looking for them —
 * you need to know whether the microphone is live.
 */
export function voiceMarkView(
  state: VoiceState,
): { state: 'armed' | 'listening' | 'speaking' | 'thinking'; label: string; period: number } | null {
  switch (state) {
    case 'armed':
      /*
       * The microphone is open and Rodge is not taking anything down.
       *
       * A separate state from `listening`, and separately coloured, because the
       * difference between "this microphone is on" and "this microphone is recording what
       * you say" is the whole privacy position of the session. Showing them alike would
       * make the quieter one look like the louder one and the louder one unremarkable.
       *
       * The slowest rhythm of any voice state: it is a standby, not an event.
       */
      return {
        state: 'armed',
        label: 'Your microphone is open. Rodge is waiting to be called by name — say "Rodge" and ask. Nothing else is heard.',
        period: 4.2,
      };
    case 'listening':
      /*
       * Fastest of any state in the product, and red.
       *
       * A live microphone in a tool holding commercial figures is the single most
       * consequential thing this interface can be doing, so it gets the most urgent
       * rhythm and the one colour nothing else uses.
       */
      return { state: 'listening', label: 'Rodge is listening. Your microphone is live.', period: 1.4 };
    case 'speaking':
      return { state: 'speaking', label: 'Rodge is speaking.', period: 2.6 };
    case 'thinking':
      return { state: 'thinking', label: 'Rodge is working out an answer.', period: 3.2 };
    default:
      return null;
  }
}


/** An aside inside the interview: a figure, a meaning, the unknowns, or what Rodge can do. */
function asideLine(heard: Heard, results: ModelResults, inputs?: ModelInputs): string | null {
  switch (heard.kind) {
    case 'question':
      return answerFor(heard.metric, results, inputs).text;
    case 'explain':
      return explanationLine(heard.explanation);
    case 'help':
      return helpLine();
    case 'current':
      return currentLine(heard.field, inputs);
    case 'unknowns': {
      const names = unknownsIn(results, METRICS, inputs);
      return names.length ? `These are unknown on this case: ${names.map(readable).join(', ')}.` : 'Every headline figure on this case is known.';
    }
    default:
      return null;
  }
}

/** What Rodge says as the app moves. */
function navigationLine(target: NavigateTarget): string {
  if (target === 'landing') return 'Taking you back to the projects page. The case is kept as a draft.';
  const stage = STAGES.find((s) => s.key === target);
  return `Opening ${stage ? stage.label : target}.`;
}

/** A small count in words, so the opening carries no digit. */
function countInWords(n: number): string {
  const words = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'];
  return words[n] ?? String(n);
}

/**
 * The line to speak for a sentence nobody could read, given what Rodge said last.
 *
 * Never the same sentence twice in a row: the first miss gets the list of what can be
 * heard, the next the short line pointing at the stage. That bound is what turns "an
 * endless loop of no-answer" into two turns and a way out.
 */
export function unreadableLine(previous: string | null): string {
  const help = helpLine();
  return previous === help || previous === stillNotLine() ? stillNotLine() : help;
}

/** What Rodge says, with a model behind him, to a sentence nothing could read. */
export const MISSED_LINE = "I didn't get that one. Could you say it another way?";
/** The second miss in a row: different words, so nothing is said twice running. */
export const MISSED_AGAIN_LINE = 'Still not getting it. Try it as a question about the case, in your own words.';
/** A conversation turn that failed before a word of it was spoken. */
export const NO_ANSWER_LINE = "I didn't get an answer back that time, so nothing changed. Say it again when you're ready.";

/**
 * The line for a sentence nobody could read, once there is a model behind Rodge.
 *
 * THE LOOP THIS ENDS. The help list ("I can set a field... answer a figure... explain a
 * term...") and its short partner were the grammar's answer to anything it could not
 * parse, and they alternate by design. That is right with no model: the grammar is all of
 * Rodge and the list is the honest menu. With a model it is wrong — a slow or failed
 * language call fell back to the grammar, the grammar recited the list, and the next miss
 * recited its partner, so a conversation turned into the two help sections taking turns.
 * With a model present the menu is said only to somebody who asked for help.
 *
 * Without a model this is `unreadableLine` exactly as before.
 */
export function missedLine(text: string, previous: string | null, said: string, modelPresent: boolean): string {
  const help = helpLine();
  if (!modelPresent) return text === help ? unreadableLine(previous) : text;
  if (text !== help && text !== stillNotLine()) return text;
  // Asked for: the menu is the answer, as often as it is asked.
  if (asksHelp(said)) return help;
  return previous === MISSED_LINE || previous === MISSED_AGAIN_LINE ? MISSED_AGAIN_LINE : MISSED_LINE;
}

/**
 * What a streamed conversation turn that failed does next.
 *
 * Only a deployment with no model goes back to the grammar. A timeout or a dropped
 * connection used to as well, which put the help list in the place of an answer; now
 * Rodge says the turn did not come back and that nothing changed, which is true, and the
 * person says it again.
 */
export function afterChatFailure(failure: unknown, spoke: boolean, unconfigured: boolean): 'none' | 'grammar' | 'no-answer' | 'incomplete' {
  if (!failure) return 'none';
  if (spoke) return 'incomplete';
  return unconfigured ? 'grammar' : 'no-answer';
}

/** What an input holds now, read off the case. No inputs means it is not known here. */
/**
 * A cooling capacity said by a person is a share of the IT LOAD; the field stores a share
 * of heat. The one conversion (`heatCapacityFromLoadShares`) is applied when the change
 * lands, with the other path's stated share held, so "liquid capacity seventy percent"
 * writes what seventy percent of the racks on liquid needs and the screen reads 70 back.
 */
function capacityAsHeat(change: Change, inputs?: ModelInputs): Change[] {
  if (!inputs || change.section !== 'technical' || (change.key !== 'liquidCapacityPct' && change.key !== 'airCapacityPct') || typeof change.value !== 'number') return [change];
  const t = inputs.technical;
  const capture = captureRateFor(t);
  const stated = loadSharesFromHeatCapacity(t.liquidCapacityPct, t.airCapacityPct, capture);
  const heat = change.key === 'liquidCapacityPct'
    ? heatCapacityFromLoadShares(change.value, stated.airLoadPct, capture)
    : heatCapacityFromLoadShares(stated.liquidLoadPct, change.value, capture);
  const round = (v: number) => Math.round(v * 10) / 10;
  if (change.key === 'liquidCapacityPct') {
    return [
      { ...change, value: round(heat.liquidCapacityPct) },
      { ...change, key: 'airCapacityPct', value: round(heat.airCapacityPct), spoken: change.spoken, quiet: true },
    ];
  }
  return [{ ...change, value: round(heat.airCapacityPct) }];
}

function currentLine(field: Settable, inputs?: ModelInputs): string {
  if (!inputs) return `I cannot see the case from here, so I cannot read ${field.name} back.`;
  let value = (inputs[field.section] as unknown as Record<string, unknown>)[field.key];
  // Read back as the share of the load it was stated as, never the heat share it is stored as.
  if (field.section === 'technical' && (field.key === 'liquidCapacityPct' || field.key === 'airCapacityPct')) {
    const t = inputs.technical;
    const stated = loadSharesFromHeatCapacity(t.liquidCapacityPct, t.airCapacityPct, captureRateFor(t));
    value = Math.round((field.key === 'liquidCapacityPct' ? stated.liquidLoadPct : stated.airLoadPct) * 10) / 10;
  }
  // A nullable input left empty is not set, which is not a figure of nought.
  if (value === null || value === undefined) return `${capitalise(field.name)} is not set yet.`;
  if (typeof value === 'number') {
    if (!(value > 0) && field.unit !== 'plain') return `${capitalise(field.name)} is not set yet.`;
    return `${capitalise(field.name)} is ${describe(field, value)}.`;
  }
  if (typeof value === 'string') {
    const label = field.optionLabel?.[value] ?? value;
    return value ? `${capitalise(field.name)} is ${label}.` : `${capitalise(field.name)} is not set yet.`;
  }
  return `${capitalise(field.name)} is not something I can read back.`;
}

/** A cover ratio as it is said: two places at most, no trailing nought — "1.3", "0.97". */
const spokenRatio = (v: number) => String(Number(v.toFixed(2)));

/**
 * Whether the case clears its debt covenant, said at the close.
 *
 * Roger's Kuwait City session closed with "that is me done" on a case whose lowest
 * stabilised cover was below one: the debt could not be paid from the asset's own cash, and
 * nothing said so. The verdict is the engine's own `dscr-covenant` check — the stabilised
 * minimum against the covenant, the figure lenders test — read, not re-derived, so this
 * line and the Review stage cannot disagree. An all-equity case has no cover to test and
 * says nothing; a cover the engine could not compute is said to be unknown, never nought.
 */
function covenantLine(inputs: ModelInputs | null): string {
  if (!inputs) return '';
  const results = runModel(inputs);
  if (!results.hasDebtService) return '';
  // Struck on nothing, a cover ratio is not a measurement: the interview's own zero-
  // occupancy case read minus a third. Unknown, by the same rule as the direct answer.
  if (earnsNothing(inputs)) {
    return ' The cover against the debt covenant is unknown: the stabilised occupancy is zero, so the hall earns nothing.';
  }
  const stable = results.minDscrStabilised;
  if (stable === null || !Number.isFinite(stable)) {
    return ' The cover against the debt covenant is unknown on these figures: the stabilised DSCR could not be worked out.';
  }
  const covenant = inputs.finance.dscrCovenant;
  const verdict = runChecks(inputs, results).find((c) => c.id === 'dscr-covenant');
  const figures = `the lowest stabilised cover is ${spokenRatio(stable)} times against a covenant of ${spokenRatio(covenant)}`;
  if (verdict?.status === 'pass') return ` It clears its debt covenant: ${figures}.`;
  const belowOne = stable < 1 ? ' That is below one: the operating cash does not meet the debt service at all.' : '';
  return ` It does not clear its debt covenant: ${figures}.${belowOne} The gearing, the interest rate or the tenor has to move — ask me to set any of them.`;
}

/** The case as it will stand once these changes land. */
function withChanges(inputs: ModelInputs | undefined, changes: readonly Change[]): ModelInputs | null {
  if (!inputs) return null;
  let next = inputs;
  for (const c of changes) next = writeField(next, c.section as never, c.key as never, c.value as never, c.origin);
  return next;
}

/**
 * The end of the questions: the closing, and — when something still stops the case and it
 * is one of the interview's own questions — that question opened again, so the answer
 * Rodge has just invited is read as its answer.
 *
 * The line used to say "you can give it to me now" with the interview closed, so the
 * figure that followed reached no question at all and drew the help line instead. Opened
 * the way "go back to it" opens it: after the questions are done the case is live, so the
 * answer is read back and held for a yes.
 */
function closeOrReopen(
  state: InterviewState,
  after: ModelInputs | null,
  mode: 'first' | 'again',
): { text: string; interview: InterviewState } {
  const opening = mode === 'first' ? closingLine(after) : 'That is everything again; name another question if something else is wrong.';
  const text = `${opening}${covenantLine(after)}${stopsLine(after)}`;
  const blocking = stopsOf(after)
    .map((a) => INTERVIEW.find((step) => step.id === a.key))
    .find((step): step is InterviewStep => Boolean(step));
  if (!blocking) return { text, interview: state };
  const reopened = revisitStep(state, blocking.id);
  return { text: `${text} ${askFor(blocking, { inputs: after, state: reopened })}`, interview: reopened };
}

/**
 * What still stops the case when the questions run out, read off the advice engine.
 *
 * The closing line used to claim the case was on the stages and leave it there, while
 * two stop-level findings — occupancy and utilisation at nought — sat on the Assumptions
 * stage unsaid. Said here, by field, so the person leaves the interview knowing what is
 * missing rather than finding a negative cover ratio.
 */
function stopsOf(inputs: ModelInputs | null) {
  if (!inputs) return [];
  // The stops, and the one check that turns a finished case into an empty building: a
  // lease that expires before the horizon with no exit set.
  return adviseInputs(inputs).filter((a) => a.level === 'stop' || (a.level === 'check' && (a.key === 'leaseTermYears' || a.key === 'exitYear')));
}

function stopsLine(inputs: ModelInputs | null): string {
  const stops = stopsOf(inputs);
  if (stops.length === 0) return '';
  // First letter down, the rest as written: "average IT utilisation", not "average it utilisation".
  const names = stops.map((a) => a.label.charAt(0).toLowerCase() + a.label.slice(1));
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  return ` One thing still stops it: ${list} — ${stops.length === 1 ? 'it is' : 'they are'} flagged on the stages, and you can give ${stops.length === 1 ? 'it' : 'them'} to me now.`.replace('One thing still stops it', stops.length === 1 ? 'One thing still stops it' : `${countInWords(stops.length).charAt(0).toUpperCase()}${countInWords(stops.length).slice(1)} things still stop it`);
}
