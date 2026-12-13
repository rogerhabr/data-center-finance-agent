import type { ModelInputs } from './types.js';

/**
 * The model year in which the terminal value is taken.
 *
 * `finance.exitYear` is entered in years from the first phase going live — the start of
 * the first lease — never from contract closing. Construction is not counted: an exit
 * year of ten is ten years of lease on the first phase (owner, 2026-10-16). The model
 * steps in years from closing, so the exit is placed in the model year containing the
 * month the tenth lease year ends:
 *
 *   exit month (0-indexed) = constructionMonths + 12 * exitYear - 1
 *   model year             = floor(exit month / 12) + 1
 *                          = ceil((constructionMonths + 12 * exitYear) / 12)
 *
 * Reference case: first go-live at month 22, exit year 10 -> month 141 -> model year 12.
 * Zero means hold: no exit and no terminal value within the horizon. Capped at the
 * horizon, as the exit always was.
 *
 * This is the only place the conversion happens. Every reader of the exit — the cash
 * flows, the checks, the workbook — takes this figure, so the two conventions cannot be
 * mixed again. They were: The agent said "year of operation" while the engine read model
 * years, and the lease-against-exit check compared a lease counted from COD with an exit
 * counted from closing.
 */
export function exitModelYear(inputs: Pick<ModelInputs, 'technical' | 'finance'>): number {
  const uncapped = exitModelYearUncapped(inputs);
  return Math.min(Math.max(0, Math.round(inputs.technical.horizonYears)), uncapped);
}

/** The same model year before the horizon cap, so an exit past the horizon can be named. */
export function exitModelYearUncapped(inputs: Pick<ModelInputs, 'technical' | 'finance'>): number {
  const years = Math.round(inputs.finance.exitYear);
  if (!(years >= 1)) return 0;
  const firstCodMonth = Math.max(0, inputs.technical.constructionMonths);
  return Math.ceil((firstCodMonth + 12 * years) / 12);
}
