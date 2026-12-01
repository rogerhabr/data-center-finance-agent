import { AssumptionRow, InfoHint,
  NullableAssumptionRow,
} from '../components/fields.js';
import type {
  CoverDenominator,
  DiscountBasis,
  EnergyRechargeBasis,
  ModelInputs,
  ModelResults,
  PricingMode,
  TerminalValueBasis,
} from '../engine/types.js';
import { ratio, usd } from '../format.js';
import { adviceFor, type Advice } from '../engine/advice.js';
import { gapFor, type BenchmarkGap } from '../engine/benchmark.js';
import { missingForSolve } from './pricingNotes.js';
import type { FieldEdit } from '../collab.js';
import type { Patch } from './types.js';

interface Props {
  inputs: ModelInputs;
  results: ModelResults;
  patch: Patch;
  advice: Advice[];
  /** How far each entered value sits from the reference for this case. */
  gaps: BenchmarkGap[];
  /** Who last changed a field, on a shared model. */
  editOn: (section: string, key: string) => FieldEdit | undefined;
}

/**
 * Stabilised EBITDA over funded cost — the development yield.
 *
 * It was the measure the two pricing rows claimed to be showing and neither was:
 * both are struck on rent. It is the lower of the two by the operating margin,
 * and it is the one an investment committee compares against a cost of capital,
 * so it is shown rather than described. Same component in both pricing modes,
 * because the number does not depend on which direction the rate was set from.
 */
function DevelopmentYieldRow({ results }: { results: ModelResults }) {
  const yieldPct = results.developmentYieldPct;
  return (
    <div className="assumptionRow derivedRow">
      <span>
        <b>Development yield</b>
        <small>
          {yieldPct > 0
            ? `Stabilised EBITDA ${usd(results.stabilisedEbitda)} / funded cost ${usd(results.capex.total)}`
            : 'Stabilised EBITDA / funded cost — needs an operating case and a cost basis'}
        </small>
      </span>
      <b>{yieldPct > 0 ? yieldPct.toFixed(2) : 'not yet'}</b>
      <em>%</em>
    </div>
  );
}

