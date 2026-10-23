import type { ModelInputs } from './types.js';

const MONTHS = 12;

/**
 * How much contracted income is left at a given date, and across how much of the book.
 *
 * One definition, in one place, because this is one quantity. It was computed inside
 * `privateEquity.ts` for the panel to report and nowhere else, which meant the exit
 * valuation in `model.ts` could not see it — see `exitEnterpriseValue`. Copying the
 * calculation to the second caller would have made it two numbers for one quantity,
 * which this repository has been bitten by before, so it moved here instead.
 */
export interface LeaseExpiry {
  /**
   * Weighted average unexpired lease term at the date, in years.
   *
   * Null on a rolling book — `leaseTermYears` of zero — where capacity re-lets
   * indefinitely and there is no expiry to average. That is a different fact from
   * zero, which means everything has expired, and the two must not price alike.
   */
  waleYears: number | null;
  /**
   * Share of capacity still under contract at the date, %.
   *
   * The companion figure, because a WALE can look respectable while most of the book
   * has already gone: three phases expired and one with eight years left averages
   * eight years over the one that is left. This says how much of the asset that
   * average covers.
   */
  contractedPct: number | null;
}

/**
 * The lease book as it stands at `atYear`.
 *
 * Reconstructed from the three inputs the COD dates come from rather than read off the
 * period series: the periods carry contracted capacity per year, which cannot say
 * *when* each tranche expires, and the expiry profile is the whole question.
 *
 * Each phase's lease runs from its own commercial operation date, so a term signed for
 * the last phase still has years to run when the first phase's has expired. That is why
 * this is a weighted average and not simply `leaseTermYears - elapsed`.
 */
/**
 * Each phase's commercial operation date, in months from financial close.
 *
 * Extracted because three things now need to know where the CODs fall — the WALE below,
 * the expiry dates below that, and the lease-expiry advice — and the layout is the whole
 * subtlety: a lease does not start when the model does, it starts when its phase is
 * handed over, so a 15-year term signed on a 22-month build expires in year 16.8 and not
 * in year 15. Writing that arithmetic out three times is how the three come to disagree.
 */
function codMonths(t: ModelInputs['technical']): number[] {
  const phases = Math.max(1, Math.round(t.phases));
  const spacing = Math.max(0, Math.round(t.phaseSpacingMonths));
  const construction = Math.max(0, Math.round(t.constructionMonths));
  return Array.from({ length: phases }, (_, phase) => construction + phase * spacing);
}

/**
 * When the first and last phases' leases expire, as model years.
 *
 * Null on a rolling book, where there is no expiry at all — the same distinction the
 * WALE above draws, and for the same reason: "never" and "now" must not read alike.
 *
 * These are dates, not durations, and that is the point of them. The lease-expiry advice
 * used to report `leaseTermYears` as the year of expiry and test it against the horizon,
 * which compares a duration with a date. On the shipped Dubai case that told the reader a
 * 15-year lease expired in year 15, when the first phase rolls off in year 16.8, the last
 * in year 19.1, and the building is not fully empty until year 21.
 */
export interface LeaseExpiryDates {
  /** Model year the earliest phase's lease ends — when capacity starts rolling off. */
  firstYear: number;
  /** Model year the latest phase's lease ends — when the building is wholly vacant. */
  lastYear: number;
}

export function leaseExpiryDates(inputs: ModelInputs): LeaseExpiryDates | null {
  const k = inputs.commercial;
  if (!(k.leaseTermYears > 0)) return null;
  const cods = codMonths(inputs.technical);
  const termMonths = k.leaseTermYears * MONTHS;
  return {
    firstYear: (Math.min(...cods) + termMonths) / MONTHS,
    lastYear: (Math.max(...cods) + termMonths) / MONTHS,
  };
}

/**
 * The shortest term that keeps the whole book let to a given model year.
 *
 * Counted back from the LAST phase's handover, because that is the lease that has to
 * reach the date. It is shorter than the horizon, not longer: the last COD is already
 * some way into the model, so on the shipped Dubai case a 21-year term carries a 25-year
 * horizon. Recommending the horizon itself — which the advice used to do — is safe but
 * asks for four years of term nobody needs.
 */
export function termToCoverYear(inputs: ModelInputs, year: number): number {
  const lastCod = Math.max(...codMonths(inputs.technical));
  return Math.max(1, Math.ceil(year - lastCod / MONTHS));
}

export function leaseExpiryAt(inputs: ModelInputs, atYear: number): LeaseExpiry {
  const k = inputs.commercial;
  const t = inputs.technical;
  if (!(k.leaseTermYears > 0) || atYear < 1) {
    return { waleYears: null, contractedPct: null };
  }
  const cods = codMonths(t);
  const phases = cods.length;
  const atMonth = atYear * MONTHS;
  const termMonths = k.leaseTermYears * MONTHS;

  let weighted = 0;
  let live = 0;
  for (const cod of cods) {
    const remainingMonths = Math.max(0, cod + termMonths - atMonth);
    if (remainingMonths <= 0) continue;
    // Equal capacity per phase, so the weight is the share of phases still let.
    weighted += remainingMonths / MONTHS;
    live += 1;
  }
  return {
    // No live lease means no unexpired term. Zero is the answer, and it is the
    // alarming one — not a division by zero to be hidden.
    waleYears: live === 0 ? 0 : weighted / live,
    contractedPct: (live / phases) * 100,
  };
}

