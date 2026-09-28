import { FREE_COOLING_COP } from '../thermal';
import { HOURS_PER_YEAR } from '../climate';
import type { ModelInputs, ModelResults } from '../types';

/**
 * What must be true of any answer, for any valid input.
 *
 * These are not expected values. The generator produces cases nobody has thought
 * about, so there is no oracle saying what the figures should be — only what must
 * hold of them. An invariant earns its place by being breakable: "capex is a
 * number" cannot fail and is not here.
 *
 * Each returns a violation string or null. The string is the whole report, so it
 * carries the numbers that failed rather than the name of a rule.
 */

export interface Violation {
  id: string;
  detail: string;
}

/**
 * Relative comparison, falling back to absolute near zero.
 *
 * A plain relative test divides by zero for a case with no debt, and a plain
 * absolute one calls a $10 drift on a $500M capex a pass. Money is held in
 * doubles here, so a tolerance is unavoidable; what matters is that it is stated
 * rather than tuned until the suite goes quiet.
 */
function close(a: number, b: number, rel = 1e-9): boolean {
  const scale = Math.max(Math.abs(a), Math.abs(b));
  if (scale < 1) return Math.abs(a - b) < 1e-6;
  return Math.abs(a - b) / scale < rel;
}

/** Every finite number reachable from the result, with the path that reached it. */
function* walk(node: unknown, path = ''): Generator<[string, unknown]> {
  if (node === null || node === undefined) return;
  if (typeof node === 'number' || typeof node === 'string' || typeof node === 'boolean') {
    yield [path, node];
    return;
  }
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i += 1) yield* walk(node[i], `${path}[${i}]`);
    return;
  }
  if (typeof node === 'object') {
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      yield* walk(v, path ? `${path}.${k}` : k);
    }
  }
}

/**
 * A1 — nothing non-finite anywhere in the tree.
 *
 * The one that catches the most, because a NaN propagates silently through every
 * arithmetic operation downstream and only becomes visible on screen, as "$NaNM".
 * A null is not a failure: the model uses it deliberately for a quantity it
 * declines to price, and reading that as an error would punish correct behaviour.
 */
function a1NoNonFinite(results: ModelResults): Violation[] {
  const bad: Violation[] = [];
  for (const [path, value] of walk(results)) {
    if (typeof value === 'number' && !Number.isFinite(value)) {
      bad.push({ id: 'A1', detail: `${path} is ${value}` });
      if (bad.length >= 5) break; // one case does not need a thousand lines
    }
  }
  return bad;
}

function a2LoadDerivation(inputs: ModelInputs): Violation[] {
  const t = inputs.technical;
  const expected = (Math.max(0, t.dlcLoadKw) + Math.max(0, t.airLoadKw)) / 1000;
  return close(t.itLoadMw, expected, 1e-12)
    ? []
    : [{ id: 'A2', detail: `itLoadMw ${t.itLoadMw} against (dlc+air)/1000 ${expected}` }];
}

function a3CapexTotal(results: ModelResults): Violation[] {
  const c = results.capex;
  const parts =
    c.land + c.directTotal + c.softCost + c.contingency + c.interestDuringConstruction + c.arrangementFee;
  return close(c.total, parts, 1e-9)
    ? []
    : [{ id: 'A3', detail: `capex.total ${c.total} against its components ${parts}` }];
}

function a3bDirectTotal(results: ModelResults): Violation[] {
  const c = results.capex;
  const parts = c.shell + c.electrical + c.mechanical + c.fitOut;
  return close(c.directTotal, parts, 1e-9)
    ? []
    : [{ id: 'A3b', detail: `directTotal ${c.directTotal} against shell+elec+mech+fitout ${parts}` }];
}

/**
 * A4 — the funding identity. Every dollar *spent* came from equity or from debt.
 *
 * Against the capex actually incurred inside the horizon, not `capex.total`. The
 * first version of this invariant compared to the total and reported 259 failures
 * per 2,000 cases, all of them the invariant's fault rather than the engine's: a
 * case whose build programme runs past its horizon — seven phases inside five
 * years — never incurs the whole cost, so the funding correctly covers only what
 * was spent. An invariant that fires on correct behaviour is worse than no
 * invariant, because it buries the real findings in noise.
 */
