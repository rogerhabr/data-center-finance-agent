import type { VercelRequest, VercelResponse } from '@vercel/node';
import JSZip from 'jszip';
import { authenticateAdmin } from '../_lib/auth.js';
import { db, ensureSchema } from '../_lib/db.js';
import { handler, json, methodNotAllowed } from '../_lib/http.js';

/**
 * The capture store. Every save any user makes lands in model_versions; this is
 * the only way to read it, and it answers 404 to anyone who is not on
 * ADMIN_EMAILS — including a perfectly valid signed-in colleague — so probing it
 * cannot even confirm it exists.
 *
 *   ?format=jsonl  one JSON object per line, newest first (default)
 *   ?format=tree   a zip laid out as corpus/<email>/<model>/<timestamp>.json
 *   ?format=stats  counts by user and by day, no model contents
 *   &since=ISO     only versions saved at or after this instant
 *   &limit=N       cap on rows, default 5000
 */
export default handler(async (req: VercelRequest, res: VercelResponse) => {
  await authenticateAdmin(req.headers.authorization);
  await ensureSchema();

  if (req.method !== 'GET') {
    methodNotAllowed(res, ['GET']);
    return;
  }

  const format = typeof req.query.format === 'string' ? req.query.format : 'jsonl';
  const since = typeof req.query.since === 'string' ? req.query.since : null;
  const limit = Math.min(
    Number.parseInt(typeof req.query.limit === 'string' ? req.query.limit : '', 10) || 5000,
    50_000,
  );

  if (format === 'stats') {
    const [byUser, byDay, totals] = await Promise.all([
      db().query(
        `SELECT owner_email, owner_name, count(*)::int AS versions,
                count(DISTINCT model_id)::int AS models, max(saved_at) AS last_save
           FROM model_versions GROUP BY owner_email, owner_name ORDER BY versions DESC`,
      ),
      db().query(
        `SELECT date_trunc('day', saved_at)::date AS day, count(*)::int AS versions
           FROM model_versions GROUP BY 1 ORDER BY 1 DESC LIMIT 90`,
      ),
      db().query(
        `SELECT count(*)::int AS versions, count(DISTINCT model_id)::int AS models,
                count(DISTINCT owner_oid)::int AS users FROM model_versions`,
      ),
    ]);
    json(res, 200, { totals: totals.rows[0], byUser: byUser.rows, byDay: byDay.rows });
    return;
  }

  const { rows } = await db().query(
    `SELECT version_id, model_id, model_name, owner_email, owner_name,
            app_version, saved_at, inputs, results, checks
       FROM model_versions
      WHERE ($1::timestamptz IS NULL OR saved_at >= $1::timestamptz)
      ORDER BY saved_at DESC
      LIMIT $2`,
    [since, limit],
  );

  if (format === 'tree') {
    // A real directory tree, because a corpus you can browse is worth more than
    // one you have to query before you can look at it.
    const zip = new JSZip();
    for (const r of rows) {
      const stamp = (r.saved_at as Date).toISOString().replace(/[:.]/g, '-');
      const path = `corpus/${safe(r.owner_email as string)}/${safe(r.model_name as string)}/${stamp}.json`;
      zip.file(path, JSON.stringify(r, null, 2));
    }
    const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    res.status(200);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="corpus-${new Date().toISOString().slice(0, 10)}.zip"`,
    );
    res.send(buffer);
    return;
  }

  // JSONL: one row per line, which is what a training pipeline wants to read.
  res.status(200);
  res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
  res.send(rows.map((r) => JSON.stringify(r)).join('\n'));
});

/** Keeps a user-supplied name from escaping its directory inside the archive. */
function safe(value: string): string {
  return (
    value
      .replace(/[^a-zA-Z0-9._@-]+/g, '-')
      .replace(/^\.+/, '')
      .slice(0, 80) || 'unnamed'
  );
}
