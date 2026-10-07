import type { VercelRequest, VercelResponse } from '@vercel/node';
import { AuthError, authenticate } from '../_lib/auth.js';
import { db, ensureSchema } from '../_lib/db.js';
import { handler, json, methodNotAllowed, readJsonBody } from '../_lib/http.js';
import { isStoredResults, runIntegrity, type StoredInputs } from '../_lib/integrity.js';

/**
 * A user's own saved models. Every query is scoped by the caller's Entra object
 * id, so the only way to read someone else's work is to be them — the id is
 * never taken from the request.
 */
export default handler(async (req: VercelRequest, res: VercelResponse) => {
  const principal = await authenticate(req.headers.authorization);
  await ensureSchema();

  if (req.method === 'GET') {
    // Owned plus shared. Sharing is matched on email because an invitation is
    // written before the invitee has ever signed in.
    const { rows } = await db().query(
      `SELECT m.id, m.name, m.inputs, m.updated_at, m.owner_email,
              (m.owner_oid = $1) AS owned
         FROM models m
        WHERE m.owner_oid = $1
           OR EXISTS (
                SELECT 1 FROM model_shares s
                 WHERE s.model_id = m.id AND lower(s.invited_email) = lower($2)
              )
        ORDER BY m.updated_at DESC`,
      [principal.oid, principal.email],
    );
    json(res, 200, {
      models: rows.map((r) => ({
        id: r.id as string,
        name: r.name as string,
        savedAt: (r.updated_at as Date).toISOString(),
        inputs: r.inputs as unknown,
        role: r.owned ? 'owner' : 'collaborator',
        ownerEmail: r.owner_email as string,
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

    // A collaborator writes to the owner's model rather than forking a copy of
    // their own, so the upsert has to target the existing row. Without this the
    // ON CONFLICT (owner_oid, lower(name)) would miss and a second model would
    // appear under the collaborator's name.
    const existing = await db().query(
      `SELECT m.owner_oid, m.owner_email
         FROM models m
        WHERE m.id = $1
          AND (m.owner_oid = $2
               OR EXISTS (SELECT 1 FROM model_shares s
                           WHERE s.model_id = m.id
                             AND lower(s.invited_email) = lower($3)))`,
      [id, principal.oid, principal.email],
    );
    const ownerOid = (existing.rows[0]?.owner_oid as string) ?? principal.oid;
    const ownerEmail = (existing.rows[0]?.owner_email as string) ?? principal.email;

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
        [id, ownerOid, ownerEmail, name, JSON.stringify(inputs)],
      );

      // The integrity identities, on every save: free, deterministic, and the
      // only layer that catches a corrupted or stale result. Never blocks the
      // save — a case with a broken identity is still the user's work — but it
      // is recorded against the version and returned so the client can say so.
      const integrity = isStoredResults(body.results)
        ? runIntegrity(inputs as unknown as StoredInputs, body.results)
        : null;

      // The append-only record. Written inside the same transaction as the save,
      // so a stored model without its corresponding version cannot exist.
      await client.query(
        `INSERT INTO model_versions
           (model_id, model_name, owner_oid, owner_email, owner_name, app_version, inputs, results, checks, integrity)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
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
          integrity === null ? null : JSON.stringify(integrity),
        ],
      );

      await client.query('COMMIT');
      json(res, 200, {
        model: {
          id: rows[0].id as string,
          name: rows[0].name as string,
          savedAt: (rows[0].updated_at as Date).toISOString(),
        },
        integrity:
          integrity === null
            ? null
            : {
                fail: integrity.filter((c) => c.status === 'fail').map((c) => ({ id: c.id, label: c.label, detail: c.detail })),
                warn: integrity.filter((c) => c.status === 'warn').map((c) => ({ id: c.id, label: c.label, detail: c.detail })),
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