function a4Funding(results: ModelResults): Violation[] {
  const funded = results.equityFunded + results.debtFunded;
  const spent = results.periods.reduce((a, p) => a + p.capex, 0);
  return close(funded, spent, 1e-6)
    ? []
    : [{ id: 'A4', detail: `equity ${results.equityFunded} + debt ${results.debtFunded} = ${funded} against capex incurred ${spent}` }];
}

function a5Pue(results: ModelResults): Violation[] {
  return results.effectivePue >= 1
    ? []
    : [{ id: 'A5', detail: `effectivePue ${results.effectivePue} is below 1` }];
}

function a6FreeCooling(results: ModelResults): Violation[] {
  const bad: Violation[] = [];
  const th = results.architecture.thermal;
  for (const [name, fc] of [
    ['liquid', th.liquidFreeCooling],
    ['air', th.airFreeCooling],
  ] as const) {
    const sum = fc.fullHours + fc.partialHours + fc.mechanicalHours;
    if (!close(sum, HOURS_PER_YEAR, 1e-9)) {
      bad.push({ id: 'A6', detail: `${name} bands sum to ${sum}, not ${HOURS_PER_YEAR}` });
    }
    for (const [k, v] of Object.entries({
      full: fc.fullHours,
      partial: fc.partialHours,
      mechanical: fc.mechanicalHours,
      effective: fc.effectiveHours,
    })) {
      if (v < -1e-9 || v > HOURS_PER_YEAR + 1e-9) {
        bad.push({ id: 'A6', detail: `${name} ${k} hours ${v} outside [0, ${HOURS_PER_YEAR}]` });
      }
    }
  }
  return bad;
}

/**
 * A7 — the blend is the harmonic mean it claims to be.
 *
 * This began as a bounds check: effective COP between the mechanical COP and the
 * free-cooling COP. That was too weak to be worth having. Swapping the two weights
 * in the harmonic blend — the single likeliest defect in this line — leaves the
 * result inside those bounds for every free fraction, because at 0 it returns the
 * free COP and at 1 the mechanical one, both of which are legal values. A
 * mutation doing exactly that passed 3,000 cases without a murmur.
 *
 * So the invariant asserts the relation rather than its range. Energy is hours
 * divided by COP, so the blend must be harmonic and weighted the right way round,
 * and that is a computation this check can do for itself from the reported
 * fraction. The bounds are kept as well, because they still catch a COP that has
 * left the physical range entirely.
 */
function a7CopBlend(results: ModelResults): Violation[] {
  const bad: Violation[] = [];
  const th = results.architecture.thermal;
  for (const [name, mech, eff, free] of [
    ['liquid', th.liquidChillerCop, th.liquidEffectiveCop, th.liquidFreeCoolingFraction],
    ['air', th.airChillerCop, th.airEffectiveCop, th.airFreeCoolingFraction],
  ] as const) {
    if (eff < mech - 1e-6) {
      bad.push({ id: 'A7', detail: `${name} effective COP ${eff} below mechanical ${mech}` });
    }
    if (eff > FREE_COOLING_COP + 1e-6) {
      bad.push({ id: 'A7', detail: `${name} effective COP ${eff} above free-cooling ${FREE_COOLING_COP}` });
    }
    if (mech > 0 && free >= 0 && free <= 1) {
      const expected = 1 / ((1 - free) / mech + free / FREE_COOLING_COP);
      if (!close(eff, expected, 1e-9)) {
        bad.push({
          id: 'A7',
          detail: `${name} effective COP ${eff} against harmonic blend of ${mech} and ${FREE_COOLING_COP} at free ${free} = ${expected}`,
        });
      }
    }
  }
  return bad;
}

function a8Occupancy(results: ModelResults): Violation[] {
  const bad: Violation[] = [];
  for (const p of results.periods) {
    if (p.occupancyPct < -1e-9 || p.occupancyPct > 100 + 1e-9) {
      bad.push({ id: 'A8', detail: `year ${p.year} occupancy ${p.occupancyPct}` });
    }
    if (p.billedMw > p.contractedMw + 1e-6) {
      bad.push({ id: 'A8', detail: `year ${p.year} billed ${p.billedMw} above contracted ${p.contractedMw}` });
    }
    if (p.contractedMw > p.onlineMw + 1e-6) {
      bad.push({ id: 'A8', detail: `year ${p.year} contracted ${p.contractedMw} above online ${p.onlineMw}` });
    }
    if (bad.length >= 3) break;
  }
  return bad;
}

