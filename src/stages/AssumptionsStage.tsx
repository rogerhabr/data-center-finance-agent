import { AssumptionRow } from '../components/fields';
import type {
  DiscountBasis,
  EnergyRechargeBasis,
  ModelInputs,
  ModelResults,
  PricingMode,
} from '../engine/types';
import { usd } from '../format';
import { adviceFor, type Advice } from '../engine/advice';
import type { FieldEdit } from '../collab';
import type { Patch } from './types';

interface Props {
  inputs: ModelInputs;
  results: ModelResults;
  patch: Patch;
  advice: Advice[];
  /** Who last changed a field, on a shared model. */
  editOn: (section: string, key: string) => FieldEdit | undefined;
}

export function AssumptionsStage({ inputs, results, patch , advice, editOn }: Props) {
  const { commercial: k, energy: e, opex: o, finance: f } = inputs;
  const stabilised = results.periods[results.stabilisedYear - 1];
  // `results` is built from the resolved inputs, so in yield mode this is the
  // rate the model actually charged rather than whatever is sitting in state.
  const impliedPrice = results.effectivePriceUsdPerKwMonth;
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
              <AssumptionRow
                label="Target yield on cost"
                hint="Stabilised EBITDA / funded cost"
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
                  {/* Say why it is blank rather than leaving the reader to guess:
                      the solve needs a target, a capacity and a cost, and it is
                      almost always the cost basis that is not entered yet. */}
                  <small>
                    {impliedPrice > 0
                      ? 'Solved to deliver the target yield'
                      : 'Needs a target yield, a contracted capacity and a cost basis'}
                  </small>
                </span>
                <b>
                  {impliedPrice > 0 ? impliedPrice.toFixed(2) : 'not yet'}
                </b>
                <em>USD/kW/mo</em>
              </div>
            </>
          ) : (
            <AssumptionRow
              label="Contract price"
              hint="Per kW/month"
              value={k.priceUsdPerKwMonth}
              unit="USD"
              step={1}
              advice={adviceFor(advice, 'commercial', 'priceUsdPerKwMonth')}
            edit={editOn('commercial', 'priceUsdPerKwMonth')}
            onChange={(value) => patch('commercial', 'priceUsdPerKwMonth', value)}
            />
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
              <b>Lease-up basis</b>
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
          <AssumptionRow
            label="Delivered tariff"
            hint="All-in delivered"
            value={e.tariffUsdPerKwh}
            unit="USD/kWh"
            step={0.005}
            advice={adviceFor(advice, 'energy', 'tariffUsdPerKwh')}
            edit={editOn('energy', 'tariffUsdPerKwh')}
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
            onChange={(value) => patch('energy', 'waterUsdPerMwYear', value)}
          />
          <AssumptionRow
            label="Staff and soft services"
            hint="Per MW/year"
            value={o.fixedOpexUsdPerMwYear}
            unit="USD"
            step={10_000}
            advice={adviceFor(advice, 'opex', 'fixedOpexUsdPerMwYear')}
            edit={editOn('opex', 'fixedOpexUsdPerMwYear')}
            onChange={(value) => patch('opex', 'fixedOpexUsdPerMwYear', value)}
          />
          <AssumptionRow
            label="Planned maintenance"
            hint="Of deployed capex"
            value={o.maintenancePctOfCapex}
            unit="%"
            step={0.05}
            edit={editOn('opex', 'maintenancePctOfCapex')}
            onChange={(value) => patch('opex', 'maintenancePctOfCapex', value)}
          />
          <AssumptionRow
            label="Insurance"
            hint="Of deployed capex"
            value={o.insurancePctOfCapex}
            unit="%"
            step={0.05}
            edit={editOn('opex', 'insurancePctOfCapex')}
            onChange={(value) => patch('opex', 'insurancePctOfCapex', value)}
          />
          <AssumptionRow
            label="Corporate overhead"
            hint="Of revenue"
            value={o.sgaPctOfRevenue}
            unit="%"
            step={0.25}
            edit={editOn('opex', 'sgaPctOfRevenue')}
            onChange={(value) => patch('opex', 'sgaPctOfRevenue', value)}
          />
          <AssumptionRow
            label="Sustaining capex"
            hint="Of revenue"
            value={o.sustainingCapexPctOfRevenue}
            unit="%"
            step={0.25}
            edit={editOn('opex', 'sustainingCapexPctOfRevenue')}
            onChange={(value) => patch('opex', 'sustainingCapexPctOfRevenue', value)}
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
            hint="0 = hold to horizon"
            value={f.exitYear}
            unit="year"
            step={1}
            onChange={(value) => patch('finance', 'exitYear', Math.round(value))}
          />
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
