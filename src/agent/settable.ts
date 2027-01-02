/**
 * The case fields an agent may set, with the words a person uses for each.
 *
 * Kept from the voice grammar when Rodge was removed: the agent run's authorisation
 * (`named.ts`) and the harness evaluation still need to know which fields are settable
 * and what each is called. Nothing here listens, speaks or converses.
 */
import { ELECTRICAL_REDUNDANCY, MECHANICAL_REDUNDANCY, REGIONS } from '../engine/reference.js';
import type { LedgerEntry, ModelInputs } from '../engine/types.js';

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
    /*
     * Derived from the two loads on every run, so a write here is overwritten; it is named
     * because the interview opens on it ("How big is the IT capacity?") and reads it back, and
     * the derived name, "the IT load, MW", is not how anybody says it.
     */
    phrases: ['it capacity', 'data centre capacity', 'data center capacity', 'critical it load', 'it load'],
    section: 'technical',
    key: 'itLoadMw',
    unit: 'mw-or-kw',
    name: 'the IT capacity',
  },
  {
    /* So a chosen region is read back as its label: "Dubai", not the stored key. */
    phrases: ['location', 'region', 'site location'],
    section: 'technical',
    key: 'region',
    unit: 'option',
    name: 'the location',
    optionLabel: Object.fromEntries(Object.values(REGIONS).map((r) => [r.key, r.label])),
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
  /*
   * "LIQUID SIDE" AND "AIR SIDE" ARE HERE BECAUSE THE APP ITSELF SAYS THEM.
   *
   * The guard under this very field reads "Loads are in kW: a 10 MW hall is 9,000 here and 1,000
   * on the air side", and the opening line of a conversation offers the same split the same way.
   * Driving a conversation on 30 Dec, "no wait, make that twelve thousand on the liquid side" put
   * the figure against the field being ASKED rather than the one NAMED - while the miss line
   * promises "just name another input and I'll set that instead". Teaching somebody a phrase and
   * then not understanding it is worse than never using the phrase: they have no way to know
   * which of the two is wrong.
   *
   * The named-write path was never broken - "set the liquid load to twelve thousand" has always
   * worked. The table simply did not carry the words the interface puts in front of people.
   */
  {
    phrases: [
      'liquid cooled load', 'liquid load', 'dlc load', 'direct liquid load',
      'liquid side', 'liquid cooled side', 'dlc side', 'liquid cooling side',
    ],
    section: 'technical',
    key: 'dlcLoadKw',
    unit: 'mw-or-kw',
    name: 'the direct liquid cooled load',
  },
  {
    phrases: ['air cooled load', 'air load', 'air side', 'air cooled side', 'air cooling side'],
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
  /*
   * THE CRITERIA, IN THE WORDS LENDERS AND SPONSORS ACTUALLY USE.
   *
   * These ten are the reader's own pass/fail bar - the section comment in `types.ts` puts it
   * exactly: the terms make the numbers, "these decide what the numbers have to be". The policy
   * says the agent never proposes one and never offers to move one. It follows that the one thing
   * it must do well is HEAR one, and on 30 Dec 2026 it could barely hear them at all.
   *
   * None of these fields carried a curated entry, so each had exactly one phrase, derived from its
   * key: "min ICR", "max debt to EBITDA". Two consequences, measured:
   *
   *   MISSED. "minimum ICR 2", "interest cover of 2", "reserve tail of 3 years", "our equity
   *   hurdle is fifteen per cent" - nothing. Note "minimum equity IRR of 15" missed too: the
   *   derived phrase is "min equity IRR", and "minimum" is not "min".
   *
   *   WORSE - SILENTLY WRONG. "gearing cap of 60" and "maximum gearing 60" both wrote
   *   finance.gearingPct = 60, because "gearing cap" contains "gearing" and the ceiling's own
   *   phrase, "max gearing", matched neither. Somebody stating the LIMIT had the actual gearing
   *   overwritten with it. "leverage cap of 6 times" wrote gearingPct = 6.
   *
   * The containment rule in `parseNamedWrite` does the work once the phrase exists: "gearing cap"
   * is longer than "gearing", wins the sort, and takes the span, after which "gearing" is skipped
   * as contained. Nothing here changes that machinery - it just gives the ceiling a name to win by.
   *
   * Curating these also widens `fieldsNamedBy`, which decides what an agent run is authorised to
   * write from a document. That is the intended effect, not a loosening: a requirement sheet that
   * says "gearing cap of 60%" should be able to authorise the gearing cap. A document that says
   * nothing about it still authorises nothing.
   */
  {
    phrases: ['lockup DSCR', 'lock-up DSCR', 'lockup level', 'lock-up level', 'distribution lock-up', 'lock-up'],
    section: 'criteria',
    key: 'lockupDscr',
    unit: 'plain',
    name: 'the lock-up DSCR',
  },
  {
    phrases: ['min ICR', 'minimum ICR', 'ICR floor', 'interest cover', 'interest coverage'],
    section: 'criteria',
    key: 'minIcr',
    unit: 'plain',
    name: 'the minimum interest cover',
  },
  {
    phrases: ['min LLCR', 'minimum LLCR', 'LLCR floor', 'loan life cover'],
    section: 'criteria',
    key: 'minLlcr',
    unit: 'plain',
    name: 'the minimum loan life cover',
  },
  {
    phrases: ['min PLCR', 'minimum PLCR', 'PLCR floor', 'project life cover'],
    section: 'criteria',
    key: 'minPlcr',
    unit: 'plain',
    name: 'the minimum project life cover',
  },
  {
    /* "gearing cap" must beat "gearing", which is what the length sort is for. */
    phrases: ['max gearing', 'maximum gearing', 'gearing cap', 'gearing ceiling', 'gearing limit'],
    section: 'criteria',
    key: 'maxGearingPct',
    unit: 'percent',
    name: 'the gearing cap',
  },
  {
    phrases: ['max debt to EBITDA', 'maximum debt to EBITDA', 'debt to EBITDA cap', 'leverage cap', 'leverage ceiling'],
    section: 'criteria',
    key: 'maxDebtToEbitda',
    unit: 'plain',
    name: 'the leverage cap',
  },
  {
    phrases: ['min reserve tail', 'minimum reserve tail', 'reserve tail'],
    section: 'criteria',
    key: 'minReserveTailYears',
    unit: 'years',
    name: 'the minimum reserve tail',
  },
  {
    phrases: ['max weighted average life', 'maximum weighted average life', 'max WAL', 'WAL cap'],
    section: 'criteria',
    key: 'maxWeightedAverageLifeYears',
    unit: 'years',
    name: 'the weighted average life cap',
  },
  {
    /*
     * "hurdle rate" goes here rather than to the discount rate, which carries only "discount
     * rate" and is a different thing: the rate cash is valued at, not the return equity must
     * clear. A sponsor saying "our hurdle is fifteen" means the latter.
     */
    phrases: ['min equity IRR', 'minimum equity IRR', 'equity IRR hurdle', 'equity hurdle', 'return hurdle', 'hurdle rate'],
    section: 'criteria',
    key: 'minEquityIrrPct',
    unit: 'percent',
    name: 'the equity return hurdle',
  },
  {
    /*
     * NOT given "yield on cost". That phrase is ambiguous between this floor and
     * `commercial.targetYieldOnCostPct`, the yield a case is PRICED to, and bare it means the
     * target far more often. The target takes it below; this one needs the floor said out loud.
     */
    phrases: ['min development yield', 'minimum development yield', 'development yield hurdle', 'development yield floor'],
    section: 'criteria',
    key: 'minDevelopmentYieldPct',
    unit: 'percent',
    name: 'the minimum development yield',
  },
  {
    /*
     * The DSCR covenant is a term of the facility, not a view about it, which is why it lives in
     * `finance` and not above. It carried only its derived phrase, so "minimum DSCR of 1.45" -
     * the most ordinary way anybody states it - parsed to nothing at all.
     */
    phrases: ['DSCR covenant', 'minimum DSCR', 'min DSCR', 'DSCR floor', 'covenant DSCR'],
    section: 'finance',
    key: 'dscrCovenant',
    unit: 'plain',
    name: 'the DSCR covenant',
  },
  {
    /*
     * "yield on cost of 9" used to write `commercial.pricingMode = yield` and drop the 9: the
     * derived phrase was "target yield on cost", which did not match, so "yield" fell through to
     * the unique-option-value match and set the MODE from a sentence that was setting a FIGURE.
     */
    phrases: ['target yield on cost', 'yield on cost'],
    section: 'commercial',
    key: 'targetYieldOnCostPct',
    unit: 'percent',
    name: 'the target yield on cost',
  },
]);
