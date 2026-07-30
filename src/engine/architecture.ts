import { COOLING, REDUNDANCY, REGIONS } from './reference';
import type { Architecture, TechnicalInputs } from './types';

/** Refrigeration ton in kW. */
const KW_PER_TON = 3.517;
/** White space as a share of gross building area for a hyperscale shell. */
const WHITE_SPACE_RATIO = 0.55;
/** Assumed plant power factor for transformer sizing. */
const POWER_FACTOR = 0.95;
const HOURS_PER_YEAR = 8760;

export function deriveArchitecture(t: TechnicalInputs): Architecture {
  const cooling = COOLING[t.coolingType];
  const redundancy = REDUNDANCY[t.redundancy];

  const facilityLoadMw = t.itLoadMw * t.pue;
  const utilisation = t.itUtilisationPct / 100;
  const itEnergyMwh = t.itLoadMw * utilisation * HOURS_PER_YEAR;
  const annualEnergyMwh = itEnergyMwh * t.pue;
  const whiteSpaceSqm = (t.itLoadMw * 1000) / cooling.kwPerSqm;

  return {
    facilityLoadMw,
    redundancyFactor: redundancy.factor,
    upsCapacityMw: t.itLoadMw * redundancy.factor,
    gensetCapacityMw: facilityLoadMw * redundancy.factor,
    transformerCapacityMva: (facilityLoadMw * redundancy.factor) / POWER_FACTOR,
    coolingLoadTons: (t.itLoadMw * 1000) / KW_PER_TON,
    rackCount: Math.ceil((t.itLoadMw * 1000) / t.rackDensityKw),
    whiteSpaceSqm,
    grossBuildingSqm: whiteSpaceSqm / WHITE_SPACE_RATIO,
    powerDensityKwPerSqm: (t.itLoadMw * 1000) / whiteSpaceSqm,
    wueLitresPerKwh: cooling.wueLitresPerKwh,
    waterM3PerYear: (itEnergyMwh * 1000 * cooling.wueLitresPerKwh) / 1000,
    annualEnergyMwh,
    annualCo2Tonnes: annualEnergyMwh * 1, // placeholder, replaced below
    tierEquivalent: redundancy.tier,
    finalCodMonth: t.constructionMonths + (t.phases - 1) * t.phaseSpacingMonths,
  };
}

/**
 * CO2 depends on the energy inputs rather than the technical sheet, so the
 * architecture block is completed once the grid intensity is known.
 */
export function withEmissions(
  architecture: Architecture,
  gridIntensityKgPerKwh: number,
): Architecture {
  return {
    ...architecture,
    annualCo2Tonnes: architecture.annualEnergyMwh * gridIntensityKgPerKwh,
  };
}

export type ArchitectureAlignment = 'aligned' | 'conditional' | 'not-aligned';

export interface ArchitectureCard {
  discipline: string;
  title: string;
  body: string;
  footnote: string;
}

export interface ArchitectureReview {
  alignment: ArchitectureAlignment;
  headline: string;
  summary: string;
  cards: ArchitectureCard[];
}

export function reviewArchitecture(
  t: TechnicalInputs,
  a: Architecture,
): ArchitectureReview {
  const cooling = COOLING[t.coolingType];
  const redundancy = REDUNDANCY[t.redundancy];
  const region = REGIONS[t.region];

  const densityBreach = t.rackDensityKw > cooling.maxRackDensityKw;
  const pueBelowFloor = t.pue < cooling.pueFloor;
  const pueOutsideClimate = t.pue < region.puePlausible[0];
  const puePoor = t.pue > region.puePlausible[1];

  let alignment: ArchitectureAlignment = 'aligned';
  let headline = 'Architecture is internally consistent';
  let summary =
    `${t.rackDensityKw} kW/rack on ${cooling.label} at PUE ${t.pue.toFixed(2)} ` +
    `sits inside the deliverable envelope for ${region.label}. ` +
    `${redundancy.label.split(' — ')[0]} electrical topology maps to ${redundancy.tier}.`;

  if (densityBreach || pueBelowFloor) {
    alignment = 'not-aligned';
    headline = 'Architecture is not deliverable as configured';
    summary = densityBreach
      ? `${t.rackDensityKw} kW/rack exceeds the ${cooling.maxRackDensityKw} kW/rack ceiling for ` +
        `${cooling.label}. Either reduce density or move to a liquid topology — ` +
        `the cost basis below is not valid for this combination.`
      : `PUE ${t.pue.toFixed(2)} is below the ${cooling.pueFloor.toFixed(2)} floor for ` +
        `${cooling.label}. The energy line understates cost at this setting.`;
  } else if (pueOutsideClimate || puePoor) {
    alignment = 'conditional';
    headline = 'Architecture is deliverable with conditions';
    summary = pueOutsideClimate
      ? `PUE ${t.pue.toFixed(2)} is optimistic for a ${region.designDryBulbC}°C design ` +
        `dry-bulb; ${region.label} facilities land at ${region.puePlausible[0].toFixed(2)}–` +
        `${region.puePlausible[1].toFixed(2)}. Treat the energy line as a best case.`
      : `PUE ${t.pue.toFixed(2)} is above the ${region.puePlausible[1].toFixed(2)} upper band for ` +
        `${region.label}. Energy cost carries avoidable load.`;
  }

  return {
    alignment,
    headline,
    summary,
    cards: [
      {
        discipline: 'ELECTRICAL',
        title: `${a.upsCapacityMw.toFixed(1)} MW UPS · ${a.gensetCapacityMw.toFixed(1)} MW standby`,
        body:
          `${t.redundancy} topology installs ${a.redundancyFactor.toFixed(2)}× critical plant. ` +
          `Incoming capacity ${a.transformerCapacityMva.toFixed(1)} MVA at ${POWER_FACTOR} pf, ` +
          `facility load ${a.facilityLoadMw.toFixed(1)} MW at PUE ${t.pue.toFixed(2)}.`,
        footnote: `${redundancy.tier} · concurrently maintainable: ${
          redundancy.concurrentlyMaintainable ? 'yes' : 'no'
        } · fault tolerant: ${redundancy.faultTolerant ? 'yes' : 'no'}`,
      },
      {
        discipline: 'MECHANICAL',
        title: `${Math.round(a.coolingLoadTons).toLocaleString()} tons heat rejection`,
        body:
          `${cooling.label} carries ${t.rackDensityKw} kW/rack against a ` +
          `${cooling.maxRackDensityKw} kW/rack ceiling. WUE ${a.wueLitresPerKwh.toFixed(2)} L/kWh ` +
          `implies ${Math.round(a.waterM3PerYear).toLocaleString()} m³/year at full load.`,
        footnote: `PUE floor for this topology: ${cooling.pueFloor.toFixed(2)} · regional band ${region.puePlausible[0].toFixed(2)}–${region.puePlausible[1].toFixed(2)}`,
      },
      {
        discipline: 'SPACE & PHASING',
        title: `${Math.round(a.whiteSpaceSqm).toLocaleString()} m² white space · ${a.rackCount.toLocaleString()} racks`,
        body:
          `${a.powerDensityKwPerSqm.toFixed(1)} kW/m² in white space, ` +
          `${Math.round(a.grossBuildingSqm).toLocaleString()} m² gross at a ` +
          `${(WHITE_SPACE_RATIO * 100).toFixed(0)}% white-space ratio.`,
        footnote: `${t.phases} phases × ${(t.itLoadMw / t.phases).toFixed(1)} MW · first COD month ${t.constructionMonths} · final COD month ${a.finalCodMonth}`,
      },
    ],
  };
}
