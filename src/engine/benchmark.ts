import { derivedCostBasis } from './defaults';
import { AI_PLATFORMS, PLATFORMS_CHECKED_ON } from './platforms';
import { COOLING, REFERENCE_CHECKED_ON, REGIONS } from './reference';
import type { ModelInputs } from './types';

/**
 * Every entered value, against what the reference data says it should be.
 *
 * The rule is one sentence: **the benchmark for a field is the value the
 * reference tables would seed for this case.** Region, cooling topology and
 * redundancy all move it, and all of that is already implemented in
 * `derivedCostBasis` and the region profiles — so the benchmark is not a second
 * opinion bolted on beside the model, it is the same number the seed button
 * would write, held against what the user actually typed.
 *
 * That makes the gap meaningful in both directions. A value above the reference
 * is not an error; a Gulf build genuinely runs above a 1.00 cost index. What it
 * is, is a number somebody chose, and a reader is entitled to see by how much.
 *
 * **On provenance.** These are versioned reference tables carried in the
 * repository with a stated vintage and a sourcing note per column, refreshed
 * deliberately. They are not a live market feed, and this module never presents
 * them as one: every gap carries the source and the date it was last checked, so
 * a figure six months stale is visibly six months stale rather than quietly
 * authoritative. A field with no published benchmark reports that it has none
 * rather than being measured against an invented one.
 */

export type BenchmarkUnit =
  | 'usdPerMw'
  | 'usdPerKwMonth'
  | 'usdPerKwh'
  | 'usd'
  | 'pct'
  | 'ratio'
  | 'index'
  | 'degC'
  | 'kw'
  | 'kgPerKwh'
  | 'usdPerMwYear';

/** Which way "more" points, so a gap can be coloured without lying. */
export type Direction = 'higherCostsMore' | 'higherEarnsMore' | 'neither';

export interface Benchmark {
  section: keyof ModelInputs;
  key: string;
  /** Field label, matching the one on screen. */
  label: string;
  /** What the reference says this case should carry. */
  value: number;
  /** The published plausible band, where the source states one. */
  band?: [number, number];
  unit: BenchmarkUnit;
  /** Named so a reader can challenge it. */
  source: string;
  /** When that source was last checked, ISO day. */
  checkedOn: string;
  direction: Direction;
}

export type Standing = 'at' | 'inside' | 'above' | 'below';

export interface BenchmarkGap {
  benchmark: Benchmark;
  entered: number;
  /** Entered less benchmark, in the field's own unit. */
  delta: number;
  /** As a share of the benchmark. Null when the benchmark is zero. */
  deltaPct: number | null;
  standing: Standing;
  /** One line: how far off, and which way. */
  note: string;
}

/**
 * How far a value may sit from the reference before it is worth remarking on.
 *
 * One per cent, uniformly. A per-field tolerance would be a judgement smuggled
 * in as a constant, and the band — where a source publishes one — already
 * carries the real tolerance for the fields that have it.
 */
const AT_TOLERANCE_PCT = 1;

