import { derivedCostBasis } from './defaults.js';
import { designDayC } from './climate.js';
import { BASIS_LABEL, provenanceFor } from './provenance.js';
import { AI_PLATFORMS, PLATFORMS_CHECKED_ON } from './platforms.js';
import { REFERENCE_CHECKED_ON, REGIONS } from './reference.js';

/** Region keys, for provenance lookups. */
const REGION_KEYS = Object.keys(REGIONS);
import type { ModelInputs } from './types.js';
import { coolingProfileFor } from './coolingProfile.js';
import { resolveDeployment } from './deployment.js';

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

/**
 * Where a benchmark's number came from.
 *
 * `bundled` is the reference table compiled into the build. `live` is a figure
 * pulled from the body that publishes it and cached by the deployment. The
 * distinction is on every chip because the two age completely differently, and
 * a reader deciding whether to argue with a number needs to know which they are
 * looking at.
 */
export type Provenance = 'bundled' | 'live';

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
  provenance: Provenance;
  /** Where to read the source, when it publishes one. */
  sourceUrl?: string;
  /**
   * The live figure this case is *not* using, and why.
   *
   * Set when a region's bundled value is deliberately kept over a live one
   * because the live measurement is coarser — a country grid average against an
   * emirate that runs a nuclear plant. Overwriting knowledge with a broader
   * number is not an update, so the local value stays and the wider one is shown
   * beside it.
   */
  supersededBy?: { value: number; source: string; asOf: string; why: string };
}

/** Which reference fields a live source can replace. */
export type Metric =
  | 'gridIntensityKgPerKwh'
  | 'tariffUsdPerKwh'
  | 'taxRatePct'
  | 'priceUsdPerKwMonth';

/** The input key each live metric lands on. */
const METRIC_FIELD: Record<Metric, { section: keyof ModelInputs; key: string }> = {
  gridIntensityKgPerKwh: { section: 'energy', key: 'gridIntensityKgPerKwh' },
  tariffUsdPerKwh: { section: 'energy', key: 'tariffUsdPerKwh' },
  taxRatePct: { section: 'finance', key: 'taxRatePct' },
  priceUsdPerKwMonth: { section: 'commercial', key: 'priceUsdPerKwMonth' },
};

/**
 * Regions whose bundled figure encodes something a country-level source does
 * not, and the reason.
 *
 * Abu Dhabi's grid carries Barakah; the UAE's national average does not reflect
 * that, so an Ember country figure is a coarser measurement rather than a newer
 * one. The local value stays the benchmark and the country figure is shown
 * beside it. This list is deliberately short and deliberately explicit: silently
 * ignoring a live value needs a stated reason, every time.
 */