export function AssumptionsStage({ inputs, results, patch , advice, gaps, editOn }: Props) {
  const { commercial: k, energy: e, opex: o, finance: f } = inputs;
  const stabilised = results.periods[results.stabilisedYear - 1];
  // `results` is built from the resolved inputs, so in yield mode this is the
  // rate the model actually charged rather than whatever is sitting in state.
  const impliedPrice = results.effectivePriceUsdPerKwMonth;
  /*
   * The yield is struck on capacity contracted before churn — the engine's own
   * definition, mirrored in the exported workbook. So a case carrying churn
   * bills less rent than the solve assumed, and the target is not the return on
   * the money that actually arrives. That was invisible: the row reported the
   * target back verbatim whatever the churn. It is a real spread — at 10% churn
   * a 12% target returns 10.8% on billed rent — so it is said rather than left
   * for the reader to discover in the cash flow. Read from the engine, not
   * multiplied out here: a figure this screen computes for itself is a second
   * implementation of the same thing, which is how these two drifted apart.
   */
  const showBilled = k.churnPct > 0 && results.yieldOnBilledRentPct > 0;
  const missing = missingForSolve(inputs, results, k.pricingMode === 'yield' ? k.targetYieldOnCostPct : null);
  // Shown beside the WACC so the two legs of it are legible rather than implied.
  const afterTaxDebt = f.interestRatePct * (1 - f.taxRatePct / 100);

  return (
    <>
      <div className="assumptionColumns">
        <section className="assumptionGroup">
          <h2>Commercial</h2>
          {/* A development is normally underwritten from the return, not the
              rent: the yield is the requirement and the rate is the answer.
              Both directions are offered, and only the one in use is editable
              so the two can never disagree. */}
          <div className="assumptionRow modeRow">
            <span>
              <b>Price basis</b>
              <small>Which one you set; the other follows</small>
            </span>
            <select
              value={k.pricingMode}
              aria-label="Price basis"
              onChange={(event) => patch('commercial', 'pricingMode', event.target.value as PricingMode)}
            >
              <option value="price">Set the rate</option>
              <option value="yield">Set the yield on cost</option>
            </select>
            <em />
          </div>
          {k.pricingMode === 'yield' ? (
            <>
              {/* "Stabilised EBITDA / funded cost" described the development
                  yield, which is a different measure and a lower number — on the
                  default case 11.33% against the 15.63% this row reports. The
                  rate is solved from contracted rent, so the hint has to name
                  rent or it misstates what the entered target buys. Both yields
                  are now shown, which is what `pricing.ts` says they are for. */}
              <AssumptionRow
                label="Target yield on cost"
                hint="Contracted rent / funded cost"
                value={k.targetYieldOnCostPct}
                unit="%"
                step={0.25}
                advice={adviceFor(advice, 'commercial', 'targetYieldOnCostPct')}
                edit={editOn('commercial', 'targetYieldOnCostPct')}
            onChange={(value) => patch('commercial', 'targetYieldOnCostPct', value)}
              />
              <div className="assumptionRow derivedRow">
                <span>
                  <b>Implied contract price</b>
                  {/* Say which ingredient is absent, and where it is set. See
                      `missingForSolve` for why naming one beats listing three. */}
                  <small>
                    {impliedPrice !== null && impliedPrice > 0
                      ? 'Solved to deliver the target yield'
                      : (missing ?? 'Needs a target yield, a contracted capacity and a cost basis')}
                  </small>
                </span>
                <b>
                  {impliedPrice !== null && impliedPrice > 0 ? impliedPrice.toFixed(2) : 'not yet'}
                </b>
                <em>USD/kW/mo</em>
              </div>
              {showBilled ? (
                <div className="assumptionRow derivedRow">
                  <span>
                    <b>Yield on rent actually billed</b>
                    <small>
                      The target is struck on capacity contracted before churn; {k.churnPct}% is
                      permanently unlet, so this is what the rent that arrives earns on cost
                    </small>
                  </span>
                  <b>{results.yieldOnBilledRentPct.toFixed(2)}</b>
                  <em>%</em>
                </div>
              ) : null}
              <DevelopmentYieldRow results={results} />
            </>
          ) : (
            <>
              {/* Nullable: a hall with no contract rate earns nothing, which is not the
                  same as a hall let at nothing. Only in price mode — in yield mode the
                  rate is solved and this field is not shown at all. */}
              <NullableAssumptionRow
                label="Contract price"
                hint="Per kW/month"
                value={k.priceUsdPerKwMonth}
                unit="USD"
                step={1}
                advice={adviceFor(advice, 'commercial', 'priceUsdPerKwMonth')}
                edit={editOn('commercial', 'priceUsdPerKwMonth')}
                gap={gapFor(gaps, 'commercial', 'priceUsdPerKwMonth')}
                onChange={(value) => patch('commercial', 'priceUsdPerKwMonth', value)}
              />
              {/* The mirror of the yield mode's implied price. Setting a rate
                  without seeing the yield it produces is exactly how a case gets
                  priced at a number the investment committee then rejects, and
                  the yield is the measure that committee will ask for first. */}
              {/* The subtitle used to print the stabilised EBITDA as the
                  numerator of a number struck on rent, so the division a reader
                  could do by hand came out 4.3 points under the figure beside
                  it on the default case. The numerator shown is now the one
                  actually used, and the EBITDA measure has its own row. */}
              <div className="assumptionRow derivedRow">
                <span>
                  <b>Resulting yield on cost</b>
                  <small>
                    {results.yieldOnCostPct > 0
                      ? `Contracted rent ${usd(
                          (results.yieldOnCostPct / 100) * results.capex.total,
                        )} / funded cost ${usd(results.capex.total)}`
                      : (missingForSolve(inputs, results, null) ??
                        'Needs a rate, a contracted capacity and a cost basis')}
                  </small>
                </span>
                <b>{results.yieldOnCostPct > 0 ? results.yieldOnCostPct.toFixed(2) : 'not yet'}</b>
                <em>%</em>
              </div>
              {/* Same drag, same reason, whichever direction the rate was set
                  from: the yield above counts capacity that churn never lets. */}
              {showBilled ? (
                <div className="assumptionRow derivedRow">
                  <span>
                    <b>Yield on rent actually billed</b>
                    <small>
                      The yield above is struck on capacity contracted before churn; {k.churnPct}%
                      is permanently unlet
                    </small>
                  </span>
                  <b>{results.yieldOnBilledRentPct.toFixed(2)}</b>
                  <em>%</em>
                </div>
              ) : null}
              <DevelopmentYieldRow results={results} />
              <div className="assumptionRow derivedRow">
                <span>
                  <b>Spread over this structure</b>
                  <small>
                    {results.waccPct > 0
                      ? `Yield on cost less the ${results.waccPct.toFixed(2)}% cost of capital`
                      : 'Needs a capital structure'}
                  </small>
                </span>
                <b>
                  {results.yieldOnCostPct > 0 && results.waccPct > 0
                    ? `${(results.yieldOnCostPct - results.waccPct).toFixed(2)}`
                    : 'not yet'}
                </b>
                <em>pts</em>
              </div>
            </>
          )}
          <AssumptionRow
            label="Price escalation"
            hint="Annual uplift"
            value={k.priceEscalationPct}
            unit="%/yr"
            edit={editOn('commercial', 'priceEscalationPct')}
            onChange={(value) => patch('commercial', 'priceEscalationPct', value)}
          />
          <AssumptionRow
            label="Stabilised occupancy"
            hint="Of delivered capacity"
            value={k.targetOccupancyPct}
            unit="%"
            advice={adviceFor(advice, 'commercial', 'targetOccupancyPct')}
            edit={editOn('commercial', 'targetOccupancyPct')}
            onChange={(value) => patch('commercial', 'targetOccupancyPct', value)}
          />
          {/* The same number describes two different deals, so the basis is
              stated beside it rather than left to a reader's assumption. */}
          <div className="assumptionRow modeRow">
            <span>
              <b>
                Lease-up basis
                <InfoHint label="Lease-up basis">
                  <p>
                    The same number of months, two completely different deals. Which one you
                    are in decides when revenue starts and how fast it climbs.
                  </p>
                  <p>
                    <b>Progressive absorption</b> — the hall fills gradually. Capacity is let
                    a piece at a time and each piece bills as soon as it is let, so revenue
                    ramps from zero at COD to stabilised occupancy over the period. Use this
                    when you are selling to many tenants and the constraint is demand.
                  </p>
                  <p>
                    <b>Rent-free months conceded</b> — the hall is already let. The whole
                    capacity is committed at COD, and the months are a concession: the tenant
                    occupies and pays nothing, then pays for all of it. Revenue is zero, then
                    steps to full. Use this on a single-tenant pre-let, where the constraint
                    is what you gave away to win it.
                  </p>
                  <p>
                    Absorption is the gentler assumption. Conceding six months of free rent on
                    a fully committed hall costs more cash than six months of ramping into it,
                    because the ramp is still billing the part that is let.
                  </p>
                </InfoHint>
              </b>
              <small>What those months represent</small>
            </span>
            <select
              value={k.leaseUpMode}
              aria-label="Lease-up basis"
              onChange={(event) =>
                patch('commercial', 'leaseUpMode', event.target.value as 'rentFree' | 'absorption')
              }
            >
              <option value="rentFree">Rent-free months conceded</option>
              <option value="absorption">Progressive absorption</option>
            </select>
            <em />
          </div>
          <AssumptionRow
            label={k.leaseUpMode === 'rentFree' ? 'Free rent conceded' : 'Lease-up period'}
            hint={k.leaseUpMode === 'rentFree' ? 'Committed at COD, billed after' : 'COD to stabilised'}
            value={k.leaseUpMonths}
            unit="months"
            step={1}
            edit={editOn('commercial', 'leaseUpMonths')}
            onChange={(value) => patch('commercial', 'leaseUpMonths', value)}
          />
          <AssumptionRow
            label="Lease term"
            hint="From COD. 0 = rolling"
            value={k.leaseTermYears}
            unit="years"
            step={1}
            onChange={(value) =>
              patch('commercial', 'leaseTermYears', Math.max(0, Math.round(value)))
            }
          />
          <AssumptionRow
            label="Churn"
            hint="Permanently unlet"
            value={k.churnPct}
            unit="%"
            edit={editOn('commercial', 'churnPct')}
            onChange={(value) => patch('commercial', 'churnPct', value)}
          />
          <AssumptionRow
            label="Non-recurring revenue"
            hint="One-off charge at final COD"
            value={k.nonRecurringRevenueUsd}
            unit="USD"
            step={100_000}
            edit={editOn('commercial', 'nonRecurringRevenueUsd')}
            onChange={(value) => patch('commercial', 'nonRecurringRevenueUsd', value)}
          />
          <AssumptionRow
            label="Reservation revenue"
            hint="Per year, until final COD"
            value={k.reservationRevenueUsdPerYear}
            unit="USD"
            step={100_000}
            edit={editOn('commercial', 'reservationRevenueUsdPerYear')}
            onChange={(value) => patch('commercial', 'reservationRevenueUsdPerYear', value)}
          />
          <AssumptionRow
            label="Working capital"
            hint="Only the increase costs cash"
            value={k.workingCapitalPctOfRevenue}
            unit="% revenue"
            step={0.5}
            edit={editOn('commercial', 'workingCapitalPctOfRevenue')}
            info={
              <>
                <p>
                  The gap between billing a tenant and being paid. You have delivered the
                  power, the invoice is out, and the cash is not in — so that money is tied up
                  in the business and cannot be distributed.
                </p>
                <p>
                  Entered as a share of what is <b>invoiced</b>, which includes recharged
                  energy whether or not the recharge is presented as revenue. At 8% of a
                  revenue of $50m, $4m is sitting in receivables at any moment. 8% is roughly
                  a month of billing; 16% is two.
                </p>
                <p>
                  <b>Only the year-on-year increase costs cash.</b> The balance itself is not
                  a cost — it is recovered on the last invoice. What hits CFADS is the growth
                  in it, so working capital bites hardest through lease-up, when revenue is
                  climbing fastest, and goes to roughly zero once revenue is flat.
                </p>
              </>
            }
            onChange={(value) => patch('commercial', 'workingCapitalPctOfRevenue', value)}
          />
          <AssumptionRow
            label="Energy recharge"
            hint="Billed to tenants"
            value={k.powerPassThroughPct}
            unit="%"
            edit={editOn('commercial', 'powerPassThroughPct')}
            onChange={(value) => patch('commercial', 'powerPassThroughPct', value)}
          />
          {/* EBITDA is identical either way. What moves is the revenue base, and
              the margin is struck against the revenue base — so this choice is
              worth about twenty points of reported margin and no cash at all. */}
          <div className="assumptionRow modeRow">
            <span>
              <b>Recharge shown as</b>
              <small>Changes the revenue base, not the cash</small>
            </span>
            <select
              value={k.energyRecharge}
              aria-label="Recharge shown as"
              onChange={(event) =>
                patch('commercial', 'energyRecharge', event.target.value as EnergyRechargeBasis)
              }
            >
              <option value="net">Net — a pass-through, off both sides</option>
              <option value="gross">Gross — revenue and cost</option>
            </select>
            <em />
          </div>
          <div className="assumptionRow derivedRow">
            <span>
              <b>Stabilised margin</b>
              <small>
                {k.energyRecharge === 'net'
                  ? 'On rent. Recovered energy is in neither revenue nor cost.'
                  : 'On rent plus recharged energy, which earns nothing.'}
              </small>
            </span>
            <b>{results.stabilisedEbitdaMarginPct.toFixed(1)}</b>
            <em>%</em>
          </div>
        </section>

        <section className="assumptionGroup">
          <h2>Energy and operating cost</h2>
          {/* Nullable, because an unentered power price is not free power. Clearing this
              box makes the energy cost unknown throughout — on screen, to the agent, and
              in the workbook — rather than nought. */}
          <NullableAssumptionRow
            label="Delivered tariff"
            hint="All-in delivered"
            value={e.tariffUsdPerKwh}
            unit="USD/kWh"
            step={0.005}
            advice={adviceFor(advice, 'energy', 'tariffUsdPerKwh')}
            edit={editOn('energy', 'tariffUsdPerKwh')}
            gap={gapFor(gaps, 'energy', 'tariffUsdPerKwh')}
            onChange={(value) => patch('energy', 'tariffUsdPerKwh', value)}
          />
          <AssumptionRow
            label="Tariff escalation"
            hint="Annual uplift"
            value={e.tariffEscalationPct}
            unit="%/yr"
            edit={editOn('energy', 'tariffEscalationPct')}
            onChange={(value) => patch('energy', 'tariffEscalationPct', value)}
          />
          <AssumptionRow
            label="Grid carbon intensity"
            hint="Scope 2 factor"
            value={e.gridIntensityKgPerKwh}
            unit="kg/kWh"
            step={0.01}
            edit={editOn('energy', 'gridIntensityKgPerKwh')}
            gap={gapFor(gaps, 'energy', 'gridIntensityKgPerKwh')}
            onChange={(value) => patch('energy', 'gridIntensityKgPerKwh', value)}
          />
          <AssumptionRow
            label="Carbon price"
            hint="On scope 2"
            value={e.carbonPriceUsdPerTon}
            unit="USD/t"
            step={5}
            edit={editOn('energy', 'carbonPriceUsdPerTon')}
            onChange={(value) => patch('energy', 'carbonPriceUsdPerTon', value)}
          />
          <AssumptionRow
            label="Water cost"
            hint="Per MW/year"
            value={e.waterUsdPerMwYear}
            unit="USD"
            step={1000}
            edit={editOn('energy', 'waterUsdPerMwYear')}
            gap={gapFor(gaps, 'energy', 'waterUsdPerMwYear')}
            onChange={(value) => patch('energy', 'waterUsdPerMwYear', value)}
          />
          <AssumptionRow
            label="Site operations staff"
            hint="Per MW/year"
            value={o.fixedOpexUsdPerMwYear}
            unit="USD"
            step={10_000}
            advice={adviceFor(advice, 'opex', 'fixedOpexUsdPerMwYear')}
            edit={editOn('opex', 'fixedOpexUsdPerMwYear')}
            info={
              <>
                <p>
                  The shift team that runs the hall — operations, controls, escorts, the NOC.
                  Scales with delivered capacity, so an undelivered phase carries none of it.
                </p>
                <p>
                  Security and the hard-services FM contract used to be folded into this one
                  figure. They are separate lines now, because they are separately negotiated
                  and separately benchmarked — keep this one to the operations headcount or
                  you will count the same money twice.
                </p>
              </>
            }
            onChange={(value) => patch('opex', 'fixedOpexUsdPerMwYear', value)}
          />
          <AssumptionRow
            label="Facilities management"
            hint="Per MW/year"
            value={o.facilitiesManagementUsdPerMwYear}
            unit="USD"
            step={5_000}
            edit={editOn('opex', 'facilitiesManagementUsdPerMwYear')}
            info={
              <>
                <p>
                  The hard-services contract that holds the M&amp;E: the people and the
                  management wrapper around planned and reactive maintenance.
                </p>
                <p>
                  Distinct from <b>Planned maintenance</b> below, which is struck on capex and
                  buys the parts, the spares and the major overhauls. This line buys the
                  contract. Most FM tenders quote both, and a model that carries only one of
                  them is understating the cost of running the building.
                </p>
              </>
            }
            onChange={(value) => patch('opex', 'facilitiesManagementUsdPerMwYear', value)}
          />
          <AssumptionRow
            label="Security"
            hint="Per MW/year"
            value={o.securityUsdPerMwYear}
            unit="USD"
            step={5_000}
            edit={editOn('opex', 'securityUsdPerMwYear')}
            info={
              <p>
                Manned guarding, access control, CCTV monitoring and the compliance regime
                behind them. Its own line because it is contracted separately and because a
                tenant's security requirement can move it a long way without touching anything
                else in the build.
              </p>
            }
            onChange={(value) => patch('opex', 'securityUsdPerMwYear', value)}
          />
          <AssumptionRow
            label="Additional site staff"
            hint="Per year, flat"
            value={o.additionalSiteStaffUsdPerYear}
            unit="USD"
            step={100_000}
            edit={editOn('opex', 'additionalSiteStaffUsdPerYear')}
            info={
              <p>
                Headcount over and above the per-MW operations team — a client-facing
                engineer, a resident QA, a contractually obliged site manager. Flat rather
                than per MW, because an obligation like that does not halve when a phase
                slips. Starts with the first delivered capacity.
              </p>
            }
            onChange={(value) => patch('opex', 'additionalSiteStaffUsdPerYear', value)}
          />
          <AssumptionRow
            label="Land lease"
            hint="Per year, from year one"
            value={o.landLeaseUsdPerYear}
            unit="USD"
            step={100_000}
            edit={editOn('opex', 'landLeaseUsdPerYear')}
            info={
              <>
                <p>
                  Ground rent on a leasehold site. Leave it at zero on a freehold site, where
                  the acquisition sits in capex as <b>Land</b> on 04 Cost basis — entering it
                  in both places pays for the same ground twice.
                </p>
                <p>
                  Charged from <b>year one</b>, not from COD. A ground lease runs from
                  possession, so it is payable right through construction, and those are the
                  years with no revenue to carry it.
                </p>
              </>
            }
            onChange={(value) => patch('opex', 'landLeaseUsdPerYear', value)}
          />
          <AssumptionRow
            label="Management fee"
            hint="Of revenue"
            value={o.managementFeePctOfRevenue}
            unit="%"
            step={0.25}
            advice={adviceFor(advice, 'opex', 'managementFeePctOfRevenue')}
            edit={editOn('opex', 'managementFeePctOfRevenue')}
            info={
              <p>
                Asset or platform management fee, charged on <b>earned</b> revenue — rent plus
                any genuine markup on energy, never the recovered energy itself. Nobody earns
                a management fee for passing on the utility&apos;s bill.
              </p>
            }
            onChange={(value) => patch('opex', 'managementFeePctOfRevenue', value)}
          />
          <AssumptionRow
            label="Planned maintenance"
            hint="Of deployed capex"
            value={o.maintenancePctOfCapex}
            unit="%"
            step={0.05}
            advice={adviceFor(advice, 'opex', 'maintenancePctOfCapex')}
            edit={editOn('opex', 'maintenancePctOfCapex')}
            onChange={(value) => patch('opex', 'maintenancePctOfCapex', value)}
          />
          <AssumptionRow
            label="Insurance"
            hint="Of deployed capex"
            value={o.insurancePctOfCapex}
            unit="%"
            step={0.05}
            advice={adviceFor(advice, 'opex', 'insurancePctOfCapex')}
            edit={editOn('opex', 'insurancePctOfCapex')}
            onChange={(value) => patch('opex', 'insurancePctOfCapex', value)}
          />
          <AssumptionRow
            label="Corporate overhead"
            hint="Of revenue"
            value={o.sgaPctOfRevenue}
            unit="%"
            step={0.25}
            advice={adviceFor(advice, 'opex', 'sgaPctOfRevenue')}
            edit={editOn('opex', 'sgaPctOfRevenue')}
            onChange={(value) => patch('opex', 'sgaPctOfRevenue', value)}
          />
          <AssumptionRow
            label="Sustaining capex"
            hint="Of deployed capex"
            value={o.sustainingCapexPctOfCapex}
            unit="%"
            step={0.05}
            advice={adviceFor(advice, 'opex', 'sustainingCapexPctOfCapex')}
            edit={editOn('opex', 'sustainingCapexPctOfCapex')}
            info={
              <>
                <p>
                  Reinvestment to keep the asset at capacity: battery replacements, chiller
                  overhauls, the refresh that is capital rather than maintenance. Struck below
                  EBITDA, so it does not touch the margin — but it does come out of CFADS, and
                  therefore out of DSCR and out of equity cash.
                </p>
                <p>
                  Now a share of <b>deployed plant</b>, on the same base as planned maintenance:
                  land, capitalised interest and the arrangement fee are excluded. A compressor
                  costs what it costs whether the hall is half let or full, so a revenue base
                  made this line vanish through exactly the lease-up years when it should have
                  been climbing with the plant coming online.
                </p>
              </>
            }
            onChange={(value) => patch('opex', 'sustainingCapexPctOfCapex', value)}
          />
          <AssumptionRow
            label="Operating cost escalation"
            hint="Annual uplift"
            value={o.opexEscalationPct}
            unit="%/yr"
            edit={editOn('opex', 'opexEscalationPct')}
            onChange={(value) => patch('opex', 'opexEscalationPct', value)}
          />
        </section>

        <section className="assumptionGroup">
          <h2>Financing and returns</h2>
          <AssumptionRow
            label="Debt / equity"
            hint={`${f.gearingPct.toFixed(0)}% debt · ${(100 - f.gearingPct).toFixed(0)}% equity`}
            value={f.gearingPct}
            unit="% debt"
            step={1}
            advice={adviceFor(advice, 'finance', 'gearingPct')}
            edit={editOn('finance', 'gearingPct')}
            onChange={(value) => patch('finance', 'gearingPct', value)}
          />
          <AssumptionRow
            label="Interest rate"
            hint="All-in"
            value={f.interestRatePct}
            unit="%/yr"
            step={0.05}
            advice={adviceFor(advice, 'finance', 'interestRatePct')}
            edit={editOn('finance', 'interestRatePct')}
            onChange={(value) => patch('finance', 'interestRatePct', value)}
          />
          <AssumptionRow
            label="Debt tenor"
            hint="From COD"
            value={f.debtTenorYears}
            unit="years"
            step={1}
            advice={adviceFor(advice, 'finance', 'debtTenorYears')}
            edit={editOn('finance', 'debtTenorYears')}
            onChange={(value) => patch('finance', 'debtTenorYears', value)}
          />
          <AssumptionRow
            label="Arrangement fee"
            hint="Capitalised"
            value={f.arrangementFeePct}
            unit="%"
            step={0.05}
            edit={editOn('finance', 'arrangementFeePct')}
            onChange={(value) => patch('finance', 'arrangementFeePct', value)}
          />
          <AssumptionRow
            label="Commitment fee"
            hint="On the undrawn facility"
            value={f.commitmentFeePct}
            unit="%/yr"
            step={0.1}
            edit={editOn('finance', 'commitmentFeePct')}
            onChange={(value) => patch('finance', 'commitmentFeePct', value)}
          />
          <AssumptionRow
            label="Refinancing tenor"
            hint="0 = never refinanced"
            value={f.refinancingTenorYears}
            unit="years"
            step={1}
            edit={editOn('finance', 'refinancingTenorYears')}
            onChange={(value) => patch('finance', 'refinancingTenorYears', value)}
          />
          <AssumptionRow
            label="Refinancing fee"
            hint="On the balance outstanding"
            value={f.refinancingFeePct}
            unit="%"
            step={0.25}
            edit={editOn('finance', 'refinancingFeePct')}
            onChange={(value) => patch('finance', 'refinancingFeePct', value)}
          />
          <AssumptionRow
            label="DSCR covenant"
            hint="Lender minimum"
            value={f.dscrCovenant}
            unit="×"
            step={0.05}
            edit={editOn('finance', 'dscrCovenant')}
            onChange={(value) => patch('finance', 'dscrCovenant', value)}
          />
          <AssumptionRow
            label="Corporate tax rate"
            hint="After loss carry-forward"
            value={f.taxRatePct}
            unit="%"
            step={0.5}
            edit={editOn('finance', 'taxRatePct')}
            gap={gapFor(gaps, 'finance', 'taxRatePct')}
            onChange={(value) => patch('finance', 'taxRatePct', value)}
          />
          <AssumptionRow
            label="Shell depreciation life"
            hint="Straight line"
            value={f.shellDepreciationYears}
            unit="years"
            step={1}
            advice={adviceFor(advice, 'finance', 'shellDepreciationYears')}
            edit={editOn('finance', 'shellDepreciationYears')}
            onChange={(value) => patch('finance', 'shellDepreciationYears', value)}
          />
          <AssumptionRow
            label="M&E depreciation life"
            hint="Straight line"
            value={f.meDepreciationYears}
            unit="years"
            step={1}
            advice={adviceFor(advice, 'finance', 'meDepreciationYears')}
            edit={editOn('finance', 'meDepreciationYears')}
            onChange={(value) => patch('finance', 'meDepreciationYears', value)}
          />
          <AssumptionRow
            label="Debt service reserve"
            hint="Months held · 0 = none"
            value={f.dsraMonthsOfDebtService}
            unit="months"
            step={1}
            edit={editOn('finance', 'dsraMonthsOfDebtService')}
            onChange={(value) =>
              patch('finance', 'dsraMonthsOfDebtService', Math.max(0, Math.round(value)))
            }
          />
          {f.dsraMonthsOfDebtService > 0 ? (
            <div className="assumptionRow derivedRow">
              <span>
                <b>Cash trapped at peak</b>
                <small>Filled from operating cash before any distribution</small>
              </span>
              <b>{results.peakDsraBalance > 0 ? usd(results.peakDsraBalance) : 'not yet'}</b>
              <em>USD</em>
            </div>
          ) : null}
          {/* NPV and both levelised measures run on unlevered cash, so the rate
              that belongs against them is a WACC. Deriving it is the default;
              entering one is for a committee hurdle, which is a policy choice
              rather than an arithmetic one. */}
          <div className="assumptionRow modeRow">
            <span>
              <b>Discount rate basis</b>
              <small>What values the unlevered cash flow</small>
            </span>
            <select
              value={f.discountRateBasis}
              aria-label="Discount rate basis"
              onChange={(event) =>
                patch('finance', 'discountRateBasis', event.target.value as DiscountBasis)
              }
            >
              <option value="wacc">Derive from the capital structure</option>
              <option value="entered">Set the rate</option>
            </select>
            <em />
          </div>
          {/* A term-sheet question, not an arithmetic one. The two answers only
              differ while the facility is still drawing, and in that year the
              difference is between a cover ratio and none at all — so the model
              asks rather than picking, and defaults to the market position. */}
          <div className="assumptionRow modeRow">
            <span>
              <b>Cover ratio denominator</b>
              {/* "(market default)" moved off the option and into the hint: as
                  part of the longest option it set the width of the whole
                  control, and the note below already says which way the market
                  reads it at far greater length. */}
              <small>What LLCR and PLCR divide by; brought forward is the market default</small>
            </span>
            <select
              value={f.coverDenominator}
              aria-label="Cover ratio denominator"
              onChange={(event) =>
                patch('finance', 'coverDenominator', event.target.value as CoverDenominator)
              }
            >
              <option value="atPeriodStart">Balance brought forward</option>
              <option value="includingDrawdown">Including the year&rsquo;s drawdown</option>
            </select>
            <em />
          </div>
          <p className="assumptionNote">
            {f.coverDenominator === 'atPeriodStart'
              ? 'LLCR is an operating-period covenant, first tested at the first repayment date. While the facility is still drawing there is no balance brought forward, so no ratio is reported rather than one being invented.'
              : 'Cover is tested from financial close against the facility as drawn, so the drawdown year reports a ratio. Use this to match a term sheet that defines it that way.'}
          </p>

          {f.discountRateBasis === 'wacc' ? (
            <>
              <AssumptionRow
                label="Cost of equity"
                hint="Equity's required return"
                value={f.costOfEquityPct}
                unit="%"
                step={0.25}
                advice={adviceFor(advice, 'finance', 'costOfEquityPct')}
                edit={editOn('finance', 'costOfEquityPct')}
                onChange={(value) => patch('finance', 'costOfEquityPct', value)}
              />
              <div className="assumptionRow derivedRow">
                <span>
                  <b>WACC</b>
                  <small>
                    {`${f.gearingPct}% debt at ${afterTaxDebt.toFixed(2)}% after tax · ${(
                      100 - f.gearingPct
                    ).toFixed(0)}% equity at ${f.costOfEquityPct}%`}
                  </small>
                </span>
                <b>{results.waccPct > 0 ? results.waccPct.toFixed(2) : 'not yet'}</b>
                <em>%</em>
              </div>
            </>
          ) : (
            <>
              <AssumptionRow
                label="Discount rate"
                hint="For NPV"
                value={f.discountRatePct}
                unit="%"
                step={0.25}
                advice={adviceFor(advice, 'finance', 'discountRatePct')}
                edit={editOn('finance', 'discountRatePct')}
                onChange={(value) => patch('finance', 'discountRatePct', value)}
              />
              <div className="assumptionRow derivedRow">
                <span>
                  <b>This structure costs</b>
                  <small>What a WACC would be, for comparison</small>
                </span>
                <b>{results.waccPct > 0 ? results.waccPct.toFixed(2) : 'n/a'}</b>
                <em>%</em>
              </div>
            </>
          )}
          <AssumptionRow
            label="Exit year"
            hint={`Years from first go-live, not contract closing. Model year ${results.exitModelYear || 'none'}. 0 = hold to horizon.`}
            value={f.exitYear}
            unit="year"
            step={1}
            onChange={(value) => patch('finance', 'exitYear', Math.round(value))}
          />
          <div className="assumptionRow">
            <span>
              <b>
                Terminal value basis
                <InfoHint label="Terminal value basis">
                  A multiple is how a sale is underwritten before there is a bid: the exit year&apos;s
                  EBITDA times the multiple comparable assets trade at. Enter the value instead when
                  you already have the figure — a valuation, a signed offer, a price the board has
                  agreed — and the model reports the multiple it implies rather than assuming one.
                  Either way the proceeds are taxed, debt is repaid out of them and the reserve is
                  released.
                </InfoHint>
              </b>
              <small>How the sale price is arrived at</small>
            </span>
            <select
              value={f.terminalValueBasis}
              aria-label="Terminal value basis"
              onChange={(event) =>
                patch('finance', 'terminalValueBasis', event.target.value as TerminalValueBasis)
              }
            >
              {/* Short enough to read in this column without clipping; the
                  explainer on the label carries the detail. */}
              <option value="multiple">Multiple on exit EBITDA</option>
              <option value="entered">Enter the value</option>
            </select>
            <em />
          </div>
          {f.terminalValueBasis === 'multiple' ? (
            <>
              <AssumptionRow
                label="Exit EBITDA multiple"
                hint="On exit-year EBITDA"
                value={f.exitEbitdaMultiple}
                unit="×"
                step={0.5}
                advice={adviceFor(advice, 'finance', 'exitEbitdaMultiple')}
                edit={editOn('finance', 'exitEbitdaMultiple')}
                onChange={(value) => patch('finance', 'exitEbitdaMultiple', value)}
              />
              <div className="assumptionRow derivedRow">
                <span>
                  <b>Terminal value</b>
                  <small>
                    {f.exitYear >= 1
                      // `ratio` already carries the multiplication sign, so a
                      // second one here read as "18.0× × $76M".
                      ? `${ratio(f.exitEbitdaMultiple)} on ${usd(results.terminalValueEbitda)} of model year ${results.exitModelYear} EBITDA (exit year ${f.exitYear} from first go-live)`
                      : 'No exit set — the case is held to the horizon'}
                  </small>
                </span>
                <b>{f.exitYear >= 1 ? usd(results.exitEnterpriseValue) : 'n/a'}</b>
                <em>before tax</em>
              </div>
            </>
          ) : (
            <>
              <AssumptionRow
                label="Terminal value"
                hint="Enterprise value at exit, before tax"
                value={f.terminalValueUsd}
                unit="USD"
                step={1_000_000}
                advice={adviceFor(advice, 'finance', 'terminalValueUsd')}
                edit={editOn('finance', 'terminalValueUsd')}
                onChange={(value) => patch('finance', 'terminalValueUsd', value)}
              />
              {/* The reciprocal of the row above. Someone entering a price needs
                  to see what it is paying for the earnings, which is the only
                  way to tell whether an agreed figure is a sensible one. */}
              <div className="assumptionRow derivedRow">
                <span>
                  <b>Implied multiple</b>
                  <small>
                    {f.exitYear >= 1
                      ? `Against ${usd(results.terminalValueEbitda)} of model year ${results.exitModelYear} EBITDA (exit year ${f.exitYear} from first go-live)`
                      : 'No exit set — the case is held to the horizon'}
                  </small>
                </span>
                <b>
                  {results.impliedExitMultiple === null
                    ? 'n/a'
                    : results.impliedExitMultiple.toFixed(1)}
                </b>
                <em>×</em>
              </div>
            </>
          )}
          <AssumptionRow
            label="Tax on exit proceeds"
            hint="Before debt repayment"
            value={f.exitTaxRatePct}
            unit="%"
            step={0.5}
            edit={editOn('finance', 'exitTaxRatePct')}
            onChange={(value) => patch('finance', 'exitTaxRatePct', value)}
          />
        </section>
      </div>

      <div className="actionBar">
        <div>
          <span>Stabilised revenue, year {results.stabilisedYear}</span>
          <b>{usd(stabilised?.revenue ?? 0)}</b>
        </div>
        <div>
          <span>Stabilised EBITDA</span>
          <b>{usd(results.stabilisedEbitda)}</b>
        </div>
        <div>
          <span>Levelised cost of capacity</span>
          <b>${results.levelisedCostUsdPerKwMonth.toFixed(0)}/kW/mo</b>
        </div>
      </div>
    </>
  );
}