/** Every benchmark that applies to this case. */
export function benchmarksFor(inputs: ModelInputs): Benchmark[] {
  const t = inputs.technical;
  const r = REGIONS[t.region];
  const basis = derivedCostBasis(t.region, t.coolingType, t.electricalRedundancy, t.mechanicalRedundancy);
  const cooling = COOLING[t.coolingType];
  const out: Benchmark[] = [];

  const region = (
    section: keyof ModelInputs,
    key: string,
    label: string,
    value: number,
    unit: BenchmarkUnit,
    direction: Direction,
    band?: [number, number],
  ) =>
    out.push({
      section,
      key,
      label,
      value,
      band,
      unit,
      direction,
      source: `${r.label} reference profile`,
      checkedOn: REFERENCE_CHECKED_ON,
    });

  // ----------------------------------------------------------------- climate
  region('technical', 'pue', 'Design PUE', (r.puePlausible[0] + r.puePlausible[1]) / 2, 'ratio', 'higherCostsMore', r.puePlausible);
  region('technical', 'designDryBulbC', 'Site design dry bulb', r.designDryBulbC, 'degC', 'neither');

  // -------------------------------------------------------------------- cost
  //
  // The cost basis is the strongest set here: it is the exact figure the seed
  // button writes, carrying the regional index, the cooling topology and both
  // redundancy factors.
  out.push(
    {
      section: 'cost', key: 'shellUsdPerMw', label: 'Shell and civils',
      value: basis.shellUsdPerMw, unit: 'usdPerMw', direction: 'higherCostsMore',
      source: 'Baseline direct cost per MW', checkedOn: REFERENCE_CHECKED_ON,
    },
    {
      section: 'cost', key: 'electricalUsdPerMw', label: 'Electrical',
      value: basis.electricalUsdPerMw, unit: 'usdPerMw', direction: 'higherCostsMore',
      source: `Baseline direct cost at ${t.electricalRedundancy}`, checkedOn: REFERENCE_CHECKED_ON,
    },
    {
      section: 'cost', key: 'mechanicalUsdPerMw', label: 'Mechanical',
      value: basis.mechanicalUsdPerMw, unit: 'usdPerMw', direction: 'higherCostsMore',
      source: `Baseline direct cost, ${cooling.label} at ${t.mechanicalRedundancy}`,
      checkedOn: REFERENCE_CHECKED_ON,
    },
    {
      section: 'cost', key: 'fitOutUsdPerMw', label: 'Fit-out',
      value: basis.fitOutUsdPerMw, unit: 'usdPerMw', direction: 'higherCostsMore',
      source: 'Baseline direct cost per MW', checkedOn: REFERENCE_CHECKED_ON,
    },
  );
  region('cost', 'regionalCostIndex', 'Regional cost index', r.costIndex, 'index', 'higherCostsMore');
  if (t.itLoadMw > 0) {
    region('cost', 'landUsd', 'Land', Math.round(r.landUsdPerMw * t.itLoadMw), 'usd', 'higherCostsMore');
  }

  // -------------------------------------------------------------- commercial
  region('commercial', 'priceUsdPerKwMonth', 'Contract price', r.priceUsdPerKwMonth, 'usdPerKwMonth', 'higherEarnsMore');

  // ------------------------------------------------------------------ energy
  region('energy', 'tariffUsdPerKwh', 'Delivered tariff', r.tariffUsdPerKwh, 'usdPerKwh', 'higherCostsMore');
  region('energy', 'gridIntensityKgPerKwh', 'Grid carbon intensity', r.gridIntensityKgPerKwh, 'kgPerKwh', 'higherCostsMore');
  region('energy', 'waterUsdPerMwYear', 'Water', r.waterUsdPerMwYear, 'usdPerMwYear', 'higherCostsMore');

  // ----------------------------------------------------------------- finance
  region('finance', 'taxRatePct', 'Corporate tax rate', r.taxRatePct, 'pct', 'higherCostsMore');

  // ---------------------------------------------------------------- platform
  //
  // Only when a platform is selected: without one there is no vendor figure to
  // hold a rack density against, and a generic number would be this module
  // inventing the benchmark it exists to quote.
  const platform = AI_PLATFORMS.find((p) => p.id === t.platformId);
  if (platform) {
    out.push({
      section: 'technical', key: 'dlcRackKw', label: 'DLC rack density',
      value: platform.rackKw, unit: 'kw', direction: 'neither',
      source: `${platform.vendor} ${platform.label}, published`,
      checkedOn: PLATFORMS_CHECKED_ON,
    });
  }

  return out;
}

/** What this case actually carries for one benchmarked field. */
function enteredValue(inputs: ModelInputs, b: Benchmark): number | null {
  const section = inputs[b.section] as unknown as Record<string, unknown>;
  const raw = section?.[b.key];
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : null;
}

function standingOf(entered: number, b: Benchmark, deltaPct: number | null): Standing {
  if (b.band) {
    if (entered < b.band[0]) return 'below';
    if (entered > b.band[1]) return 'above';
    return 'inside';
  }
  if (deltaPct === null) return entered === b.value ? 'at' : entered > b.value ? 'above' : 'below';
  if (Math.abs(deltaPct) <= AT_TOLERANCE_PCT) return 'at';
  return deltaPct > 0 ? 'above' : 'below';
}

