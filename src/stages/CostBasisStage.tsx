import { FormSection, NumberField,
  NullableNumberField,
} from '../components/fields.js';
import { derivedCostBasis } from '../engine/defaults.js';
import { CAPEX_BENCHMARK_USD_PER_MW } from '../engine/reference.js';
import type { ModelInputs, ModelResults } from '../engine/types.js';
import { num, usd, usdExact } from '../format.js';
import { adviceFor, type Advice } from '../engine/advice.js';
import { gapFor, type BenchmarkGap } from '../engine/benchmark.js';
import type { FieldEdit } from '../collab.js';
import type { Patch } from './types.js';
import { coolingProfileFor } from '../engine/coolingProfile.js';
import { mechanicalSplit } from './mechanicalSplit.js';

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

const line = (label: string, value: number, perMw: number) => ({ label, value, perMw });

export function CostBasisStage({ inputs, results, patch , advice, gaps, editOn }: Props) {
  const c = inputs.cost;
  // Read off the architecture rather than recomputed, so the figure quoted here and the
  // one quoted on 03 Architecture cannot disagree.
  const overlapPct = results.architecture.coolingDelivery.overlapPct;
  const mw = inputs.technical.itLoadMw;
  const capex = results.capex;
  const basis = derivedCostBasis(
    inputs.technical.region,
    coolingProfileFor(inputs.technical, results.architecture.deployment),
    inputs.technical.electricalRedundancy,
    inputs.technical.mechanicalRedundancy,
  );

  /*
   * The mechanical line split into the two packages a BOQ prices separately. From the
   * same functions the engine uses: F = (1 − d) + d·ratio, where d is the delivery share
   * and the ratio is how much delivery was installed against what the heats need — one
   * blended price for a fixed technology, each path at its own price for a hybrid. So
   * rejection is the (1 − d)/F slice of the line and delivery the rest, and the two add
   * back to it exactly. Shown as sub-lines, not as separate inputs: the rate stays one
   * figure the user owns, and the split is how the model reads it.
   */
  const { rejection, delivery: deliveryCost, upliftPct } = mechanicalSplit(inputs, results);

  const buildUp = [
    line('Shell and civil', capex.shell, capex.shell / mw),
    line('Electrical plant', capex.electrical, capex.electrical / mw),
    line('Mechanical plant', capex.mechanical, capex.mechanical / mw),
    line('\u2003of which heat rejection', rejection, rejection / mw),
    line(
      upliftPct > 0
        ? `\u2003of which cooling delivery, incl. ${upliftPct.toFixed(1)}% for capacity beyond the heats`
        : '\u2003of which cooling delivery',
      deliveryCost,
      deliveryCost / mw,
    ),
    line('Fit-out and commissioning', capex.fitOut, capex.fitOut / mw),
    line("Design, PM and owner's cost", capex.softCost, capex.softCost / mw),
    line('Contingency', capex.contingency, capex.contingency / mw),
    line('Land', capex.land, capex.land / mw),
    line('Interest during construction', capex.interestDuringConstruction, capex.interestDuringConstruction / mw),
    line('Arrangement fee', capex.arrangementFee, capex.arrangementFee / mw),
  ];

  const [benchLo, benchHi] = CAPEX_BENCHMARK_USD_PER_MW;
  // A cost basis nobody has entered is not "below benchmark", it is empty. The
  // field advice asks for the rates; a red band about $0/MW on arrival is the
  // model marking its own blank page.
  const costEntered = capex.directTotal > 0;
  const outsideBenchmark =
    costEntered && (capex.usdPerMwIt < benchLo || capex.usdPerMwIt > benchHi);

  return (
    <>
      {/* The band, and nothing else. This banner used to also try to diagnose a
          percentage field holding an amount, and did it worse than the field
          advice does: it only fired when the mistake happened to push the total
          outside the band, and it named both percentage fields when one of them
          was fine. The advice bubble sits on the offending field, fires whatever
          the total does, and carries the corrected value on a button. */}
      {outsideBenchmark ? (
        <div className="technicalWarning">
          {usd(capex.usdPerMwIt, 2)}/MW is outside the {usd(benchLo, 0)}–{usd(benchHi, 0)}/MW
          benchmark band.
        </div>
      ) : null}

      {/* Nullable, all four. An unentered rate is not a discipline that costs nothing —
          it is a discipline nobody has priced, and until these fields could say so the
          funded cost silently excluded whichever ones were blank. Clearing a box makes
          the capex say it is missing part of the build, on screen and in the workbook. */}
      <FormSection title="Direct cost basis" className="costBasisSection">
        <NullableNumberField
          label="Shell and civil"
          value={c.shellUsdPerMw}
          unit="USD/MW"
          step={50_000}
          advice={adviceFor(advice, 'cost', 'shellUsdPerMw')}
            edit={editOn('cost', 'shellUsdPerMw')}
            gap={gapFor(gaps, 'cost', 'shellUsdPerMw')}
            onChange={(value) => patch('cost', 'shellUsdPerMw', value)}
        />
        <NullableNumberField
          label="Electrical plant"
          value={c.electricalUsdPerMw}
          unit="USD/MW"
          step={50_000}
          advice={adviceFor(advice, 'cost', 'electricalUsdPerMw')}
            edit={editOn('cost', 'electricalUsdPerMw')}
            gap={gapFor(gaps, 'cost', 'electricalUsdPerMw')}
            onChange={(value) => patch('cost', 'electricalUsdPerMw', value)}
        />
        <NullableNumberField
          label="Mechanical plant"
          value={c.mechanicalUsdPerMw}
          unit="USD/MW"
          step={50_000}
          advice={adviceFor(advice, 'cost', 'mechanicalUsdPerMw')}
            edit={editOn('cost', 'mechanicalUsdPerMw')}
            gap={gapFor(gaps, 'cost', 'mechanicalUsdPerMw')}
            onChange={(value) => patch('cost', 'mechanicalUsdPerMw', value)}
        />
        <NullableNumberField
          label="Fit-out and commissioning"
          value={c.fitOutUsdPerMw}
          unit="USD/MW"
          step={25_000}
          advice={adviceFor(advice, 'cost', 'fitOutUsdPerMw')}
            edit={editOn('cost', 'fitOutUsdPerMw')}
            gap={gapFor(gaps, 'cost', 'fitOutUsdPerMw')}
            onChange={(value) => patch('cost', 'fitOutUsdPerMw', value)}
        />
        {/*
          Beside the mechanical rate it divides, because that is the only place it means
          anything. It does nothing at all until a cooling capacity overlap is entered on
          03 Architecture, and the note says so rather than leaving a field that appears
          to do nothing looking broken.
        */}
        <NumberField
          label="Mechanical — delivery share"
          value={c.mechanicalDeliverySharePct}
          unit="% of mech"
          step={5}
          min={0}
          max={100}
          note={
            /*
             * The seed is per technology now — 42% for an air hall, 59% for
             * direct-to-chip, 66% for immersion, a hybrid's from its weighted factor —
             * and the note says which, so an entered figure can be read against it. The
             * uplift quoted is the one the engine charged, which for a hybrid prices each
             * path's surplus at its own cost rather than every point at one price.
             */
            (upliftPct > 0
              ? `ESTIMATED unless taken from your BOQ; seeded ${basis.mechanicalDeliverySharePct.toFixed(1)}% for this technology from its cost factor. ${overlapPct.toFixed(0)} points of cooling capacity overlap raises mechanical plant by ${upliftPct.toFixed(1)}%.`
              : `ESTIMATED unless taken from your BOQ; seeded ${basis.mechanicalDeliverySharePct.toFixed(1)}% for this technology from its cost factor. The share of the mechanical rate that is cooling delivery — CDUs, CRAHs, secondary pumps, in-hall pipework — rather than heat rejection and the primary side. It only bites when a cooling capacity on 03 Architecture exceeds the heat on that path.`)
          }
          advice={adviceFor(advice, 'cost', 'mechanicalDeliverySharePct')}
            edit={editOn('cost', 'mechanicalDeliverySharePct')}
            onChange={(value) => patch('cost', 'mechanicalDeliverySharePct', value)}
        />
      </FormSection>

      <FormSection title="Indirects, land and regional basis">
        <NumberField
          label="Design, PM and owner's cost"
          value={c.softCostPct}
          unit="% of direct"
          step={0.5}
          min={0}
          advice={adviceFor(advice, 'cost', 'softCostPct')}
            edit={editOn('cost', 'softCostPct')}
            onChange={(value) => patch('cost', 'softCostPct', value)}
        />
        <NumberField
          label="Contingency"
          value={c.contingencyPct}
          unit="% of direct + soft"
          step={0.5}
          min={0}
          advice={adviceFor(advice, 'cost', 'contingencyPct')}
            edit={editOn('cost', 'contingencyPct')}
            onChange={(value) => patch('cost', 'contingencyPct', value)}
        />
        <NumberField
          label="Land"
          value={c.landUsd}
          unit="USD total"
          step={1_000_000}
          min={0}
          note={`${usd(mw > 0 ? c.landUsd / mw : 0, 2)}/MW`}
          edit={editOn('cost', 'landUsd')}
            gap={gapFor(gaps, 'cost', 'landUsd')}
            onChange={(value) => patch('cost', 'landUsd', value)}
        />
        <NumberField
          label="Regional cost index"
          value={c.regionalCostIndex}
          unit="×"
          step={0.01}
          min={0.1}
          note={`Reference ${basis.regionalCostIndex.toFixed(2)}`}
          advice={adviceFor(advice, 'cost', 'regionalCostIndex')}
            edit={editOn('cost', 'regionalCostIndex')}
            gap={gapFor(gaps, 'cost', 'regionalCostIndex')}
            onChange={(value) => patch('cost', 'regionalCostIndex', value)}
        />
        <label className="engField">
          <span>Rates already include financing costs</span>
          <div>
            <select
              value={c.capexIncludesFinancingCosts ? 'yes' : 'no'}
              onChange={(event) =>
                patch('cost', 'capexIncludesFinancingCosts', event.target.value === 'yes')
              }
            >
              <option value="no">No — add interest during construction</option>
              <option value="yes">Yes — already in the rates above</option>
            </select>
          </div>
          <span className="fieldNote">
            An open-book build-up usually carries financing costs in its soft costs. Adding
            interest during construction on top of that counts it twice.
          </span>
        </label>
      </FormSection>

      <section className="formSection">
        <h2>Funded cost build-up</h2>
        {/* Every direct line is a rate above multiplied by the IT load, and that
            load is set two stages back on Architecture. With the multiplier
            off-screen the totals look invented; stating it here is the
            difference between a build-up you can argue with and one you cannot. */}
        <p className="capexBasis">
          Direct lines are the rates above × <b>{num(mw, 2)} MW</b> IT load
          {c.regionalCostIndex !== 1 ? (
            <>
              {' '}
              × <b>{num(c.regionalCostIndex, 2)}</b> regional index
            </>
          ) : null}
          . The load comes from the DLC and air totals on <b>03 Architecture</b> — change it there,
          not here.
        </p>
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
          {/* Gearing is shown here because it splits this page's number, but it
              is set on Assumptions. Showing a value without saying where it is
              entered reads as a value that cannot be entered at all. */}
          <span>
            Debt / equity at {inputs.finance.gearingPct}% debt · set on 06 Assumptions
          </span>
          <b>
            {usd(results.debtFunded)} / {usd(results.equityFunded)}
          </b>
        </div>
      </div>
    </>
  );
}
