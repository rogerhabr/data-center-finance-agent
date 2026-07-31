import { AssumptionRow } from '../components/fields';
import type { ModelInputs, ModelResults } from '../engine/types';
import { usd } from '../format';
import type { Patch } from './types';

interface Props {
  inputs: ModelInputs;
  results: ModelResults;
  patch: Patch;
}

export function AssumptionsStage({ inputs, results, patch }: Props) {
  const { commercial: k, energy: e, opex: o, finance: f } = inputs;
  const stabilised = results.periods[results.stabilisedYear - 1];

  return (
    <>
      <div className="assumptionColumns">
        <section className="assumptionGroup">
          <h2>Commercial</h2>
          <AssumptionRow
            label="Contract price"
            hint="Per kW of contracted IT capacity, per month"
            value={k.priceUsdPerKwMonth}
            unit="USD"
            step={1}
            onChange={(value) => patch('commercial', 'priceUsdPerKwMonth', value)}
          />
          <AssumptionRow
            label="Price escalation"
            hint="Contractual annual uplift"
            value={k.priceEscalationPct}
            unit="%/yr"
            onChange={(value) => patch('commercial', 'priceEscalationPct', value)}
          />
          <AssumptionRow
            label="Stabilised occupancy"
            hint="Share of delivered capacity contracted"
            value={k.targetOccupancyPct}
            unit="%"
            onChange={(value) => patch('commercial', 'targetOccupancyPct', value)}
          />
          <AssumptionRow
            label="Lease-up period"
            hint="Phase COD to stabilised occupancy"
            value={k.leaseUpMonths}
            unit="months"
            step={1}
            onChange={(value) => patch('commercial', 'leaseUpMonths', value)}
          />
          <AssumptionRow
            label="Lease term"
            hint="Years from COD. 0 = rolling, no expiry"
            value={k.leaseTermYears}
            unit="years"
            step={1}
            onChange={(value) =>
              patch('commercial', 'leaseTermYears', Math.max(0, Math.round(value)))
            }
          />
          <AssumptionRow
            label="Churn"
            hint="Capacity assumed permanently unlet"
            value={k.churnPct}
            unit="%"
            onChange={(value) => patch('commercial', 'churnPct', value)}
          />
          <AssumptionRow
            label="Energy recharge"
            hint="Share of power cost billed to tenants"
            value={k.powerPassThroughPct}
            unit="%"
            onChange={(value) => patch('commercial', 'powerPassThroughPct', value)}
          />
        </section>

        <section className="assumptionGroup">
          <h2>Energy and operating cost</h2>
          <AssumptionRow
            label="Delivered tariff"
            hint="All-in industrial power price"
            value={e.tariffUsdPerKwh}
            unit="USD/kWh"
            step={0.005}
            onChange={(value) => patch('energy', 'tariffUsdPerKwh', value)}
          />
          <AssumptionRow
            label="Tariff escalation"
            hint="Annual uplift on delivered power"
            value={e.tariffEscalationPct}
            unit="%/yr"
            onChange={(value) => patch('energy', 'tariffEscalationPct', value)}
          />
          <AssumptionRow
            label="Grid carbon intensity"
            hint="Scope 2 emissions factor"
            value={e.gridIntensityKgPerKwh}
            unit="kg/kWh"
            step={0.01}
            onChange={(value) => patch('energy', 'gridIntensityKgPerKwh', value)}
          />
          <AssumptionRow
            label="Carbon price"
            hint="Applied to scope 2 emissions"
            value={e.carbonPriceUsdPerTon}
            unit="USD/t"
            step={5}
            onChange={(value) => patch('energy', 'carbonPriceUsdPerTon', value)}
          />
          <AssumptionRow
            label="Water cost"
            hint="Per MW of IT load per year"
            value={e.waterUsdPerMwYear}
            unit="USD"
            step={1000}
            onChange={(value) => patch('energy', 'waterUsdPerMwYear', value)}
          />
          <AssumptionRow
            label="Staff and soft services"
            hint="Per MW of delivered load per year"
            value={o.fixedOpexUsdPerMwYear}
            unit="USD"
            step={10_000}
            onChange={(value) => patch('opex', 'fixedOpexUsdPerMwYear', value)}
          />
          <AssumptionRow
            label="Planned maintenance"
            hint="Annual, on deployed capex"
            value={o.maintenancePctOfCapex}
            unit="%"
            step={0.05}
            onChange={(value) => patch('opex', 'maintenancePctOfCapex', value)}
          />
          <AssumptionRow
            label="Insurance"
            hint="Annual, on deployed capex"
            value={o.insurancePctOfCapex}
            unit="%"
            step={0.05}
            onChange={(value) => patch('opex', 'insurancePctOfCapex', value)}
          />
          <AssumptionRow
            label="Corporate overhead"
            hint="Recharge as a share of revenue"
            value={o.sgaPctOfRevenue}
            unit="%"
            step={0.25}
            onChange={(value) => patch('opex', 'sgaPctOfRevenue', value)}
          />
          <AssumptionRow
            label="Sustaining capex"
            hint="Share of revenue, deducted from CFADS"
            value={o.sustainingCapexPctOfRevenue}
            unit="%"
            step={0.25}
            onChange={(value) => patch('opex', 'sustainingCapexPctOfRevenue', value)}
          />
          <AssumptionRow
            label="Operating cost escalation"
            hint="Annual uplift on fixed cost"
            value={o.opexEscalationPct}
            unit="%/yr"
            onChange={(value) => patch('opex', 'opexEscalationPct', value)}
          />
        </section>

        <section className="assumptionGroup">
          <h2>Financing and returns</h2>
          <AssumptionRow
            label="Gearing"
            hint="Debt share of funded cost"
            value={f.gearingPct}
            unit="%"
            step={1}
            onChange={(value) => patch('finance', 'gearingPct', value)}
          />
          <AssumptionRow
            label="Interest rate"
            hint="All-in cost of debt"
            value={f.interestRatePct}
            unit="%/yr"
            step={0.05}
            onChange={(value) => patch('finance', 'interestRatePct', value)}
          />
          <AssumptionRow
            label="Debt tenor"
            hint="Amortisation from construction completion"
            value={f.debtTenorYears}
            unit="years"
            step={1}
            onChange={(value) => patch('finance', 'debtTenorYears', value)}
          />
          <AssumptionRow
            label="Arrangement fee"
            hint="Capitalised into funded cost"
            value={f.arrangementFeePct}
            unit="%"
            step={0.05}
            onChange={(value) => patch('finance', 'arrangementFeePct', value)}
          />
          <AssumptionRow
            label="DSCR covenant"
            hint="Minimum cover the lender requires"
            value={f.dscrCovenant}
            unit="×"
            step={0.05}
            onChange={(value) => patch('finance', 'dscrCovenant', value)}
          />
          <AssumptionRow
            label="Corporate tax rate"
            hint="Applied after loss carry-forward"
            value={f.taxRatePct}
            unit="%"
            step={0.5}
            onChange={(value) => patch('finance', 'taxRatePct', value)}
          />
          <AssumptionRow
            label="Shell depreciation life"
            hint="Straight line from placed in service"
            value={f.shellDepreciationYears}
            unit="years"
            step={1}
            onChange={(value) => patch('finance', 'shellDepreciationYears', value)}
          />
          <AssumptionRow
            label="M&E depreciation life"
            hint="Straight line from placed in service"
            value={f.meDepreciationYears}
            unit="years"
            step={1}
            onChange={(value) => patch('finance', 'meDepreciationYears', value)}
          />
          <AssumptionRow
            label="Discount rate"
            hint="Used for NPV and levelised cost"
            value={f.discountRatePct}
            unit="%"
            step={0.25}
            onChange={(value) => patch('finance', 'discountRatePct', value)}
          />
          <AssumptionRow
            label="Exit year"
            hint="0 holds the asset to the horizon"
            value={f.exitYear}
            unit="year"
            step={1}
            onChange={(value) => patch('finance', 'exitYear', Math.round(value))}
          />
          <AssumptionRow
            label="Exit EBITDA multiple"
            hint="Applied to exit-year EBITDA"
            value={f.exitEbitdaMultiple}
            unit="×"
            step={0.5}
            onChange={(value) => patch('finance', 'exitEbitdaMultiple', value)}
          />
          <AssumptionRow
            label="Tax on exit proceeds"
            hint="Charged before debt is repaid"
            value={f.exitTaxRatePct}
            unit="%"
            step={0.5}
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
