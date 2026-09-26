import { getText, type BenchmarkSource, type LiveValue, type SourceResult } from './types.js';

/**
 * US industrial electricity prices, from the Energy Information Administration.
 *
 * The EIA is the authority for US retail electricity prices and publishes a
 * monthly series by state and sector. Northern Virginia is the only US market
 * this model carries, so the fetch is narrow: Virginia, industrial sector,
 * latest month.
 *
 * Needs a free API key in `EIA_API_KEY`. Without one the source reports itself
 * unconfigured and the bundled tariff stands — the model does not degrade, it
 * just does not get a live number for this one field.
 *
 * **Not verified against the live endpoint from this environment**, whose
 * network policy denies everything but a short allowlist. The request shape is
 * from the EIA v2 API documentation, the parsing is tested against a recorded
 * response, and the first real call will report what it actually received.
 */

const SOURCE = 'US Energy Information Administration, Electric Power Monthly';
const BASE = 'https://api.eia.gov/v2/electricity/retail-sales/data/';

/** Cents per kWh, as EIA publishes, to USD per kWh as the model stores. */
const CENTS_TO_USD = 0.01;

export interface EiaResponse {
  response?: {
    data?: Array<{ period?: string; stateid?: string; sectorid?: string; price?: number | string }>;
  };
}

/**
 * The latest industrial price for each state in the payload.
 *
 * Exported for testing: the parsing is the part that can be wrong in a way that
 * produces a plausible number rather than a failure.
 */
export function parseEia(body: EiaResponse): LiveValue[] {
  const rows = body.response?.data ?? [];
  const latest = new Map<string, { period: string; price: number }>();
  for (const row of rows) {
    const state = row.stateid;
    const period = row.period;
    const price = typeof row.price === 'string' ? Number(row.price) : row.price;
    if (!state || !period || price === undefined || !Number.isFinite(price) || price <= 0) continue;
    const held = latest.get(state);
    if (!held || period > held.period) latest.set(state, { period, price });
  }

  return [...latest.entries()].map(([state, { period, price }]) => ({
    metric: 'tariffUsdPerKwh' as const,
    scope: 'region' as const,
    // Virginia is the state behind Northern Virginia; the mapping is explicit
    // rather than derived so a new US market cannot silently inherit it.
    scopeId: state === 'VA' ? 'northern-virginia' : `us-${state.toLowerCase()}`,
    value: price * CENTS_TO_USD,
    unit: 'USD/kWh',
    asOf: period,
    source: SOURCE,
    sourceUrl: 'https://www.eia.gov/electricity/monthly/',
  }));
}

export const eiaSource: BenchmarkSource = {
  id: 'eia-retail-price',
  publisher: 'US Energy Information Administration',
  metrics: ['tariffUsdPerKwh'],
  requires: ['EIA_API_KEY'],
  describe: 'Industrial retail electricity price for Virginia, latest month published.',
  async fetch(): Promise<SourceResult> {
    const key = process.env.EIA_API_KEY;
    if (!key) return { ok: false, values: [], error: 'EIA_API_KEY is not set' };

    const url = new URL(BASE);
    url.searchParams.set('api_key', key);
    url.searchParams.set('frequency', 'monthly');
    url.searchParams.append('data[]', 'price');
    url.searchParams.set('facets[stateid][]', 'VA');
    url.searchParams.set('facets[sectorid][]', 'IND');
    url.searchParams.set('sort[0][column]', 'period');
    url.searchParams.set('sort[0][direction]', 'desc');
    url.searchParams.set('length', '12');

    const got = await getText(url.toString(), { Accept: 'application/json' });
    if (!got.ok) return { ok: false, values: [], error: got.error };
    try {
      const values = parseEia(JSON.parse(got.text) as EiaResponse);
      if (values.length === 0) {
        return { ok: false, values: [], error: 'the response parsed but carried no priced rows' };
      }
      return { ok: true, values };
    } catch {
      return { ok: false, values: [], error: 'the response was not JSON' };
    }
  },
};
