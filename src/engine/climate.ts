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
 *
 * ---
 *
 * **Provenance, stated plainly, because these numbers move an energy bill.**
 *
 * The per-region profiles in `reference.ts` are *representative* design
 * conditions for each city, carried in this repository as versioned defaults.
 * They have not been reconciled line by line against the ASHRAE Handbook of
 * Fundamentals climatic design tables or the Standard 169 station data, and they
 * do not name the station, its WMO number or its elevation — all of which a real
 * design basis would. Treat them as a starting point that produces the right
 * shape of answer, and replace them with the station data for the actual site
 * before any number here leaves the room. `REFERENCE_CHECKED_ON` dates them.
 *
 * **What this model does not represent.** Heat rejection here is dry — dry
 * coolers and air-cooled chillers, rejecting to ambient *dry-bulb*. There is no
 * wet-bulb in the profile and no cooling tower, evaporative or adiabatic assist
 * anywhere in the calculation, so a site that intends to spray will see free
 * cooling and a COP understated by this model, and its water draw is a flat WUE
 * assumption rather than anything derived. That is a deliberate scope boundary
 * for a dry Gulf-weighted portfolio and not an oversight, but it is the first
 * thing to fix if evaporative heat rejection is on the table.
 */

export const HOURS_PER_YEAR = 8760;

/** Approach a dry cooler needs over ambient to reject heat into air. */
export const DRY_COOLER_APPROACH_C = 5;

/**
 * What the model treats as a site's design day.
 *
 * The 0.4% cooling dry-bulb, and nothing else. This exists as a named function
 * because the design day used to be carried twice — once here inside the station
 * profile and once as a separate `designDryBulbC` field on the region — and the
 * two disagreed for 17 of 21 regions, by as much as 4.5°C at Rabat. Both claimed
 * to be the same physical quantity. A single accessor is what stops that
 * happening again: there is now one number and one way to reach it.
 */
export function designDayC(climate: ClimateProfile): number {
  return climate.cooling04C;
}

/**
 * The met station a design condition belongs to.
 *
 * ASHRAE's climatic design information is keyed by WMO station number, not by city, and
 * this repository's own rule is that a design condition without a station is not a design
 * condition. That rule was written in a comment and enforced by nothing — so twenty-one
 * regions carried six design temperatures each with no station, no WMO number and no
 * elevation anywhere in the type, which means there was no place to put one even for
 * somebody who had gone and looked it up.
 *
 * `null` is a real and expected value: it means nobody has identified the station yet, and
 * `audit:climate` counts it. It is zero today — every region names the station its design
 * conditions were computed from, which is now a load-bearing claim rather than a label,
 * because the figures are derived from that station's own hourly observations.
 *
 * What is NOT allowed is a `.climate` provenance entry claiming `published`, whatever this
 * field says. Identifying the station does not source ASHRAE's condition, and six precise
 * figures attributed to a publication nobody here has opened is the unfalsifiable citation
 * the rules forbid. `audit:climate` check 3 refuses it outright.
 *
 * Elevation is in here because it is not decoration. Design conditions are
 * station-specific partly through altitude: air density falls with it, so the same
 * dry-bulb rejects a different amount of heat, and a station at the coast is not a
 * substitute for one on a plateau forty kilometres inland.
 */
export interface WeatherStation {
  /**
   * The station as its source names it, e.g. 'DUBAI INTL'.
   *
   * These are copied verbatim from NOAA's isd-history.csv, upper case and abbreviations
   * intact, because that is the string a reviewer will search that file for. Tidying them
   * into title case would make them prettier and no longer findable.
   */
  name: string;
  /**
   * WMO station number, as a string.
   *
   * A string rather than a number because these are identifiers, not quantities: they are
   * five or six digits, they carry leading zeros that matter, and nothing should ever be
   * able to add one to another or average them.
   */
  wmo: string;
  /** Station elevation above sea level, metres. */
  elevationM: number;
  /**
   * Which body of observations the design conditions were computed from.
   *
   * For an ASHRAE figure this is the handbook edition, e.g. '2021' — ASHRAE reissues them
   * and the editions differ, so a Gulf station can move by more than a degree between 2009
   * and 2021. For the figures actually carried here it is the period of record pooled out
   * of NOAA ISD-Lite, e.g. '1995-2024', which is the same thing in substance: the set of
   * hours the percentiles were taken over. It differs per station, because the stations
   * do not all have the same length of usable hourly record — Dammam's hourly data starts
   * in 2004 and Nnamdi Azikiwe's usable years are 2023-2024.
   *
   * A figure without this cannot be reproduced, which is the only reason the field exists.
   */
  edition: string;
}