// ---------------------------------------------------------------- identities

function b1Ebitda(results: ModelResults): Violation[] {
  for (const p of results.periods) {
    if (!close(p.ebitda, p.revenue - p.opexTotal, 1e-9)) {
      return [{ id: 'B1', detail: `year ${p.year} ebitda ${p.ebitda} against revenue-opex ${p.revenue - p.opexTotal}` }];
    }
  }
  return [];
}

function b2DebtService(results: ModelResults): Violation[] {
  for (const p of results.periods) {
    if (!close(p.debtService, p.interest + p.principal, 1e-9)) {
      return [{ id: 'B2', detail: `year ${p.year} debtService ${p.debtService} against interest+principal ${p.interest + p.principal}` }];
    }
  }
  return [];
}

/**
 * B3 — the debt balance rolls forward. A balance that does not roll is invented.
 *
 * With one exception, which is deliberate and has to be stated here or this
 * invariant contradicts the engine: a rolled-forward balance below a dollar is
 * snapped to zero, because the final repayment clears the facility in decimal
 * and leaves a residue in binary. Without that snap the residue is a positive
 * balance forever and everything reading `debtBalance > 0` believes the loan is
 * still outstanding. So the identity holds exactly, or the balance is zero and
 * the figure it replaced was immaterial. Anything else is a balance from nowhere.
 */
function b3DebtRollForward(results: ModelResults): Violation[] {
  let previous = 0;
  for (const p of results.periods) {
    const expected = previous + p.debtDrawn - p.principal;
    const snapped = p.debtBalance === 0 && expected < 1 && expected > -1;
    if (!snapped && !close(p.debtBalance, expected, 1e-6)) {
      return [{ id: 'B3', detail: `year ${p.year} balance ${p.debtBalance} against ${previous} + ${p.debtDrawn} - ${p.principal} = ${expected}` }];
    }
    previous = p.debtBalance;
  }
  return [];
}

function b4DebtRepaid(results: ModelResults): Violation[] {
  const last = results.periods[results.periods.length - 1];
  if (!last) return [];
  const peak = Math.max(...results.periods.map((p) => p.debtBalance), 0);
  // Within the horizon the debt may legitimately still be outstanding; what must
  // not happen is a negative balance, which is a repayment of money never drawn.
  if (last.debtBalance < -Math.max(1e-6, peak * 1e-9)) {
    return [{ id: 'B4', detail: `final debt balance ${last.debtBalance} is negative` }];
  }
  return [];
}

function b5Dscr(results: ModelResults): Violation[] {
  for (const p of results.periods) {
    if (p.debtService <= 0) {
      // No service to cover. A ratio here would be a division by zero dressed up
      // as a number, so null is the only honest answer.
      if (p.dscr !== null && Number.isFinite(p.dscr)) {
        return [{ id: 'B5', detail: `year ${p.year} reports DSCR ${p.dscr} with no debt service` }];
      }
      continue;
    }
    if (p.dscr === null) continue;
    if (!close(p.dscr, p.cfads / p.debtService, 1e-9)) {
      return [{ id: 'B5', detail: `year ${p.year} dscr ${p.dscr} against cfads/service ${p.cfads / p.debtService}` }];
    }
  }
  return [];
}

function b6Dsra(results: ModelResults): Violation[] {
  for (const p of results.periods) {
    if (p.dsraBalance < -1e-6) {
      return [{ id: 'B6', detail: `year ${p.year} DSRA balance ${p.dsraBalance} is negative` }];
    }
  }
  return [];
}

/**
 * B7 — the monthly series is a placement of the annual figures, never different
 * ones.
 *
 * The engine states this as an absolute promise, and the returns are struck on
 * the monthly grain while the reporting is annual, so any drift between them
 * means the headline IRR and the printed cash flow describe different projects.
 * The sharpest invariant in the catalogue.
 */
