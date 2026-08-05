import type { VercelRequest, VercelResponse } from '@vercel/node';
import { AuthError, authenticate } from '../_lib/auth.js';
import { db, ensureSchema } from '../_lib/db.js';
import { handler, json, methodNotAllowed, readJsonBody } from '../_lib/http.js';

/**
 * A user's own saved models. Every query is scoped by the caller's Entra object
 * id, so the only way to read someone else's work is to be them — the id is
 * never taken from the request.
 */
export default handler(async (req: VercelRequest, res: VercelResponse) => {
  const principal = await authenticate(req.headers.authorization);
  await ensureSchema();

  if (req.method === 'GET') {
    const { rows } = await db().query(
      `SELECT id, name, inputs, updated_at
         FROM models
        WHERE owner_oid = $1
        ORDER BY updated_at DESC`,
      [principal.oid],
    );
    json(res, 200, {
      models: rows.map((r) => ({
        id: r.id as string,
        name: r.name as string,
        savedAt: (r.updated_at as Date).toISOString(),
        inputs: r.inputs as unknown,
      })),
    });
    return;
  }

  if (req.method === 'POST') {
    const body = readJsonBody(req);
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const inputs = body.inputs;
    if (!name) throw new AuthError(400, 'A model name is required.');
    if (!inputs || typeof inputs !== 'object') throw new AuthError(400, 'Model inputs are required.');

    const id =
      typeof body.id === 'string' && body.id
        ? body.id
        : `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

    const client = await db().connect();
    try {
      await client.query('BEGIN');

      // Upsert on (owner, name) so saving under an existing name overwrites that
      // model rather than accumulating duplicates, matching the local behaviour.
      const { rows } = await client.query(
        `INSERT INTO models (id, owner_oid, owner_email, name, inputs)
              VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (owner_oid, lower(name))
           DO UPDATE SET inputs = EXCLUDED.inputs, updated_at = now()
         RETURNING id, name, updated_at`,
        [id, principal.oid, principal.email, name, JSON.stringify(inputs)],
      );

      // The append-only record. Written inside the same transaction as the save,
      // so a stored model without its corresponding version cannot exist.
      await client.query(
        `INSERT INTO model_versions
           (model_id, model_name, owner_oid, owner_email, owner_name, app_version, inputs, results, checks)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [
          rows[0].id,
          name,
          principal.oid,
          principal.email,
          principal.name,
          typeof body.appVersion === 'string' ? body.appVersion : null,
          JSON.stringify(inputs),
          body.results === undefined ? null : JSON.stringify(body.results),
          body.checks === undefined ? null : JSON.stringify(body.checks),
        ],
      );

      await client.query('COMMIT');
      json(res, 200, {
        model: {
          id: rows[0].id as string,
          name: rows[0].name as string,
          savedAt: (rows[0].updated_at as Date).toISOString(),
        },
      });
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
    return;
  }

  methodNotAllowed(res, ['GET', 'POST']);
});
