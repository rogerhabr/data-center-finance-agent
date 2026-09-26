import type { VercelRequest, VercelResponse } from '@vercel/node';
import { authenticate, isAdmin } from './_lib/auth.js';
import { handler, json } from './_lib/http.js';
import { readAll, readStatus, refreshAll } from './_lib/benchmarkStore.js';

/**
 * Live benchmark values.
 *
 * GET  /api/benchmarks          — every cached value, plus what each source is doing
 * POST /api/benchmarks          — refresh from upstream (admin, or the cron secret)
 * POST /api/benchmarks?source=… — refresh one source
 *
 * The contract that matters is on the GET: **it never fails the caller.** A
 * database that is unreachable, a schema that has not bootstrapped, a table with
 * nothing in it — all of them return an empty set with a reason, never a status
 * the client has to handle as an error. The browser merges whatever arrives over
 * the reference tables compiled into the build, so the worst case is that a
 * model runs on bundled figures, which is exactly what it did before any of this
 * existed.
 */

/**
 * Lets a scheduled job refresh without a user token.
 *
 * Vercel cron calls this route with no Authorization header, so it authenticates
 * with a shared secret instead. Absent the secret, only an admin can refresh.
 */
function isCron(req: VercelRequest): boolean {
  const secret = process.env.BENCHMARK_REFRESH_SECRET;
  if (!secret) return false;
  const given = req.headers['x-refresh-secret'];
  return typeof given === 'string' && given === secret;
}

export default handler(async (req: VercelRequest, res: VercelResponse) => {
  if (req.method === 'GET') {
    // Deliberately outside any try that could rethrow: a read is allowed to
    // come back empty, and is not allowed to come back as a failure.
    try {
      const [values, sources] = await Promise.all([readAll(), readStatus()]);
      json(res, 200, {
        live: true,
        values,
        sources,
        servedAt: new Date().toISOString(),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'unknown error';
      console.error('[benchmarks] read failed', error);
      json(res, 200, {
        live: false,
        values: [],
        sources: [],
        servedAt: new Date().toISOString(),
        note: `Live benchmarks are unavailable, so bundled reference values are in use. ${message}`,
      });
    }
    return;
  }

  if (req.method === 'POST') {
    if (!isCron(req)) {
      const claims = await authenticate(req.headers.authorization);
      if (!isAdmin(claims.email)) {
        // 404 rather than 403, consistent with the corpus: probing it should not
        // confirm it exists.
        json(res, 404, { error: 'Not found.' });
        return;
      }
    }
    const only = typeof req.query.source === 'string' ? req.query.source : undefined;
    try {
      const outcomes = await refreshAll(only);
      const stored = outcomes.reduce((n, o) => n + o.stored, 0);
      json(res, 200, {
        refreshed: outcomes.length,
        stored,
        outcomes,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'unknown error';
      console.error('[benchmarks] refresh failed', error);
      json(res, 502, { error: `Refresh failed: ${message}` });
    }
    return;
  }

  json(res, 405, { error: 'Method not allowed.' });
});
