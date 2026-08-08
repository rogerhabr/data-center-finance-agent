import type { VercelRequest, VercelResponse } from '@vercel/node';
import { accessToModel } from '../../_lib/access.js';
import { lastEditByField } from '../../_lib/attribution.js';
import { AuthError, authenticate } from '../../_lib/auth.js';
import { db, ensureSchema } from '../../_lib/db.js';
import { handler, json, methodNotAllowed } from '../../_lib/http.js';

/** Who last changed each input on a model, and when. */
export default handler(async (req: VercelRequest, res: VercelResponse) => {
  const principal = await authenticate(req.headers.authorization);
  await ensureSchema();

  const id = typeof req.query.id === 'string' ? req.query.id : '';
  if (!id) throw new AuthError(400, 'A model id is required.');
  if (req.method !== 'GET') {
    methodNotAllowed(res, ['GET']);
    return;
  }

  await accessToModel(principal, id);

  // Ordered oldest first: attribution is a walk forward through the versions,
  // and the first one is the model's creation rather than an edit of anything.
  const { rows } = await db().query(
    `SELECT owner_email, owner_name, saved_at, inputs
       FROM model_versions WHERE model_id = $1 ORDER BY saved_at ASC`,
    [id],
  );

  json(res, 200, {
    edits: lastEditByField(rows as never),
    versions: rows.length,
  });
});
