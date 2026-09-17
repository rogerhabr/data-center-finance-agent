import { AI_PLATFORMS } from '../engine/platforms';
import { typicalPressureDropKpa } from '../engine/thermal';
import type { Architecture, ModelInputs, PressureBand } from '../engine/types';
import { num } from '../format';
import type { Patch } from '../stages/types';

interface Props {
  inputs: ModelInputs;
  architecture: Architecture;
  patch: Patch;
}

type Component = 'rack' | 'cdu' | 'distribution';

interface Field {
  component: Component;
  label: string;
  detail: string;
  bandKey: 'rackPressureBand' | 'cduPressureBand' | 'tcsLoopPressureBand';
  valueKey: 'rackPressureDropKpa' | 'cduPressureDropKpa' | 'tcsLoopPressureDropKpa';
}

const FIELDS: Field[] = [
  {
    component: 'rack',
    label: 'Racks',
    detail: 'Cold plates in series across the rack, plus the rack manifold',
    bandKey: 'rackPressureBand',
    valueKey: 'rackPressureDropKpa',
  },
  {
    component: 'cdu',
    label: 'CDU',
    detail: 'Secondary side of the liquid-to-liquid heat exchanger',
    bandKey: 'cduPressureBand',
    valueKey: 'cduPressureDropKpa',
  },
  {
    component: 'distribution',
    label: 'TCS distribution',
    detail: 'Headers, drops, valves, strainers and fittings around the loop',
    bandKey: 'tcsLoopPressureBand',
    valueKey: 'tcsLoopPressureDropKpa',
  },
];

const BAND_LABEL: Record<PressureBand, string> = {
  low: 'Low restriction',
  typical: 'Typical',
  high: 'High restriction',
  custom: 'Vendor figure',
};

/**
 * TCS hydraulics — what the pumps have to push against.
 *
 * The loop temperatures already fix the flow: carry a given heat at a given
 * delta and the litres per second follow. What they cannot say is how hard that
 * flow is to move, and pump power is flow times head. Until these fields existed
 * the pump term was a flat 1.5% of liquid heat that no input could touch, so a
 * 600 kW rack on a long distribution run cost exactly what a 120 kW rack next to
 * its CDU did.
 *
 * The bands are scaled from the density of the racks being deployed, because
 * flow scales with the heat carried and a denser rack is a more restrictive one.
 * They are planning allowances. A vendor's pressure-drop curve is a better
 * number than any of them, which is what the custom band is for.
 */
