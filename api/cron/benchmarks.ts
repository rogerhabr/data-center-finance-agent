import type { VercelRequest, VercelResponse } from '@vercel/node';
import { handler, json } from '../_lib/http.js';
import { refreshAll } from '../_lib/benchmarkStore.js';

/**
 * The scheduled benchmark refresh.
 *
 * Its own route because Vercel Cron issues a **GET** with a bearer secret, and
 * the human-facing refresh on `/api/benchmarks` is a POST behind an admin
 * check. Folding both into one handler would mean a GET that mutates, which is
 * the sort of thing a link prefetcher eventually finds.
 *
 * Scheduling lives in `vercel.json`. Weekly is the right cadence: Ember
 * publishes yearly, Eurostat twice a year and the EIA monthly, so anything more
 * frequent is load on somebody else's server for data that has not changed.
 *
 * A failure here is logged and reported, never retried in a loop and never
 * fatal: the cache keeps the values it already had, and the app keeps running
 * on them. Stale live data is still better than none, and none is still a
 * working model on bundled figures.
 */
export default handler(async (req: VercelRequest, res: VercelResponse) => {
  if (req.method !== 'GET') {
    json(res, 405, { error: 'Method not allowed.' });
    return;
  }

  // Vercel sets CRON_SECRET and sends it as a bearer token. Without one
  // configured the route refuses rather than running open to the internet.
  const secret = process.env.CRON_SECRET ?? process.env.BENCHMARK_REFRESH_SECRET;
  if (!secret) {
    json(res, 503, { error: 'No CRON_SECRET is configured, so the scheduled refresh is disabled.' });
    return;
  }
  if (req.headers.authorization !== `Bearer ${secret}`) {
    json(res, 404, { error: 'Not found.' });
    return;
  }

  try {
    const outcomes = await refreshAll();
    const failed = outcomes.filter((o) => !o.ok);
    for (const f of failed) console.warn(`[benchmarks] ${f.sourceId}: ${f.error}`);
    json(res, 200, {
      ran: outcomes.length,
      stored: outcomes.reduce((n, o) => n + o.stored, 0),
      failed: failed.length,
      outcomes,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'unknown error';
    console.error('[benchmarks] scheduled refresh failed', error);
    // 200, not 500: the run is over, the cache is untouched, and a red cron in
    // the dashboard every week for an upstream outage trains people to ignore it.
    json(res, 200, { ran: 0, stored: 0, failed: 1, error: message });
  }
});
