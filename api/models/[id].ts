import type { VercelRequest, VercelResponse } from '@vercel/node';
import { AuthError, authenticate } from '../_lib/auth.js';
import { db, ensureSchema } from '../_lib/db.js';
import { accessToModel } from '../_lib/access.js';
import { handler, json, methodNotAllowed } from '../_lib/http.js';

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

  methodNotAllowed(res, ['GET', 'DELETE']);
});
