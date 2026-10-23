import { QUESTION_IDS } from './interview.js';

/**
 * The opening, as a trailer rather than a form.
 *
 * The interview asks eighteen plain questions in the order a project is decided, and that
 * order is right — it is the wording and the frame that were wrong. "In which city is the
 * data centre built?" is a form field with a question mark on it. Eighteen of them in a
 * row, each announcing its position in a queue, is a thing people abandon.
 *
 * So the questions keep their order, their parsing and their retries, and lose their
 * voice. Each one gets a beat: one line, present tense, stated rather than asked, and a
 * two-word label for the thing it wants. The screen shows one beat and one field. No
 * count, no progress rail, no "next". What is behind you recedes; what is in front is a
 * single quiet line.
 *
 * Two rules the copy obeys, and they are not stylistic:
 *
 *  - **No digits, anywhere.** The same rule the agent's conclusions are held to. A number
 *    in the narration would be a number nobody computed, dressed in the most persuasive
 *    voice in the file. `openingBeats.test.ts` enforces it.
 *  - **One beat per step, no orphans either way.** The beats are keyed to the interview's
 *    own step ids and the test fails if the two drift, so adding a question cannot quietly
 *    leave a hole in the narration — and a beat for a question nobody asks cannot linger.
 */

export interface Beat {
  /** The interview step this narrates, by its own id. */
  id: string;
  /** One line, stated. Shown large, alone. */
  line: string;
  /** What the field is for, in as few words as will do. Sits under the input. */
  label: string;
}

/**
 * The beats, in the interview's order.
 *
 * Written for the ear: a trailer is read aloud, and this is read aloud too — the console
 * speaks it. Short clauses, hard stops, nothing subordinate. Each line says what the next
 * answer decides, so a person understands why they are being asked before they are asked.
 */
export const BEATS: readonly Beat[] = [
  { id: 'region', line: 'Every hall begins with a climate it has to beat.', label: 'the city' },
  { id: 'designDryBulbC', line: 'And the hottest hour it must survive.', label: 'design ambient, in degrees' },
  { id: 'totalItLoadKw', line: 'Then the load. Everything downstream is sized by it.', label: 'IT capacity' },
  { id: 'dlcSharePct', line: 'Some of that heat goes to water.', label: 'share to liquid' },
  { id: 'airSharePct', line: 'The rest stays in the air.', label: 'share to air' },
  { id: 'electricalRedundancy', line: 'Resilience is bought, not wished for.', label: 'electrical topology' },
  { id: 'upsEfficiencyPct', line: 'Every conversion keeps a little heat for itself.', label: 'UPS efficiency' },
  { id: 'horizonYears', line: 'A building outlives the spreadsheet that justified it.', label: 'horizon, in years' },
  { id: 'priceUsdPerKwMonth', line: 'Somebody has to pay for the power they draw.', label: 'rate, or yield on cost' },
  { id: 'targetOccupancyPct', line: 'Not all of it lets.', label: 'occupancy' },
  { id: 'leaseTermYears', line: 'Contracted years are the only years a lender believes.', label: 'lease term' },
  { id: 'itUtilisationPct', line: 'Contracted is not the same as consumed.', label: 'utilisation' },
  { id: 'tariffUsdPerKwh', line: 'The meter runs whether the racks are busy or not.', label: 'tariff' },
  { id: 'gearingPct', line: 'Then the money, and whose it is.', label: 'gearing' },
  { id: 'interestRatePct', line: 'Borrowed money has a price.', label: 'rate' },
  { id: 'debtTenorYears', line: 'And a date it wants to be repaid by.', label: 'tenor' },
  { id: 'taxRatePct', line: 'The state takes its share of what is left.', label: 'tax' },
  { id: 'exitYear', line: 'And sooner or later, somebody sells it.', label: 'exit year, or hold' },
];

const BY_ID = new Map(BEATS.map((b) => [b.id, b]));

/**
 * The beat for a step, or a plain fallback.
 *
 * Falls back rather than throwing, because a missing beat should cost the narration and
 * never the interview: a question with no line still has to be askable. The test is what
 * stops that fallback from being how the thing actually runs.
 */
export function beatFor(stepId: string): Beat {
  return BY_ID.get(stepId) ?? { id: stepId, line: '', label: stepId };
}

/** The ids the interview will ask, in order, so the two lists can be compared. */
export const STEP_IDS: readonly string[] = QUESTION_IDS;
