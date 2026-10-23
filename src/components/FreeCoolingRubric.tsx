import { loopsNotEnteredFor, unenteredLoops, unenteredLoopsPhrase } from '../engine/architecture.js';
import { HOURS_PER_YEAR } from '../engine/climate.js';
import { coolingProfileFor } from '../engine/coolingProfile.js';
import { FREE_COOLING_COP } from '../engine/thermal.js';
import { REGIONS } from '../engine/reference.js';
import type { Architecture, ModelInputs } from '../engine/types.js';
import { num } from '../format.js';
import type { Patch } from '../stages/types.js';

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
 * Hours come from the site's ASHRAE annual design conditions, so a Dublin case and a
 * Dammam case on the same loop design do not draw the same power. That used to be
 * conditional — an entered PUE is a single annual number that cannot know what the weather
 * is doing, and until the energy basis was switched to the loops the two cases drew
 * identically. There is no basis to switch and no PUE to enter: the figure on this panel
 * is the one the energy line is costed at.
 */
export function FreeCoolingRubric({ inputs, architecture }: Props) {
  const t = inputs.technical;
  const th = architecture.thermal;
  const liquid = th.liquidFreeCooling;
  const air = th.airFreeCooling;
  const region = REGIONS[t.region];

  /*
   * Nothing here is reportable until the loops are entered, and this panel was the last
   * surface still reporting it anyway.
   *
   * The alignment verdict and the five discipline cards were both gated and this was not,
   * so a new project showed "Why 0% of the year free-cooling is not a 0% saving", an air
   * loop "at 0/0°C", and "the move from PUE 1.47 to 1.47" — every figure derived from 0°C
   * water and a 0°C design day. Of the three, this one is the most believable, because it
   * shows its working. One predicate decides for all three; see loopsNotEnteredFor.
   */
  const noLoops =
    architecture.deployment.totalItKw <= 0 ||
    loopsNotEnteredFor(t, architecture, coolingProfileFor(t, architecture.deployment).maxRackDensityKw);
  if (noLoops) {
    return (
      <section className="fcRubric">
        <h3>Water-side economiser</h3>
        <p className="fieldNote">
          {architecture.deployment.totalItKw <= 0
            ? 'No load has been entered, so there is no heat to reject and no economiser hours to count.'
            : `${unenteredLoopsPhrase(
                unenteredLoops(t, architecture, coolingProfileFor(t, architecture.deployment).maxRackDensityKw),
              )} Enter the facility water temperatures and this panel counts the hours
               ${region.label}'s ASHRAE design conditions give you, what they are worth against
               compressor running, and the PUE they imply.`}
        </p>
        <p className="fieldNote">
          No figure is shown above, because a PUE derived from 0°C water is not a figure
          anybody chose — and on this panel it would come with its own arithmetic, which is
          what would make it convincing.
        </p>
      </section>
    );
  }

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

      {/*
        The basis selector is gone, and with it the question it asked.

        It offered "entered PUE, flat all year" against "these loops and this climate", and
        defaulted to the first — so the number on this panel, computed from the loop
        temperatures and the design day, was by default not the one the model used. There
        is one PUE now and it is this one.

        What replaces the control is the pair the reader actually needs: the annual figure
        the energy line is costed at, and the design-day figure the plant has to carry.
      */}
      <div className="fcBasis">
        <p className="fieldNote">
          <b>Energy runs on {th.indicativePue.toFixed(2)}</b>, the annual PUE these loops and
          this climate produce — so the{' '}
          {num(Math.round(liquid.effectiveHours))} free-cooling hours at {region.label} reduce
          consumption instead of being averaged away. Nothing is entered: change the loop
          temperatures and this number moves.
        </p>
        <p className="fieldNote">
          <b>At the design day it is {th.designDayPue.toFixed(2)}.</b> The economiser
          contributes nothing at the {t.designDryBulbC}°C dry bulb and the chillers are at
          their worst COP of the year. That is the hour the standby plant and the incomer have
          to carry, and it is the figure to size them against — the Review stage tests whether
          the installed plant actually does.
        </p>
      </div>
    </section>
  );
}