/**
 * Annual design dry-bulb conditions for a station, degC. Each field is the dry-bulb at a
 * stated annual cumulative frequency, on ASHRAE's percentile DEFINITIONS.
 *
 * The definitions are ASHRAE's. The figures are not: they are computed here from NOAA
 * Integrated Surface Database hourly observations, because ASHRAE's own design values are
 * licensed data this repository has no licence to carry. See the `climate` provenance
 * entry for the derivation and `scripts/audit-climate.mjs` check 3 for the gate that stops
 * anything in here claiming to be ASHRAE's published figures.
 *
 * They will not equal ASHRAE's. Different period of record, different QC, and ISD-Lite
 * samples one observation near each hour mark rather than averaging the hour.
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

/**
 * Mean ambient dry-bulb across the hours warmer than `thresholdC`.
 *
 * A chiller's COP depends on what it is rejecting heat into, and the honest
 * ambient for an annual energy figure is neither the design day nor the annual
 * mean. The design day is about 35 hours a year; using it prices every
 * compressor hour at the worst hour of the year. The annual mean includes
 * thousands of hours when the economiser has the compressors switched off
 * entirely, so it prices them at weather they never see.
 *
 * What belongs in the calculation is the mean over the hours a compressor
 * actually runs, which is the hours above the economiser threshold. That is what
 * this returns.
 *
 * The published percentiles define a piecewise-linear CDF, so temperature as a
 * function of cumulative frequency — the quantile function — is piecewise linear
 * too. The conditional mean is then the integral of that quantile function over
 * the upper tail, divided by the width of the tail, which is exact for the curve
 * rather than an approximation of it.
 *
 * **This can return more than the site's design day, and that is correct.** The
 * 0.4% cooling dry-bulb is a percentile, not an annual maximum: about 35 hours a
 * year are hotter than it by definition. On a cool site whose economiser
 * threshold sits near or above that percentile — Dublin, where a 30°C loop frees
 * the compressors below 25°C — the handful of hours left are drawn from the top
 * of the distribution, so their mean is above the design day. Clamping it to the
 * design day would understate the condition those hours actually present.
 */
export function meanAmbientAbove(climate: ClimateProfile, thresholdC: number): number {
  const points = curve(climate);
  const top = points[points.length - 1];
  const from = hoursBelow(climate, thresholdC) / HOURS_PER_YEAR;

  // No hours above the threshold. The warmest the year gets is the only honest
  // answer, and the caller has no compressor hours to price anyway.
  if (from >= 1) return top.tempC;

  let area = 0;
  for (let i = 1; i < points.length; i += 1) {
    const lower = points[i - 1];
    const upper = points[i];
    if (upper.cumulative <= from) continue;

    // Clip the segment to the tail being averaged.
    const a = Math.max(lower.cumulative, from);
    const b = upper.cumulative;
    if (b <= a) continue;

    const span = upper.cumulative - lower.cumulative;
    const at = (p: number) =>
      span > 0
        ? lower.tempC + ((p - lower.cumulative) / span) * (upper.tempC - lower.tempC)
        : upper.tempC;

    // Trapezoid: the quantile function is linear across the segment, so this is
    // the exact integral of it, not an estimate.
    area += ((at(a) + at(b)) / 2) * (b - a);
  }

  return area / (1 - from);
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
 * A loop with no economiser: the chillers run every hour of the year.
 *
 * Owner rule (2026-10-18): heat rejection is chillers WITH free cooling for hybrid and
 * liquid-cooled facilities, and WITHOUT free cooling for a strictly air-cooled facility.
 * The thresholds are kept so the compressor-ambient mean is still struck over the hours
 * the machines run, which with no economiser is all of them.
 */
export function noFreeCooling(climate: ClimateProfile, fwsReturnTempC: number, approachC: number = DRY_COOLER_APPROACH_C): FreeCoolingHours {
  // One degree below the coldest hour on record: no hour counts as free, so the
  // compressor-ambient mean is struck over the whole year. Finite, so the invariant
  // that every result is a number still holds.
  const coldest = curve(climate)[0].tempC - 1;
  return {
    fullHours: 0,
    partialHours: 0,
    mechanicalHours: HOURS_PER_YEAR,
    effectiveHours: 0,
    fraction: 0,
    fullThresholdC: coldest,
    partialThresholdC: Math.min(coldest, fwsReturnTempC - approachC),
  };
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