const pctText = (v: number): string => `${v > 0 ? '+' : '−'}${Math.abs(v).toFixed(v >= 10 || v <= -10 ? 0 : 1)}%`;

/** Every gap this case carries, in the order the benchmarks were declared. */
export function gapsFor(inputs: ModelInputs): BenchmarkGap[] {
  const out: BenchmarkGap[] = [];
  for (const b of benchmarksFor(inputs)) {
    const entered = enteredValue(inputs, b);
    if (entered === null) continue;
    const delta = entered - b.value;
    const deltaPct = Math.abs(b.value) > 1e-12 ? (delta / b.value) * 100 : null;
    const standing = standingOf(entered, b, deltaPct);

    const band = b.band ? `${b.band[0]} to ${b.band[1]}` : null;
    // The source is a proper noun ("Dubai reference profile"), so it is never
    // case-folded into the sentence around it.
    const note =
      standing === 'at'
        ? `On the ${b.source}.`
        : standing === 'inside'
          ? `Inside the published band of ${band}.`
          : `${deltaPct === null ? '' : `${pctText(deltaPct)} `}${standing === 'above' ? 'above' : 'below'} ${band ? `the published band of ${band}` : `the ${b.source}`}.`;

    out.push({ benchmark: b, entered, delta, deltaPct, standing, note });
  }
  return out;
}

/** The gap attached to one field, or nothing. */
export function gapFor(
  gaps: BenchmarkGap[],
  section: keyof ModelInputs,
  key: string,
): BenchmarkGap | undefined {
  return gaps.find((g) => g.benchmark.section === section && g.benchmark.key === key);
}

/** Formats a benchmark value the way the field beside it is written. */
export function formatBenchmark(value: number, unit: BenchmarkUnit): string {
  switch (unit) {
    case 'usdPerMw':
      return `$${(value / 1e6).toFixed(2)}M/MW`;
    case 'usdPerMwYear':
      return `$${Math.round(value).toLocaleString('en-US')}/MW/yr`;
    case 'usdPerKwMonth':
      return `$${value.toFixed(0)}/kW/mo`;
    case 'usdPerKwh':
      return `$${value.toFixed(3)}/kWh`;
    case 'usd':
      return value >= 1e6 ? `$${(value / 1e6).toFixed(1)}M` : `$${Math.round(value).toLocaleString('en-US')}`;
    case 'pct':
      return `${value.toFixed(value % 1 === 0 ? 0 : 1)}%`;
    case 'ratio':
      return value.toFixed(2);
    case 'index':
      return value.toFixed(2);
    case 'degC':
      return `${value.toFixed(0)}°C`;
    case 'kw':
      return `${Math.round(value).toLocaleString('en-US')} kW`;
    case 'kgPerKwh':
      return `${value.toFixed(2)} kg/kWh`;
  }
}

/**
 * The whole case against the reference, for the summary line.
 *
 * Counts rather than an average: averaging a cost index with a tax rate produces
 * a number with no unit and no meaning.
 */
export function benchmarkSummary(gaps: BenchmarkGap[]): {
  total: number;
  onReference: number;
  above: number;
  below: number;
  /** The largest single departure, by share of its own benchmark. */
  widest: BenchmarkGap | null;
} {
  // A value inside a published band is not a departure, however far it sits
  // from the band's midpoint. Ranking on the raw percentage would let a PUE
  // comfortably inside its own climate band outrank a cost line genuinely off
  // the reference.
  const scored = gaps.filter(
    (g) => g.deltaPct !== null && g.standing !== 'at' && g.standing !== 'inside',
  );
  const widest = scored.reduce<BenchmarkGap | null>(
    (worst, g) =>
      worst === null || Math.abs(g.deltaPct!) > Math.abs(worst.deltaPct!) ? g : worst,
    null,
  );
  return {
    total: gaps.length,
    onReference: gaps.filter((g) => g.standing === 'at' || g.standing === 'inside').length,
    above: gaps.filter((g) => g.standing === 'above').length,
    below: gaps.filter((g) => g.standing === 'below').length,
    widest: widest && Math.abs(widest.deltaPct!) > AT_TOLERANCE_PCT ? widest : null,
  };
}
