import { checkSummary } from '../engine/checks.js';
import { EquityWaterfall } from '../components/EquityWaterfall.js';
import { GuidedResolution } from '../components/GuidedResolution.js';
import type { CheckResult, ModelInputs, ModelResults } from '../engine/types.js';
import { num, pct, ratio, usd, years } from '../format.js';

interface Props {
  inputs: ModelInputs;
  results: ModelResults;
  checks: readonly CheckResult[];
}

/** Percentage-point gap, signed, so a timing difference reads as a difference. */
function signed(points: number): string {
  if (!Number.isFinite(points) || Math.abs(points) < 0.05) return 'level with annual';
  return `${points > 0 ? '+' : ''}${points.toFixed(1)} pts`;
}

export function ReviewStage({ inputs, results, checks }: Props) {
  const summary = checkSummary(checks);
  const stabilised = results.periods[results.stabilisedYear - 1];

  // The multiple the exit actually represents. On an entered terminal value the
  // `exitEbitdaMultiple` field is stale by definition — the model was told not
  // to use it — so quoting it here would put a number on screen that no figure
  // in the case was struck on.
  const exitMultipleLabel =
    results.impliedExitMultiple === null
      ? 'n/a'
      : ratio(results.impliedExitMultiple);

  const outputs: Array<{ label: string; value: string; detail: string }> = [
    {
      label: 'UNLEVERED IRR (WITH TV)',
      value: pct(results.projectIrrWithTvPct),
      detail: `Exit year ${inputs.finance.exitYear} · ${exitMultipleLabel}`,
    },
    {
      label: 'UNLEVERED IRR (WITHOUT TV)',
      value: pct(results.projectIrrNoTvPct),
      detail: 'No exit proceeds',
    },
    {
      label: 'LEVERED IRR (WITH TV)',
      value: pct(results.equityIrrWithTvPct),
      detail: `${inputs.finance.gearingPct}% gearing at ${inputs.finance.interestRatePct}%`,
    },
    {
      label: 'LEVERED IRR (WITHOUT TV)',
      value: pct(results.equityIrrNoTvPct),
      detail: 'No exit proceeds',
    },
    {
      label: 'LEVERED XIRR (DATED)',
      value: pct(results.equityReturnTiming.xirrPct),
      detail: `Monthly cash from ${inputs.technical.startDate} · ${signed(
        (results.equityReturnTiming.xirrPct ?? 0) - (results.equityReturnTiming.annualPct ?? 0),
      )} vs annual`,
    },
    {
      label: 'UNLEVERED XIRR (DATED)',
      value: pct(results.projectReturnTiming.xirrPct),
      detail: `${signed(
        (results.projectReturnTiming.xirrPct ?? 0) - (results.projectReturnTiming.annualPct ?? 0),
      )} vs annual`,
    },
    {
      label: 'DEVELOPMENT YIELD',
      value: pct(results.developmentYieldPct),
      detail: `Build multiple ${ratio(results.buildMultiple)}`,
    },
    {
      label: 'PROJECT NPV',
      value: usd(results.projectNpv),
      detail:
        inputs.finance.discountRateBasis === 'wacc'
          ? `At the ${results.waccPct.toFixed(2)}% WACC`
          : `At an entered ${results.discountRatePctUsed.toFixed(2)}% · WACC is ${results.waccPct.toFixed(2)}%`,
    },
    {
      label: 'MINIMUM DSCR',
      value: ratio(results.minDscr),
      detail: `Covenant ${ratio(inputs.finance.dscrCovenant)} · avg ${ratio(results.avgDscr)}`,
    },
    {
      label: 'INTEREST COVER',
      value: ratio(results.minInterestCover),
      detail: 'Worst year, CFADS / interest',
    },
    {
      label: 'DEBT / EBITDA',
      value: ratio(results.peakDebtToEbitda),
      detail: 'Peak gross leverage on contracted earnings',
    },
    {
      label: 'CONTRACT PRICE',
      value:
        results.effectivePriceUsdPerKwMonth === null
          ? 'unknown'
          : `$${results.effectivePriceUsdPerKwMonth.toFixed(2)}`,
      detail:
        inputs.commercial.pricingMode === 'yield'
          ? `Implied by a ${inputs.commercial.targetYieldOnCostPct}% target yield on cost`
          : 'Entered rate, per kW/month',
    },
    {
      label: 'EQUITY PAYBACK',
      value: years(results.equityPaybackYears),
      detail: `MOIC ${ratio(results.equityMoic)}`,
    },
    {
      label: 'STABILISED EBITDA',
      value: usd(results.stabilisedEbitda),
      detail: `${pct(results.stabilisedEbitdaMarginPct)} margin · year ${results.stabilisedYear}`,
    },
    {
      label: 'LEVELISED CAPACITY COST',
      value: `$${results.levelisedCostUsdPerKwMonth.toFixed(0)}`,
      detail: `/kW/mo break-even vs $${results.levelisedRevenueUsdPerKwMonth.toFixed(0)} earned · exit excluded`,
    },
    {
      label: 'BLENDED ENERGY COST',
      value:
        results.blendedEnergyCostUsdPerKwh === null
          ? 'unknown'
          : `$${results.blendedEnergyCostUsdPerKwh.toFixed(3)}`,
      detail:
        results.blendedEnergyCostUsdPerKwh === null
          ? `no tariff entered, so the cost of power is unknown rather than zero · ${num(stabilised?.energyMwh ?? 0)} MWh`
          : `/kWh · ${num(stabilised?.energyMwh ?? 0)} MWh`,
    },
    {
      label: 'TERMINAL VALUE (POST TAX)',
      value: usd(results.exitEnterpriseValuePostTax),
      detail:
        inputs.finance.terminalValueBasis === 'entered'
          ? `${usd(results.exitEnterpriseValue)} entered, ${exitMultipleLabel} implied, less ${pct(inputs.finance.exitTaxRatePct)} tax`
          : `${exitMultipleLabel} on ${usd(results.terminalValueEbitda)} less ${pct(inputs.finance.exitTaxRatePct)} tax`,
    },
    {
      label: 'EXIT EQUITY VALUE',
      value: usd(results.exitEquityValue),
      detail: 'Less debt outstanding, plus the reserve released',
    },
  ];

  return (
    <>
      <div className="reviewSummary">
        <div>
          <span>TOTAL FUNDED COST</span>
          <b>{usd(results.capex.total)}</b>
        </div>
        <div>
          <span>FUNDED COST PER MW</span>
          <b>{usd(results.capex.usdPerMwIt, 2)}</b>
        </div>
        <div>
          <span>DEBT / EQUITY</span>
          <b>
            {usd(results.debtFunded)} / {usd(results.equityFunded)}
          </b>
        </div>
        <div>
          <span>LEASE TERM</span>
          <b>
            {inputs.commercial.leaseTermYears > 0
              ? `${inputs.commercial.leaseTermYears} years`
              : 'Rolling'}
          </b>
        </div>
      </div>

      {summary.fail > 0 ? (
        <div className="technicalWarning">
          {summary.fail} check{summary.fail === 1 ? '' : 's'} failed.
        </div>
      ) : null}

      <div className="outputGrid">
        {outputs.map((output) => (
          <article key={output.label}>
            <span>{output.label}</span>
            <b>{output.value}</b>
            <small>{output.detail}</small>
          </article>
        ))}
      </div>

      <section className="modelChecks">
        <h2>Checks</h2>
        {checks.map((check) => (
          <div key={check.id}>
            <span>{check.label}</span>
            <b className={check.status === 'warn' ? 'amber' : check.status === 'fail' ? 'red' : ''}>
              {check.status === 'pass' ? 'PASS' : check.status === 'warn' ? 'REVIEW' : 'FAIL'}
              <em>{check.value}</em>
            </b>
            <small>{check.detail}</small>
            <GuidedResolution
              issue={{ id: check.id, label: check.label, detail: check.detail }}
              failed={check.status === 'fail'}
              inputs={inputs}
              results={results}
            />
          </div>
        ))}
      </section>

      <div className="actionBar">
        <div className={`validationStatus ${summary.verdict === 'pass' ? 'pass' : 'fail'}`}>
          <b>
            {summary.pass} / {checks.length} pass
          </b>
          <small>
            {summary.warn} TO REVIEW · {summary.fail} FAILED
          </small>
        </div>
        <div>
          <span>Cash flow years modelled</span>
          <b>{results.periods.length}</b>
        </div>
      </div>

      <EquityWaterfall
        periods={results.periods}
        exitEquityValue={results.exitEquityValue}
        exitYear={results.exitModelYear}
      />
    </>
  );
}
