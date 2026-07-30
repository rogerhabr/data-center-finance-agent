import { checkSummary } from '../engine/checks';
import type { CheckResult, ModelInputs, ModelResults } from '../engine/types';
import { num, pct, ratio, usd, years } from '../format';

interface Props {
  inputs: ModelInputs;
  results: ModelResults;
  checks: readonly CheckResult[];
}

export function ReviewStage({ inputs, results, checks }: Props) {
  const summary = checkSummary(checks);
  const stabilised = results.periods[results.stabilisedYear - 1];

  const outputs: Array<{ label: string; value: string; detail: string }> = [
    {
      label: 'PROJECT IRR',
      value: pct(results.projectIrrPct),
      detail: `Unlevered, after tax, exit in year ${inputs.finance.exitYear}`,
    },
    {
      label: 'EQUITY IRR',
      value: pct(results.equityIrrPct),
      detail: `${inputs.finance.gearingPct}% gearing at ${inputs.finance.interestRatePct}%`,
    },
    {
      label: 'PROJECT NPV',
      value: usd(results.projectNpv),
      detail: `Discounted at ${inputs.finance.discountRatePct}%`,
    },
    {
      label: 'MINIMUM DSCR',
      value: ratio(results.minDscr),
      detail: `Covenant ${ratio(inputs.finance.dscrCovenant)} · average ${ratio(results.avgDscr)}`,
    },
    {
      label: 'EQUITY PAYBACK',
      value: years(results.equityPaybackYears),
      detail: `Multiple on invested capital ${ratio(results.equityMoic)}`,
    },
    {
      label: 'STABILISED EBITDA',
      value: usd(results.stabilisedEbitda),
      detail: `${pct(results.stabilisedEbitdaMarginPct)} margin in year ${results.stabilisedYear}`,
    },
    {
      label: 'LEVELISED CAPACITY COST',
      value: `$${results.levelisedCostUsdPerKwMonth.toFixed(0)}`,
      detail: `Per kW/month vs $${results.levelisedRevenueUsdPerKwMonth.toFixed(0)} levelised revenue`,
    },
    {
      label: 'BLENDED ENERGY COST',
      value: `$${results.blendedEnergyCostUsdPerKwh.toFixed(3)}`,
      detail: `Per kWh at stabilisation · ${num(stabilised?.energyMwh ?? 0)} MWh`,
    },
    {
      label: 'EXIT EQUITY VALUE',
      value: usd(results.exitEquityValue),
      detail: `${ratio(inputs.finance.exitEbitdaMultiple)} EBITDA less debt outstanding`,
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
          <span>FACILITY LOAD AT DESIGN PUE</span>
          <b>{results.architecture.facilityLoadMw.toFixed(1)} MW</b>
        </div>
      </div>

      {summary.fail > 0 ? (
        <div className="technicalWarning">
          {summary.fail} check{summary.fail === 1 ? '' : 's'} failed. The workbook will still
          generate, and the failures are written onto its cover sheet, but the case is not
          investable as configured.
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
        <h2>Engineering and credit checks</h2>
        {checks.map((check) => (
          <div key={check.id}>
            <span>{check.label}</span>
            <b className={check.status === 'warn' ? 'amber' : check.status === 'fail' ? 'red' : ''}>
              {check.status === 'pass' ? 'PASS' : check.status === 'warn' ? 'REVIEW' : 'FAIL'}
              <em>{check.value}</em>
            </b>
            <small>{check.detail}</small>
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
    </>
  );
}