export function HydraulicsRubric({ inputs, architecture, patch }: Props) {
  const t = inputs.technical;
  const h = architecture.thermal.hydraulics;
  const tcs = architecture.thermal.tcs;
  const flows = architecture.flows;
  const platform = AI_PLATFORMS.find((p) => p.id === t.platformId);
  const rackKw = t.dlcRackKw;
  const usingLoops = t.energyBasis === 'loops';

  const resolved: Record<Component, number> = {
    rack: h.rackKpa,
    cdu: h.cduKpa,
    distribution: h.distributionKpa,
  };

  return (
    <section className="formSection hydraulicsRubric">
      <h2>TCS hydraulics — pressure drops and pump duty</h2>

      <p className="capexBasis">
        The loop temperatures fix the flow; these fix how hard it is to move. Pump power is
        flow times head, so a restrictive cold plate or a long header run shows up in PUE and
        on the energy line. Recommendations are scaled from the{' '}
        <b>{num(rackKw)} kW</b> rack density
        {platform ? (
          <>
            {' '}
            of <b>{platform.label}</b>
          </>
        ) : null}{' '}
        — they are planning allowances, not vendor data. Switch a row to{' '}
        <b>Vendor figure</b> and enter the number off the pressure-drop curve when you have it.
      </p>

      <div className="hydRows">
        {FIELDS.map((field) => {
          const band = t[field.bandKey];
          const isCustom = band === 'custom';
          return (
            <div className="hydRow" key={field.component}>
              <span>
                <b>{field.label}</b>
                <small>{field.detail}</small>
              </span>
              <select
                value={band}
                aria-label={`${field.label} pressure drop band`}
                onChange={(event) =>
                  patch('technical', field.bandKey, event.target.value as PressureBand)
                }
              >
                {(['low', 'typical', 'high'] as const).map((option) => (
                  <option key={option} value={option}>
                    {BAND_LABEL[option]} —{' '}
                    {Math.round(
                      typicalPressureDropKpa(field.component, rackKw) *
                        (option === 'low' ? 0.7 : option === 'high' ? 1.35 : 1),
                    )}{' '}
                    kPa
                  </option>
                ))}
                <option value="custom">{BAND_LABEL.custom} — type it in the box</option>
              </select>
              {isCustom ? (
                <input
                  type="number"
                  min={0}
                  step={5}
                  value={t[field.valueKey]}
                  aria-label={`${field.label} pressure drop`}
                  onFocus={(event) => event.currentTarget.select()}
                  onChange={(event) =>
                    patch('technical', field.valueKey, Number(event.target.value))
                  }
                />
              ) : (
                <b className="hydResolved">{resolved[field.component].toFixed(0)}</b>
              )}
              <em>kPa</em>
            </div>
          );
        })}

        <div className="hydRow">
          <span>
            <b>Pump set efficiency</b>
            <small>Wire to water: pump, motor and drive together</small>
          </span>
          <span className="hydSpacer" />
          <input
            type="number"
            min={5}
            max={100}
            step={1}
            value={t.pumpEfficiencyPct}
            aria-label="Pump set efficiency"
            onFocus={(event) => event.currentTarget.select()}
            onChange={(event) => patch('technical', 'pumpEfficiencyPct', Number(event.target.value))}
          />
          <em>%</em>
        </div>

        <div className="hydRow">
          <span>
            <b>CDU nominal duty</b>
            <small>
              Sets how many units the load needs — {flows.cduDutyCount} on duty,{' '}
              {flows.cduInstalledCount} installed at {t.mechanicalRedundancy}
            </small>
          </span>
          <span className="hydSpacer" />
          <input
            type="number"
            min={0}
            step={50}
            value={t.cduCapacityKw}
            aria-label="CDU nominal duty"
            onFocus={(event) => event.currentTarget.select()}
            onChange={(event) => patch('technical', 'cduCapacityKw', Number(event.target.value))}
          />
          <em>kW</em>
        </div>
      </div>

      <h3 className="hydFlowHeading">Flow requirements</h3>
      <div className="fcSummary">
        <div>
          <span>Specific flow</span>
          <b>{flows.litresPerMinutePerKw.toFixed(2)} l/min/kW</b>
          <em>
            What a cold plate is quoted against. Set entirely by the{' '}
            {tcs.deltaTempC.toFixed(0)}°C loop delta — widen it and every flow below falls
          </em>
        </div>
        <div>
          <span>Per DLC rack</span>
          <b>{num(Math.round(flows.perRackLitresPerMinute))} l/min</b>
          <em>
            {flows.perRackM3PerHour.toFixed(1)} m³/h · {flows.perRackHeatKw.toFixed(0)} kW of liquid
            heat across {num(architecture.deployment.dlcRacks)} racks
          </em>
        </div>
        <div>
          <span>Per CDU</span>
          <b>
            {flows.cduDutyCount > 0 ? `${flows.perCduM3PerHour.toFixed(0)} m³/h` : 'set a duty'}
          </b>
          <em>
            {flows.cduDutyCount > 0
              ? `${flows.perCduLitresPerSecond.toFixed(1)} l/s through each of ${flows.cduDutyCount} duty units`
              : 'Enter a CDU nominal duty above'}
          </em>
        </div>
        <div>
          <span>Whole TCS loop</span>
          <b>{num(Math.round(flows.totalM3PerHour))} m³/h</b>
          <em>
            {num(Math.round(flows.totalLitresPerSecond))} l/s carrying{' '}
            {(architecture.thermal.liquidHeatKw / 1000).toFixed(1)} MW
          </em>
        </div>
      </div>

      <div className="fcSummary">
        <div>
          <span>Total pump head</span>
          <b>{h.totalHeadKpa.toFixed(0)} kPa</b>
          <em>{h.totalHeadMetres.toFixed(1)} m of water, the figure a pump curve reads</em>
        </div>
        <div>
          <span>Pump draw</span>
          <b>{num(Math.round(h.pumpElectricalKw))} kW</b>
          <em>
            {h.hydraulicKw.toFixed(0)} kW of hydraulic work at {t.pumpEfficiencyPct}% wire to water
          </em>
        </div>
        <div>
          <span>Cost in PUE terms</span>
          <b>{(h.pumpFractionOfHeat * 100).toFixed(2)}%</b>
          <em>
            of the liquid heat moved
            {usingLoops
              ? ', carried into the energy line'
              : ' — switch the energy basis to the loops for this to reach the model'}
          </em>
        </div>
      </div>
    </section>
  );
}
