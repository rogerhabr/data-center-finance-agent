import { getText, type BenchmarkSource, type LiveValue, type SourceResult } from './types.js';

/**
 * European industrial electricity prices, from Eurostat.
 *
 * Eurostat publishes non-household electricity prices by consumption band as an
 * open JSON-stat service with no key and no quota. Band IF is the largest
 * published band — 70,000 to 150,000 MWh a year — which is the one a data
 * centre of this size actually buys in.
 *
 * Two European markets are modelled: Dublin and Frankfurt. Prices are published
 * in euro per kWh including non-recoverable taxes and levies, so they are
 * converted once here at a rate the deployment can set, because a currency
 * assumption buried in a source module is a currency assumption nobody can find.
 *
 * **Not verified against the live endpoint from this environment**, whose
 * network policy denies everything but a short allowlist. The query shape is
 * from the Eurostat API documentation and the parsing is tested against a
 * recorded response.
 */

const SOURCE = 'Eurostat, non-household electricity prices (nrg_pc_205), band IF';
const BASE =
  'https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/nrg_pc_205';

/** Eurostat geo code to the region key this model uses. */
const REGION_OF_GEO: Record<string, string> = { IE: 'dublin', DE: 'frankfurt' };

/** Default EUR to USD. Overridable, because it is an assumption, not a fact. */
const DEFAULT_EUR_USD = 1.08;

/**
 * A JSON-stat response, reduced to the fields this parser reads.
 *
 * Eurostat returns a sparse cube: `value` is keyed by flat index, and the index
 * maps each dimension's category to its position. Reading it requires walking
 * the dimension sizes rather than assuming an order.
 */
export interface JsonStat {
  value?: Record<string, number>;
  id?: string[];
  size?: number[];
  dimension?: Record<string, { category?: { index?: Record<string, number> } }>;
}

export function parseEurostat(body: JsonStat, eurUsd: number): LiveValue[] {
  const ids = body.id ?? [];
  const sizes = body.size ?? [];
  const geoPos = ids.indexOf('geo');
  const timePos = ids.indexOf('time');
  if (geoPos < 0 || timePos < 0 || !body.value) return [];

  const geoIndex = body.dimension?.geo?.category?.index ?? {};
  const timeIndex = body.dimension?.time?.category?.index ?? {};
  const timeOf = new Map(Object.entries(timeIndex).map(([label, i]) => [i, label]));
  const geoOf = new Map(Object.entries(geoIndex).map(([label, i]) => [i, label]));

  // Strides for a row-major cube, so a flat index can be decomposed back into
  // its per-dimension positions.
  const strides = sizes.map((_, i) => sizes.slice(i + 1).reduce((a, b) => a * b, 1));

  const latest = new Map<string, { period: string; value: number }>();
  for (const [flat, raw] of Object.entries(body.value)) {
    const n = Number(flat);
    if (!Number.isFinite(raw) || raw <= 0) continue;
    const geo = geoOf.get(Math.floor(n / strides[geoPos]) % sizes[geoPos]);
    const period = timeOf.get(Math.floor(n / strides[timePos]) % sizes[timePos]);
    if (!geo || !period) continue;
    const region = REGION_OF_GEO[geo];
    if (!region) continue;
    const held = latest.get(region);
    if (!held || period > held.period) latest.set(region, { period, value: raw });
  }

  return [...latest.entries()].map(([region, { period, value }]) => ({
    metric: 'tariffUsdPerKwh' as const,
    scope: 'region' as const,
    scopeId: region,
    value: value * eurUsd,
    unit: 'USD/kWh',
    asOf: period,
    source: `${SOURCE}, converted at ${eurUsd.toFixed(2)} USD/EUR`,
    sourceUrl: 'https://ec.europa.eu/eurostat/databrowser/view/nrg_pc_205/default/table',
  }));
}

export const eurostatSource: BenchmarkSource = {
  id: 'eurostat-electricity-price',
  publisher: 'Eurostat',
  metrics: ['tariffUsdPerKwh'],
  requires: [],
  describe:
    'Non-household electricity price, band IF (70–150 GWh/yr), for Ireland and Germany, latest period.',
  async fetch(): Promise<SourceResult> {
    const eurUsd = Number(process.env.EUR_USD_RATE ?? '') || DEFAULT_EUR_USD;
    const url = new URL(BASE);
    url.searchParams.set('format', 'JSON');
    url.searchParams.set('lang', 'EN');
    url.searchParams.append('geo', 'IE');
    url.searchParams.append('geo', 'DE');
    // Band IF, all taxes and levies included, euro.
    url.searchParams.set('nrg_cons', 'MWH70000-149999');
    url.searchParams.set('tax', 'I_TAX');
    url.searchParams.set('currency', 'EUR');
    url.searchParams.set('unit', 'KWH');
    url.searchParams.set('lastTimePeriod', '4');

    const got = await getText(url.toString(), { Accept: 'application/json' });
    if (!got.ok) return { ok: false, values: [], error: got.error };
    try {
      const values = parseEurostat(JSON.parse(got.text) as JsonStat, eurUsd);
      if (values.length === 0) {
        return { ok: false, values: [], error: 'the cube parsed but carried no price for IE or DE' };
      }
      return { ok: true, values };
    } catch {
      return { ok: false, values: [], error: 'the response was not JSON-stat' };
    }
  },
};
