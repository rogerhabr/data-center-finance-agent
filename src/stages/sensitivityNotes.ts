import type { SensitivityAxis, SensitivityMetric } from '../engine/sensitivity.js';
import type { ModelInputs } from '../engine/types.js';
/**
 * Re-exported from `state`, which owns the stage list.
 *
 * This file carried its own copy of the helper, and a copy of a numbering is a numbering
 * that drifts: every note here named "03 Assumptions" and "02 Cost basis" while the rail
 * had them at 04 and 03, so a reader hunting a field went to the stage before the one
 * holding it. There is now one implementation, beside the list it reads.
 */
export { stageRef } from '../state.js';
import { stageRef } from '../state.js';

/**
 * Why a lease-term axis moves the chosen metric a little, or not at all.
 *
 * Three of the six metrics are structurally flat against lease term, and a flat
 * column reads as a broken page rather than as a true answer. This says which it
 * is, per metric, because the reason differs and no single sentence is right for
 * all three.
 *
 * It is a pure function rather than a `useMemo` in the component so that a test
 * can hold each branch against what the engine actually does. The note it replaces
 * was never tested, and it went stale the moment the exit learned to see the lease:
 * it asserted that *every* term beyond the exit returns the same number, which was
 * true when the exit capitalised earnings at a flat multiple and is now false for
 * the three metrics that price the exit. A note that contradicts the grid beside it
 * is worse than no note, because the grid is then the thing that looks wrong.
 *
 * Returns null when the axis genuinely moves the metric throughout and there is
 * nothing to explain.
 */
export function termAxisNote(
  inputs: ModelInputs,
  metric: SensitivityMetric,
  rowAxis: SensitivityAxis,
  rows: number[],
  columnAxis: SensitivityAxis,
  columns: number[],
): string | null {
  const onRow = rowAxis === 'lease-term';
  const onColumn = columnAxis === 'lease-term';
  if (!onRow && !onColumn) return null;
  const where = onRow ? 'row' : 'column';

  // Stabilised EBITDA over total funded cost. It carries no exit and no financing,
  // so the lease length cannot reach it anywhere on the axis — not merely past the
  // exit year. That is the measure's whole point, and the reason it is the cleanest
  // comparison between schemes, so it is stated rather than treated as a fault.
  if (metric === 'development-yield') {
    return (
      `Development yield is stabilised EBITDA over total funded cost, which carries no exit ` +
      `and no financing assumption, so lease term cannot move it — every ${where} here is ` +
      `identical by construction, not because the grid has stopped responding. Use a metric ` +
      `with TV to see what the lease length is worth.`
    );
  }

  const exitYear = inputs.finance.exitYear;
  if (exitYear < 1) return null;
  const values = onRow ? rows : columns;
  if (!values.some((v) => v > exitYear)) return null;

  // The sale is where a lease longer than the hold period shows up, and these two
  // metrics exclude it deliberately. Terms past the exit are then genuinely
  // identical: the same rent over the same years, with the one difference discarded.
  if (metric === 'unlevered-no-tv' || metric === 'levered-no-tv') {
    return (
      `This metric excludes the sale, and the exit is year ${exitYear}, so every lease term ` +
      `beyond ${exitYear} years returns the same number — the held cash flows are identical ` +
      `and the only thing a longer lease changes is what a buyer pays for it. Switch to the ` +
      `"with TV" metric to see that, or raise Exit year on ${stageRef('assumptions')}.`
    );
  }

  // Minimum DSCR is struck over the years held — the exit, when one is set — so a
  // lease expiring after the sale is the buyer's problem and every term past the exit
  // returns the same cover. It used to be measured across the whole loan, past the
  // sale, which disagreed with the financing criteria on every sold case; the lender's
  // own view of the years after the sale is on the Covenants sheet, bounded the same way.
  if (metric === 'min-dscr') {
    return (
      `Minimum DSCR is struck over the years held, and the exit is year ${exitYear}, so every ` +
      `lease term beyond ${exitYear} years returns the same number — the cover in the held years ` +
      `is identical and what happens to the building after the sale is the buyer's. Raise Exit ` +
      `year on ${stageRef('assumptions')} to see a longer hold tested against a lease that runs out.`
    );
  }

  // The with-TV metrics do respond, but only through the exit value, so the move is
  // a fraction of the one the shorter terms show. Saying nothing here invites a
  // small movement to be read as none, which is how this defect was reported.
  return (
    `The exit is year ${exitYear}, so terms beyond ${exitYear} years differ only in the ` +
    `unexpired lease a buyer inherits at the sale — real, but a fraction of the movement ` +
    `the terms inside the exit year show. Terms at or below ${exitYear} also pull the exit ` +
    `earlier, which is why they move far more.`
  );
}