/**
 * How much tighter contracted income capitalises than income that has to be re-let.
 *
 * This is the one parameter the whole WALE-aware exit rests on, so it is stated rather
 * than buried. Two buildings with identical earnings do not fetch identical prices when
 * one has a decade of signed rent ahead of it and the other's lease expires on
 * completion: the second carries re-letting risk — void, incentives, a rent struck at
 * whatever the market is then — and a buyer prices that risk as a wider yield.
 *
 * Without a spread there is no mechanism at all. Two alternatives were worked through
 * and both fail: anchoring the entered multiple to the case's own lease term makes a
 * *shorter* WALE worth *more*, because a reversion arriving sooner discounts back less;
 * and assuming expiring space re-lets at the same EBITDA reproduces exactly the flat
 * behaviour this exists to fix, since then the lease length changes nothing.
 *
 * Basis: `estimated`. It is the order of magnitude prime long-let assets trade inside
 * short or vacant equivalents, and it is a judgement rather than a figure read from a
 * publication — the yield surveys that carry it could not be reached from this sandbox.
 * It is deliberately at the low end: it moves every exit that has contracted term left,
 * so erring small understates the uplift rather than overstating it.
 *
 * verifyAt: CBRE, JLL or Cushman & Wakefield cap rate surveys, which publish prime
 * versus secondary and let versus vacant yields by market; or a data centre
 * transaction comparable with the WALE disclosed.
 */
export const CONTRACTED_YIELD_TIGHTENING_PCT = 0.75;

export interface ExitValuation {
  /** What the asset is worth at the exit, before tax and debt. */
  enterpriseValue: number;
  /** The yield contracted income was capitalised at, %. */
  contractedYieldPct: number;
  /** The yield the reversion was capitalised at, %, which the entered multiple sets. */
  reversionaryYieldPct: number;
  /** Unexpired term the valuation priced, in years. Null on a rolling book. */
  waleYears: number | null;
}

/**
 * What a buyer pays at the exit, given what is left of the lease.
 *
 * The entered exit multiple defines the *reversionary* yield — what the asset is worth
 * once its contracted run is over and the space has to stand on the open market. An
 * asset whose lease expires on the day of sale is worth exactly that, so a case with no
 * unexpired term prices identically to the flat multiple this replaced. Everything above
 * it is the contracted years, capitalised at the tighter yield they earn, plus the
 * reversion discounted back across them.
 *
 *   EV = EBITDA x [ annuity(W, contracted) + (1 / reversionary) / (1 + contracted)^W ]
 *
 * A rolling book has no expiry, so there is nothing to discount back and nothing to
 * capitalise separately: it is the multiple as entered.
 *
 * The flat multiple it replaces was the reason the sensitivity grid stopped responding
 * to lease term. Sold in year ten, a lease with ten years left and a lease expiring that
 * morning both priced at the same multiple of the same earnings, so every row at or past
 * the exit year printed the same number and the grid implied the lease length did not
 * matter. It is most of what the buyer is paying for.
 */
export function exitValuation(
  inputs: ModelInputs,
  exitEbitda: number,
  exitYear: number,
): ExitValuation {
  const multiple = inputs.finance.exitEbitdaMultiple;
  const { waleYears } = leaseExpiryAt(inputs, exitYear);
  const reversionaryYieldPct = multiple > 0 ? 100 / multiple : 0;

  // No usable multiple, or a rolling book with no expiry to price: the entered figure
  // stands as it is. Returning the bare product keeps an entered terminal value and a
  // zero multiple behaving exactly as before.
  if (!(multiple > 0) || waleYears === null || waleYears <= 0) {
    return {
      enterpriseValue: exitEbitda * multiple,
      contractedYieldPct: reversionaryYieldPct,
      reversionaryYieldPct,
      waleYears,
    };
  }

  // The contracted yield cannot go to or below zero however wide the tightening is set,
  // because capitalising at zero is an infinite price.
  const contractedYieldPct = Math.max(
    reversionaryYieldPct * 0.25,
    reversionaryYieldPct - CONTRACTED_YIELD_TIGHTENING_PCT,
  );
  const dc = contractedYieldPct / 100;
  const annuity = (1 - (1 + dc) ** -waleYears) / dc;
  const reversion = (1 / (reversionaryYieldPct / 100)) * (1 + dc) ** -waleYears;
  return {
    enterpriseValue: exitEbitda * (annuity + reversion),
    contractedYieldPct,
    reversionaryYieldPct,
    waleYears,
  };
}