const LOCAL_OVERRIDES: Array<{ region: string; metric: Metric; why: string }> = [
  {
    region: 'abu-dhabi',
    metric: 'gridIntensityKgPerKwh',
    why: 'Barakah nuclear and large solar sit on this grid, which the UAE national average does not reflect.',
  },
];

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
  const cooling = coolingProfileFor(t, resolveDeployment(t));
  const basis = derivedCostBasis(t.region, cooling, t.electricalRedundancy, t.mechanicalRedundancy);
  const out: Benchmark[] = [];

  /**
   * A benchmark from the region table, carrying its real citation.
   *
   * `field` names the RegionProfile field the value comes from, which is how the
   * provenance entry is found. It used to say `${r.label} reference profile`,
   * which names no publication and so cannot be argued with — and quietly
   * presented a structured estimate and a figure read off a dataset in identical
   * words. Now an estimate says it is an estimate, on the field, where the
   * decision gets made.
   */
  const region = (
    section: keyof ModelInputs,
    key: string,
    label: string,
    value: number,
    unit: BenchmarkUnit,
    direction: Direction,
    field: string,
    band?: [number, number],
  ) => {
    const p = provenanceFor(`regions.${t.region}.${field}`, REGION_KEYS);
    out.push({
      section,
      key,
      label,
      value,
      band,
      unit,
      direction,
      source: p ? `${p.source} — ${BASIS_LABEL[p.basis]}` : `${r.label} reference profile`,
      sourceUrl: p?.url,
      checkedOn: p?.verifiedOn ?? REFERENCE_CHECKED_ON,
      provenance: 'bundled',
    });
  };

  // ----------------------------------------------------------------- climate
  /*
   * No PUE benchmark. A benchmark gap is a chip rendered beside the input it judges, and
   * PUE stopped being an input — it is derived from the loop temperatures and the climate,
   * so there is no field for the chip to sit on and no entered value for it to rank.
   *
   * The published band has not been dropped with it. It is printed on the derived PUE
   * readout on Architecture, and the `pue-vs-climate` check tests the derived figure
   * against it, which is the comparison that still means something.
   */
  region('technical', 'designDryBulbC', 'Site design dry bulb', designDayC(r.climate), 'degC', 'neither', 'climate');

  // -------------------------------------------------------------------- cost
  //
  // The cost basis is the strongest set here: it is the exact figure the seed
  // button writes, carrying the regional index, the cooling topology and both
  // redundancy factors.
  out.push(
    {
      section: 'cost', key: 'shellUsdPerMw', label: 'Shell and civils',
      // The baseline comes from `derivedCostBasis`, which always produces a rate, so the
      // fallback here is unreachable rather than a default being chosen.
      value: basis.shellUsdPerMw ?? 0, unit: 'usdPerMw', direction: 'higherCostsMore',
      source: 'Baseline direct cost per MW', checkedOn: REFERENCE_CHECKED_ON, provenance: 'bundled',
    },
    {
      section: 'cost', key: 'electricalUsdPerMw', label: 'Electrical',
      value: basis.electricalUsdPerMw ?? 0, unit: 'usdPerMw', direction: 'higherCostsMore',
      source: `Baseline direct cost at ${t.electricalRedundancy}`, checkedOn: REFERENCE_CHECKED_ON,
      provenance: 'bundled',
    },
    {
      section: 'cost', key: 'mechanicalUsdPerMw', label: 'Mechanical',
      value: basis.mechanicalUsdPerMw ?? 0, unit: 'usdPerMw', direction: 'higherCostsMore',
      source: `Baseline direct cost, ${cooling.label} at ${t.mechanicalRedundancy}`,
      checkedOn: REFERENCE_CHECKED_ON,
      provenance: 'bundled',
    },
    {
      section: 'cost', key: 'fitOutUsdPerMw', label: 'Fit-out',
      value: basis.fitOutUsdPerMw ?? 0, unit: 'usdPerMw', direction: 'higherCostsMore',
      source: 'Baseline direct cost per MW', checkedOn: REFERENCE_CHECKED_ON, provenance: 'bundled',
    },
  );
  region('cost', 'regionalCostIndex', 'Regional cost index', r.costIndex, 'index', 'higherCostsMore', 'costIndex');
  if (t.itLoadMw > 0) {
    region('cost', 'landUsd', 'Land', Math.round(r.landUsdPerMw * t.itLoadMw), 'usd', 'higherCostsMore', 'landUsdPerMw');
  }

  // -------------------------------------------------------------- commercial
  region('commercial', 'priceUsdPerKwMonth', 'Contract price', r.priceUsdPerKwMonth, 'usdPerKwMonth', 'higherEarnsMore', 'priceUsdPerKwMonth');

  // ------------------------------------------------------------------ energy
  region('energy', 'tariffUsdPerKwh', 'Delivered tariff', r.tariffUsdPerKwh, 'usdPerKwh', 'higherCostsMore', 'tariffUsdPerKwh');
  region('energy', 'gridIntensityKgPerKwh', 'Grid carbon intensity', r.gridIntensityKgPerKwh, 'kgPerKwh', 'higherCostsMore', 'gridIntensityKgPerKwh');
  region('energy', 'waterUsdPerMwYear', 'Water', r.waterUsdPerMwYear, 'usdPerMwYear', 'higherCostsMore', 'waterUsdPerMwYear');

  // ----------------------------------------------------------------- finance
  region('finance', 'taxRatePct', 'Corporate tax rate', r.taxRatePct, 'pct', 'higherCostsMore', 'taxRatePct');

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
      checkedOn: PLATFORMS_CHECKED_ON, provenance: 'bundled',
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

