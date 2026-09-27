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
 *   ?format=models one row per model for browsing: name, owner, last saved,
 *                  version count. No case contents, so the list is cheap enough
 *                  to put in front of a screen.
 *   ?model=<id>    the latest saved version of one model, to open read-only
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

  /**
   * One row per model, for the browser.
   *
   * The jsonl and tree formats carry every version with its full inputs,
   * results and checks — tens of megabytes for a busy tenant, and the wrong
   * shape for a list. This is the index: what exists, whose it is, and when it
   * last moved.
   */
  if (format === 'models') {
    const { rows } = await db().query(
      `SELECT model_id, owner_email, owner_name,
              max(saved_at) AS last_saved,
              count(*)::int AS versions,
              (array_agg(model_name ORDER BY saved_at DESC))[1] AS model_name
         FROM model_versions
        GROUP BY model_id, owner_email, owner_name
        ORDER BY max(saved_at) DESC
        LIMIT $1`,
      [limit],
    );
    json(res, 200, {
      models: rows.map((r) => ({
        modelId: r.model_id as string,
        name: r.model_name as string,
        ownerEmail: r.owner_email as string,
        ownerName: r.owner_name as string,
        lastSaved: (r.last_saved as Date).toISOString(),
        versions: r.versions as number,
      })),
    });
    return;
  }

  /**
   * One model's latest version, to open read-only.
   *
   * Only the inputs come back. The results and checks are derived and the app
   * recomputes them on load, so shipping them would be sending a second copy of
   * something that has to be re-derived anyway — and a stale one if the engine
   * has moved since the save.
   */
  const modelId = typeof req.query.model === 'string' ? req.query.model : '';
  if (modelId) {
    const { rows } = await db().query(
      `SELECT model_id, model_name, owner_email, owner_name, saved_at, app_version, inputs
         FROM model_versions
        WHERE model_id = $1
        ORDER BY saved_at DESC
        LIMIT 1`,
      [modelId],
    );
    const row = rows[0];
    if (!row) {
      json(res, 404, { error: 'No saved version of that model.' });
      return;
    }
    json(res, 200, {
      modelId: row.model_id as string,
      name: row.model_name as string,
      ownerEmail: row.owner_email as string,
      ownerName: row.owner_name as string,
      savedAt: (row.saved_at as Date).toISOString(),
      appVersion: row.app_version as string,
      inputs: row.inputs,
    });
    return;
  }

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
