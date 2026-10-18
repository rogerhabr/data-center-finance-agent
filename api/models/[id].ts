import type { VercelRequest, VercelResponse } from '@vercel/node';
import { AuthError, authenticate } from '../_lib/auth.js';
import { db, ensureSchema } from '../_lib/db.js';
import { accessToModel } from '../_lib/access.js';
import { handler, json, methodNotAllowed, readJsonBody } from '../_lib/http.js';
import { normaliseClient } from '../../src/knowledge/rules.js';

export default handler(async (req: VercelRequest, res: VercelResponse) => {
  const principal = await authenticate(req.headers.authorization);
  await ensureSchema();

  const id = typeof req.query.id === 'string' ? req.query.id : '';
  if (!id) throw new AuthError(400, 'A model id is required.');

  if (req.method === 'GET') {
    // Throws 404 unless the caller owns it or it is shared with them.
    const access = await accessToModel(principal, id);
    const { rows } = await db().query(
      `SELECT id, name, inputs, updated_at FROM models WHERE id = $1`,
      [id],
    );
    if (!rows.length) throw new AuthError(404, 'Not found.');
    json(res, 200, {
      model: {
        id: rows[0].id as string,
        name: rows[0].name as string,
        savedAt: (rows[0].updated_at as Date).toISOString(),
        inputs: rows[0].inputs as unknown,
        role: access.role,
        ownerEmail: access.ownerEmail,
        client: access.client,
      },
    });
    return;
  }

  if (req.method === 'DELETE') {
    // Deletes the user's workspace entry only. model_versions is append-only and
    // is deliberately untouched, so tidying up a workspace does not erase the
    // record of what was built.
    const { rowCount } = await db().query(
      `DELETE FROM models WHERE id = $1 AND owner_oid = $2`,
      [id, principal.oid],
    );
    if (!rowCount) throw new AuthError(404, 'Not found.');
    json(res, 200, { deleted: id });
    return;
  }

  if (req.method === 'PATCH') {
    /*
     * The client the case belongs to, which decides whose knowledge it may see. The owner
     * only: a collaborator who could re-tag a case could read another client's knowledge.
     * Empty clears it to unassigned.
     */
    const access = await accessToModel(principal, id);
    if (access.role !== 'owner') throw new AuthError(403, 'Only the owner can say which client a case belongs to.');
    const body = readJsonBody(req);
    if (typeof body.client !== 'string') throw new AuthError(400, 'client must be a string; empty to unassign.');
    const client = normaliseClient(body.client).slice(0, 120) || null;
    await db().query(`UPDATE models SET client = $2 WHERE id = $1 AND owner_oid = $3`, [id, client, principal.oid]);
    json(res, 200, { id, client });
    return;
  }

  methodNotAllowed(res, ['GET', 'PATCH', 'DELETE']);
});
