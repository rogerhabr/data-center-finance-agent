import { HOURS_PER_YEAR } from '../engine/climate';
import { FREE_COOLING_COP } from '../engine/thermal';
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

  // Two different denominators, and they answer two different questions. The
  // compressor figure divides by compressor work alone; the overhead figure
  // divides by the whole of PUE - 1, which includes the electrical losses, the
  // auxiliary load, the pumps and the CRAH fans that no economiser touches.
  // Only the first one is what the coils were bought for; the second is what
  // lands on the energy line. Showing the second under the first one's name is
  // what made a 58%-of-the-year economiser read as a 32% saving.
  const compressorSaved = th.compressorEnergySaved;
  const overheadSaved = th.overheadSaved;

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
          <span>Compressor energy saved</span>
          <b>{(compressorSaved * 100).toFixed(0)}%</b>
          <em>
            Of chiller compressor draw. {(overheadSaved * 100).toFixed(0)}% of total facility
            overhead, which is what reaches the energy line
          </em>
        </div>
      </div>

      {/* The question this panel gets asked every time: why does an economiser
          that is off for well over half the year not save well over half the
          energy. Three separate dilutions, none of them obvious, all of them
          real — so they are answered here rather than left to be rediscovered. */}
      <p className="capexBasis fcReconcile">
        <b>
          Why {pct(liquid.effectiveHours)} of the year free-cooling is not a{' '}
          {pct(liquid.effectiveHours)} saving.
        </b>{' '}
        Three things stand between the hours and the money. <b>Free cooling is not free</b> —
        dry-cooler fans and the pumps behind them still run, at an effective COP of{' '}
        {FREE_COOLING_COP.toFixed(0)} against {th.liquidChillerCop.toFixed(2)} on compressors, so a
        free hour still costs about{' '}
        {((th.liquidChillerCop / FREE_COOLING_COP) * 100).toFixed(0)}% of what a mechanical hour
        would. <b>The air side barely participates</b> — its loop runs at{' '}
        {t.fwsAirSupplyTempC}/{t.fwsAirReturnTempC}°C and gets only{' '}
        {num(Math.round(air.effectiveHours))} h, so those compressors run nearly all year.
        Together those two leave <b>{(compressorSaved * 100).toFixed(0)}%</b> of compressor
        energy saved. Then <b>most of the facility overhead was never compressor energy</b>:
        electrical losses, auxiliary load, pumps and CRAH fans are untouched, which dilutes the
        saving to <b>{(overheadSaved * 100).toFixed(0)}%</b> of everything drawn that is not IT
        — the move from PUE {th.pueNoEconomiser.toFixed(2)} to {th.indicativePue.toFixed(2)}.
      </p>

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
