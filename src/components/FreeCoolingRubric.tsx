import { HOURS_PER_YEAR } from '../engine/climate';
import { REGIONS } from '../engine/reference';
import type { Architecture, ModelInputs } from '../engine/types';
import { num } from '../format';
import type { Patch } from '../stages/types';

interface Props {
  inputs: ModelInputs;
  architecture: Architecture;
  patch: Patch;
}

/**
 * Water-side economiser hours and what they are worth.
 *
 * The chiller banks carry free-cooling coils, so whenever ambient is cold enough
 * to make the facility water temperature on dry coolers alone, the compressors
 * stop. Pumps and fans do not — they run in every hour — which is why the saving
 * is large but not total.
 *
 * Hours come from the site's ASHRAE annual design conditions, so a Dublin case
 * and a Dammam case at the same design PUE do not draw the same power. Until the
 * energy basis is switched to the loops, though, they do: the entered PUE is a
 * single annual number that cannot know what the weather is doing.
 */
export function FreeCoolingRubric({ inputs, architecture, patch }: Props) {
  const t = inputs.technical;
  const th = architecture.thermal;
  const liquid = th.liquidFreeCooling;
  const air = th.airFreeCooling;
  const usingLoops = t.energyBasis === 'loops';
  const region = REGIONS[t.region];

  const pct = (hours: number) => `${((hours / HOURS_PER_YEAR) * 100).toFixed(0)}%`;
  const band = (label: string, hours: number, detail: string) => (
    <div className="fcBand" key={label}>
      <span>{label}</span>
      <b>{num(Math.round(hours))} h</b>
      <em>{pct(hours)}</em>
      <small>{detail}</small>
    </div>
  );

  // What the compressors would draw with the coils valved out, against what they
  // draw with them in. Pumps and fans are identical in both, so the whole gap is
  // compressor work.
  const saving =
    th.pueNoEconomiser > 1 ? (th.pueNoEconomiser - th.indicativePue) / (th.pueNoEconomiser - 1) : 0;

  return (
    <section className="formSection freeCoolingRubric">
      <h2>Free cooling — liquid loop chiller bank</h2>

      <p className="capexBasis">
        Hours counted against ASHRAE annual design conditions for{' '}
        <b>{region.label}</b>, shifted to the {t.designDryBulbC}°C site design day. A dry cooler
        needs about 5°C of approach over ambient, and the FWS loop runs at{' '}
        <b>
          {t.fwsLiquidSupplyTempC}/{t.fwsLiquidReturnTempC}°C
        </b>{' '}
        — the warmer that loop, the more of the year the compressors can stay off.
      </p>

      <div className="fcBands">
        {band(
          'Compressors off',
          liquid.fullHours,
          `Ambient at or below ${liquid.fullThresholdC.toFixed(1)}°C — dry coolers make supply on their own`,
        )}
        {band(
          'Partial economiser',
          liquid.partialHours,
          `Up to ${liquid.partialThresholdC.toFixed(1)}°C — coils pre-cool the return, chillers carry the rest`,
        )}
        {band(
          'Full mechanical',
          liquid.mechanicalHours,
          'No useful economiser duty; compressors carry the whole load',
        )}
      </div>

      <div className="fcSummary">
        <div>
          <span>Effective free-cooling hours</span>
          <b>{num(Math.round(liquid.effectiveHours))}</b>
          <em>{pct(liquid.effectiveHours)} of the year, load-weighted</em>
        </div>
        <div>
          <span>Liquid loop effective COP</span>
          <b>{th.liquidEffectiveCop.toFixed(2)}</b>
          <em>{th.liquidChillerCop.toFixed(2)} on compressors alone</em>
        </div>
        <div>
          <span>Air side, for comparison</span>
          <b>{num(Math.round(air.effectiveHours))} h</b>
          <em>COP {th.airEffectiveCop.toFixed(2)}</em>
        </div>
        <div>
          <span>Compressor energy avoided</span>
          <b>{(saving * 100).toFixed(0)}%</b>
          <em>Pumps and fans run regardless</em>
        </div>
      </div>

      <label className="engField fcBasis">
        <span>Energy line runs on</span>
        <div>
          <select
            value={t.energyBasis}
            onChange={(event) =>
              patch('technical', 'energyBasis', event.target.value as 'entered' | 'loops')
            }
          >
            <option value="entered">Entered PUE — flat {t.pue.toFixed(2)} all year</option>
            <option value="loops">
              These loops and this climate — {th.indicativePue.toFixed(2)}
            </option>
          </select>
        </div>
        <span className="fieldNote">
          {usingLoops ? (
            <>
              Energy, carbon and operating cost follow the loops, so free-cooling hours reduce
              consumption. Design PUE {t.pue.toFixed(2)} is still used for the plant sizing checks.
            </>
          ) : (
            <>
              A flat annual PUE cannot know the weather: on this basis the same case draws the same
              power in {region.label} as it would in Dublin. Switch to the loops to let the{' '}
              {num(Math.round(liquid.effectiveHours))} free-cooling hours count.
            </>
          )}
        </span>
      </label>
    </section>
  );
}