/**
 * One live value, laid over the bundled benchmark it replaces.
 *
 * Returns a new benchmark rather than mutating: the bundled figure is still
 * wanted for the chip's tooltip, and a function that quietly rewrote its input
 * would make the two impossible to show side by side.
 */
export function applyLive(
  bundled: Benchmark[],
  regionKey: string,
  lookup: (metric: Metric) => { value: number; asOf: string; source: string; sourceUrl: string; scope: 'country' | 'region' } | undefined,
): Benchmark[] {
  return bundled.map((b) => {
    const metric = (Object.keys(METRIC_FIELD) as Metric[]).find(
      (m) => METRIC_FIELD[m].section === b.section && METRIC_FIELD[m].key === b.key,
    );
    if (!metric) return b;
    const live = lookup(metric);
    if (!live || !Number.isFinite(live.value) || live.value <= 0) return b;

    const override = LOCAL_OVERRIDES.find(
      (o) => o.region === regionKey && o.metric === metric,
    );
    // A country figure never displaces a local one that exists for a stated
    // reason. A region-scoped live value is not coarser, so it always applies.
    if (override && live.scope === 'country') {
      return {
        ...b,
        supersededBy: { value: live.value, source: live.source, asOf: live.asOf, why: override.why },
      };
    }

    return {
      ...b,
      value: live.value,
      source: live.source,
      sourceUrl: live.sourceUrl,
      checkedOn: live.asOf,
      provenance: 'live' as const,
      // A live figure is a point measurement; the bundled band described the
      // bundled value and does not travel with it.
      band: undefined,
    };
  });
}

/** Every gap this case carries, in the order the benchmarks were declared. */
export function gapsFor(inputs: ModelInputs, marks?: Benchmark[]): BenchmarkGap[] {
  const out: BenchmarkGap[] = [];
  for (const b of marks ?? benchmarksFor(inputs)) {
    const entered = enteredValue(inputs, b);
    if (entered === null) continue;
    const delta = entered - b.value;
    const deltaPct = Math.abs(b.value) > 1e-12 ? (delta / b.value) * 100 : null;
    const standing = standingOf(entered, b, deltaPct);

    const band = b.band ? `${b.band[0]} to ${b.band[1]}` : null;
    // What the value is being compared against, named the way it reads in a
    // sentence. A bundled source is a proper noun ("the Dubai reference
    // profile") and is never case-folded; a live publisher's full title is too
    // long to sit mid-sentence, and the tooltip above already names it, so the
    // note calls it what it is.
    const against = b.provenance === 'live' ? 'the published figure' : `the ${b.source}`;
    const note =
      standing === 'at'
        ? `On ${against}.`
        : standing === 'inside'
          ? `Inside the published band of ${band}.`
          : `${deltaPct === null ? '' : `${pctText(deltaPct)} `}${standing === 'above' ? 'above' : 'below'} ${band ? `the published band of ${band}` : against}.`;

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
      // A decimal when there is one. ASHRAE publishes design conditions to a
      // tenth, and 17 of the 21 stations carry one — rounding to a whole degree
      // printed "reference 24°C" beside a field reading 23.5, which looks like
      // the model disagreeing with itself.
      return `${value.toFixed(value % 1 === 0 ? 0 : 1)}°C`;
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
