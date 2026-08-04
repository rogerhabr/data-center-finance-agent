import { FormSection, NumberField } from '../components/fields';
import { derivedCostBasis } from '../engine/defaults';
import { CAPEX_BENCHMARK_USD_PER_MW } from '../engine/reference';
import type { ModelInputs, ModelResults } from '../engine/types';
import { usd, usdExact } from '../format';
import type { Patch } from './types';

interface Props {
  inputs: ModelInputs;
  results: ModelResults;
  patch: Patch;
}

const line = (label: string, value: number, perMw: number) => ({ label, value, perMw });

export function CostBasisStage({ inputs, results, patch }: Props) {
  const c = inputs.cost;
  const mw = inputs.technical.itLoadMw;
  const capex = results.capex;
  const basis = derivedCostBasis(
    inputs.technical.region,
    inputs.technical.coolingType,
    inputs.technical.electricalRedundancy,
    inputs.technical.mechanicalRedundancy,
  );

  const delta = (actual: number, reference: number) => {
    if (Math.abs(actual - reference) < 1) return 'at reference';
    const pctDelta = reference === 0 ? 0 : ((actual - reference) / reference) * 100;
    return `${pctDelta > 0 ? '+' : ''}${pctDelta.toFixed(0)}% vs ${usd(reference, 2)}/MW`;
  };

  const buildUp = [
    line('Shell and civil', capex.shell, capex.shell / mw),
    line('Electrical plant', capex.electrical, capex.electrical / mw),
    line('Mechanical plant', capex.mechanical, capex.mechanical / mw),
    line('Fit-out and commissioning', capex.fitOut, capex.fitOut / mw),
    line("Design, PM and owner's cost", capex.softCost, capex.softCost / mw),
    line('Contingency', capex.contingency, capex.contingency / mw),
    line('Land', capex.land, capex.land / mw),
    line('Interest during construction', capex.interestDuringConstruction, capex.interestDuringConstruction / mw),
    line('Arrangement fee', capex.arrangementFee, capex.arrangementFee / mw),
  ];

  const [benchLo, benchHi] = CAPEX_BENCHMARK_USD_PER_MW;
  const outsideBenchmark = capex.usdPerMwIt < benchLo || capex.usdPerMwIt > benchHi;

  return (
    <>
      {outsideBenchmark ? (
        <div className="technicalWarning">
          {usd(capex.usdPerMwIt, 2)}/MW is outside the {usd(benchLo, 0)}–{usd(benchHi, 0)}/MW
          benchmark band.
          {Math.max(c.softCostPct, c.contingencyPct) > 100 ? (
            <>
              {' '}
              Soft cost is {c.softCostPct.toLocaleString()}% and contingency{' '}
              {c.contingencyPct.toLocaleString()}% <b>of direct cost</b> — these two fields take
              percentages, not amounts.
            </>
          ) : null}
        </div>
      ) : null}

      <FormSection title="Direct cost basis" className="costBasisSection">
        <NumberField
          label="Shell and civil"
          value={c.shellUsdPerMw}
          unit="USD/MW"
          step={50_000}
          note={delta(c.shellUsdPerMw, basis.shellUsdPerMw)}
          onChange={(value) => patch('cost', 'shellUsdPerMw', value)}
        />
        <NumberField
          label="Electrical plant"
          value={c.electricalUsdPerMw}
          unit="USD/MW"
          step={50_000}
          note={delta(c.electricalUsdPerMw, basis.electricalUsdPerMw)}
          onChange={(value) => patch('cost', 'electricalUsdPerMw', value)}
        />
        <NumberField
          label="Mechanical plant"
          value={c.mechanicalUsdPerMw}
          unit="USD/MW"
          step={50_000}
          note={delta(c.mechanicalUsdPerMw, basis.mechanicalUsdPerMw)}
          onChange={(value) => patch('cost', 'mechanicalUsdPerMw', value)}
        />
        <NumberField
          label="Fit-out and commissioning"
          value={c.fitOutUsdPerMw}
          unit="USD/MW"
          step={25_000}
          note={delta(c.fitOutUsdPerMw, basis.fitOutUsdPerMw)}
          onChange={(value) => patch('cost', 'fitOutUsdPerMw', value)}
        />
      </FormSection>

      <FormSection title="Indirects, land and regional basis">
        <NumberField
          label="Design, PM and owner's cost"
          value={c.softCostPct}
          unit="% of direct"
          step={0.5}
          min={0}
          onChange={(value) => patch('cost', 'softCostPct', value)}
        />
        <NumberField
          label="Contingency"
          value={c.contingencyPct}
          unit="% of direct + soft"
          step={0.5}
          min={0}
          onChange={(value) => patch('cost', 'contingencyPct', value)}
        />
        <NumberField
          label="Land"
          value={c.landUsd}
          unit="USD total"
          step={1_000_000}
          min={0}
          note={`${usd(mw > 0 ? c.landUsd / mw : 0, 2)}/MW`}
          onChange={(value) => patch('cost', 'landUsd', value)}
        />
        <NumberField
          label="Regional cost index"
          value={c.regionalCostIndex}
          unit="×"
          step={0.01}
          min={0.1}
          note={`Reference ${basis.regionalCostIndex.toFixed(2)}`}
          onChange={(value) => patch('cost', 'regionalCostIndex', value)}
        />
      </FormSection>

      <section className="formSection">
        <h2>Funded cost build-up</h2>
        <div className="capexTable">
          {buildUp.map((row) => (
            <div key={row.label} className="capexRow">
              <span>{row.label}</span>
              <b>{usdExact(row.value)}</b>
              <em>{usd(row.perMw, 2)}/MW</em>
            </div>
          ))}
          <div className="capexRow capexTotal">
            <span>Total funded cost</span>
            <b>{usdExact(capex.total)}</b>
            <em>{usd(capex.usdPerMwIt, 2)}/MW</em>
          </div>
        </div>
      </section>

      <div className="actionBar">
        <div>
          <span>Funded cost per MW</span>
          <b>{usd(capex.usdPerMwIt, 2)}</b>
        </div>
        <div>
          <span>Debt / equity at {inputs.finance.gearingPct}% debt</span>
          <b>
            {usd(results.debtFunded)} / {usd(results.equityFunded)}
          </b>
        </div>
      </div>
    </>
  );
}