function b7MonthlyReconciles(results: ModelResults): Violation[] {
  const byYear = new Map<number, { capex: number; revenue: number; opex: number; debtService: number }>();
  for (const m of results.monthly) {
    const year = Math.floor(m.month / 12) + 1;
    const acc = byYear.get(year) ?? { capex: 0, revenue: 0, opex: 0, debtService: 0 };
    acc.capex += m.capex;
    acc.revenue += m.revenue;
    acc.opex += m.opex;
    acc.debtService += m.debtService;
    byYear.set(year, acc);
  }
  for (const p of results.periods) {
    const m = byYear.get(p.year);
    if (!m) continue;
    for (const [field, monthly, annual] of [
      ['capex', m.capex, p.capex],
      ['revenue', m.revenue, p.revenue],
      ['debtService', m.debtService, p.debtService],
    ] as const) {
      if (!close(monthly, annual, 1e-6)) {
        return [{ id: 'B7', detail: `year ${p.year} ${field}: months sum to ${monthly}, period says ${annual}` }];
      }
    }
  }
  return [];
}

/**
 * B8 — a finite number can still be impossible.
 *
 * Every other check here asks whether a value is well-formed. This one asks
 * whether it is *believable*, because the two are not the same and the gap
 * between them is where this class of defect lives: a loan life cover ratio of
 * -8.4e14 is finite, is not NaN, breaks no accounting identity, and is nonsense.
 * It came from dividing a present value by an opening debt balance of $0.0000004
 * — a floating-point residue left by a schedule that had just repaid in full,
 * which the guard `opening > 0` happily admitted.
 *
 * Found by comparing the workbook against the engine rather than by any check
 * inside the engine, because the spreadsheet formula carried a guard the
 * TypeScript did not. A coverage ratio outside these bounds is not a cover ratio.
 */
function b8RatiosArePlausible(results: ModelResults): Violation[] {
  const bad: Violation[] = [];
  const cover = (results as unknown as { cover?: Array<Record<string, number | null>> }).cover;
  const rows = Array.isArray(cover) ? cover : [];
  for (const row of rows) {
    for (const name of ['llcr', 'plcr', 'icr', 'dscr']) {
      const v = row[name];
      if (v === null || v === undefined) continue; // declining to answer is fine
      if (!Number.isFinite(v)) {
        bad.push({ id: 'B8', detail: `${name} is ${v}` });
      } else if (Math.abs(v) > 1e9) {
        // A very loose backstop. The precise condition is an immaterial
        // denominator, which is checked directly for DSCR below; for the cover
        // ratios the opening balance is not exposed on the result, so magnitude
        // is the only signal available and it is set where no real ratio lives.
        bad.push({ id: 'B8', detail: `${name} is ${v}, which is not a cover ratio` });
      }
      if (bad.length >= 3) return bad;
    }
  }
  /**
   * A large ratio is not the defect; a ratio against nothing is.
   *
   * The first version of this flagged any DSCR above 10,000 and immediately
   * caught a case covering $255.63 of debt service with $2.85M of cash — a
   * facility from near-zero gearing, where 11,148x cover is simply true. That was
   * the invariant being wrong, not the engine. What actually goes wrong is a
   * ratio reported against a denominator that is not money, which is how the
   * cover ratios reached -8.4e14.
   */
  for (const p of results.periods) {
    if (p.dscr !== null && Number.isFinite(p.dscr) && Math.abs(p.debtService) < 1) {
      bad.push({
        id: 'B8',
        detail: `year ${p.year} reports DSCR ${p.dscr} against debt service of ${p.debtService}`,
      });
      break;
    }
  }
  return bad;
}

/** Every invariant that needs only one run of one case. */
export function checkInvariants(inputs: ModelInputs, results: ModelResults): Violation[] {
  return [
    ...a1NoNonFinite(results),
    ...a2LoadDerivation(inputs),
    ...a3CapexTotal(results),
    ...a3bDirectTotal(results),
    ...a4Funding(results),
    ...a5Pue(results),
    ...a6FreeCooling(results),
    ...a7CopBlend(results),
    ...a8Occupancy(results),
    ...b1Ebitda(results),
    ...b2DebtService(results),
    ...b3DebtRollForward(results),
    ...b4DebtRepaid(results),
    ...b5Dscr(results),
    ...b6Dsra(results),
    ...b7MonthlyReconciles(results),
    ...b8RatiosArePlausible(results),
  ];
}
