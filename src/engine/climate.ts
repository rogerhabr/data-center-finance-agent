/**
 * Bin-hour free cooling from ASHRAE annual design conditions.
 *
 * ASHRAE publishes, per station, dry-bulb temperatures at annual cumulative
 * frequencies of occurrence: 0.4%, 1% and 2% for cooling, 99% and 99.6% for
 * heating. Those are percentiles of the 8,760 hours in a year — the 0.4% cooling
 * figure is exceeded for about 35 hours. Together with the annual mean they
 * describe a cumulative distribution of ambient dry-bulb, which is enough to
 * count hours below any threshold without carrying a full TMY file.
 *
 * The economiser logic is the standard water-side one, and it needs both loop
 * temperatures rather than one:
 *
 * - Below `FWS supply − approach` the dry coolers make the supply temperature on
 *   their own. Full free cooling, chillers off.
 * - Between that and `FWS return − approach` they cannot make supply but can
 *   still pre-cool the return, so the chillers carry part of the load. Integrated
 *   free cooling, offsetting an average of half the load across the band.
 * - Above `FWS return − approach` there is no useful economiser duty at all.
 *
 * The TCS loop sets the floor on how warm the FWS can run — the CDU needs its
 * approach — so a warmer technology loop is what buys the FWS headroom that turns
 * into hours here.
 */

export const HOURS_PER_YEAR = 8760;

/** Approach a dry cooler needs over ambient to reject heat into air. */
export const DRY_COOLER_APPROACH_C = 5;

/**
 * ASHRAE annual design conditions for a station, degC. Each field is the dry-bulb
 * at a stated annual cumulative frequency.
 */
export interface ClimateProfile {
  /** Exceeded 99.6% of hours. Only 0.4% of the year is colder. */
  heating996C: number;
  /** Exceeded 99% of hours. */
  heating99C: number;
  /** Annual mean dry-bulb. */
  meanC: number;
  /** Exceeded 2% of hours. */
  cooling2C: number;
  /** Exceeded 1% of hours. */
  cooling1C: number;
  /** Exceeded 0.4% of hours, about 35 hours a year. */
  cooling04C: number;
}

/** Cumulative fraction of the year below each published point. */
const CDF_POINTS: Array<[keyof ClimateProfile, number]> = [
  ['heating996C', 0.004],
  ['heating99C', 0.01],
  ['meanC', 0.5],
  ['cooling2C', 0.98],
  ['cooling1C', 0.99],
  ['cooling04C', 0.996],
];

/** Tail beyond the coldest and warmest published percentiles. */
const COLD_TAIL_C = 6;
const WARM_TAIL_C = 4;

function curve(climate: ClimateProfile): Array<{ tempC: number; cumulative: number }> {
  const points = CDF_POINTS.map(([key, cumulative]) => ({
    tempC: climate[key],
    cumulative,
  }));
  return [
    { tempC: climate.heating996C - COLD_TAIL_C, cumulative: 0 },
    ...points,
    { tempC: climate.cooling04C + WARM_TAIL_C, cumulative: 1 },
  ];
}

/**
 * Hours in a year at or below `tempC`, by linear interpolation between the
 * published percentiles. Monotonic by construction: the curve is sorted and each
 * segment only ever rises.
 */
export function hoursBelow(climate: ClimateProfile, tempC: number): number {
  const points = curve(climate);
  if (tempC <= points[0].tempC) return 0;
  const last = points[points.length - 1];
  if (tempC >= last.tempC) return HOURS_PER_YEAR;

  for (let i = 1; i < points.length; i += 1) {
    const lower = points[i - 1];
    const upper = points[i];
    if (tempC <= upper.tempC) {
      const span = upper.tempC - lower.tempC;
      const position = span > 0 ? (tempC - lower.tempC) / span : 1;
      const cumulative = lower.cumulative + position * (upper.cumulative - lower.cumulative);
      return cumulative * HOURS_PER_YEAR;
    }
  }
  return HOURS_PER_YEAR;
}

export interface FreeCoolingHours {
  /** Chillers off entirely. */
  fullHours: number;
  /** Chillers carrying part of the load behind a pre-cooling economiser. */
  partialHours: number;
  /** Hours the chillers run with no economiser duty. */
  mechanicalHours: number;
  /**
   * Full hours plus the load-weighted contribution of the partial band. This is
   * the number that belongs in an energy calculation.
   */
  effectiveHours: number;
  /** Effective hours over 8,760. */
  fraction: number;
  /** Ambient at or below which the chillers can be switched off. */
  fullThresholdC: number;
  /** Ambient at or below which the economiser still does something. */
  partialThresholdC: number;
}

/**
 * Annual free-cooling hours for a chiller bank serving one loop.
 *
 * Across the partial band the economiser offsets a share of load that falls
 * linearly from all of it to none, so the band contributes half its hours. That
 * is the usual integrated-economiser approximation and it is stated rather than
 * buried.
 */
export function freeCoolingHours(
  climate: ClimateProfile,
  fwsSupplyTempC: number,
  fwsReturnTempC: number,
  approachC: number = DRY_COOLER_APPROACH_C,
): FreeCoolingHours {
  const fullThresholdC = fwsSupplyTempC - approachC;
  const partialThresholdC = Math.max(fwsReturnTempC - approachC, fullThresholdC);

  const fullHours = hoursBelow(climate, fullThresholdC);
  const partialHours = Math.max(0, hoursBelow(climate, partialThresholdC) - fullHours);
  const mechanicalHours = Math.max(0, HOURS_PER_YEAR - fullHours - partialHours);
  const effectiveHours = fullHours + partialHours * 0.5;

  return {
    fullHours,
    partialHours,
    mechanicalHours,
    effectiveHours,
    fraction: effectiveHours / HOURS_PER_YEAR,
    fullThresholdC,
    partialThresholdC,
  };
}

/**
 * Shifts a station's distribution onto the site's own design condition.
 *
 * The shape of a year — how quickly it falls away from the design day, how much
 * of the year sits near the mean — belongs to the climate and comes from ASHRAE.
 * The level belongs to the site: a coastal plot and one twenty kilometres inland
 * share a station but not a design day. The whole curve is translated so its 0.4%
 * point lands on the entered design dry-bulb, which keeps the shape and honours
 * the number the user actually typed.
 *
 * A design dry-bulb of zero means none was entered, so the station is used as
 * published.
 */
export function atSiteDesignCondition(
  climate: ClimateProfile,
  siteDesignDryBulbC: number,
): ClimateProfile {
  if (siteDesignDryBulbC <= 0) return climate;
  const offset = siteDesignDryBulbC - climate.cooling04C;
  if (offset === 0) return climate;
  return {
    heating996C: climate.heating996C + offset,
    heating99C: climate.heating99C + offset,
    meanC: climate.meanC + offset,
    cooling2C: climate.cooling2C + offset,
    cooling1C: climate.cooling1C + offset,
    cooling04C: climate.cooling04C + offset,
  };
}
