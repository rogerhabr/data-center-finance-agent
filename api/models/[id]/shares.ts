import type { VercelRequest, VercelResponse } from '@vercel/node';
import { accessToModel, requireOwner } from '../../_lib/access.js';
import { AuthError, authenticate, isAllowedDomain } from '../../_lib/auth.js';
import { db, ensureSchema } from '../../_lib/db.js';
import { handler, json, methodNotAllowed, readJsonBody } from '../../_lib/http.js';

/**
 * Who a model is shared with.
 *
 * Anyone with access can see the list — knowing who else is in a model you are
 * working on is part of collaborating in it. Only the owner can change it.
 */
export default handler(async (req: VercelRequest, res: VercelResponse) => {
  const principal = await authenticate(req.headers.authorization);
  await ensureSchema();

  const id = typeof req.query.id === 'string' ? req.query.id : '';
  if (!id) throw new AuthError(400, 'A model id is required.');

  if (req.method === 'GET') {
    const access = await accessToModel(principal, id);
    const { rows } = await db().query(
      `SELECT invited_email, invited_by, invited_at
         FROM model_shares WHERE model_id = $1 ORDER BY invited_at`,
      [id],
    );
    json(res, 200, {
      role: access.role,
      ownerEmail: access.ownerEmail,
      shares: rows.map((r) => ({
        email: r.invited_email as string,
        invitedBy: r.invited_by as string,
        invitedAt: (r.invited_at as Date).toISOString(),
      })),
    });
    return;
  }

  if (req.method === 'POST') {
    await requireOwner(principal, id);
    const body = readJsonBody(req);
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (!email.includes('@')) throw new AuthError(400, 'A valid email address is required.');
    // The same perimeter as sign-in. Sharing outside the permitted domains would
    // create an invitation that can never be accepted, and quietly writing a row
    // that does nothing is worse than refusing it.
    if (!isAllowedDomain(email)) {
      throw new AuthError(400, 'That address is outside the permitted email domains.');
    }
    if (email === principal.email) {
      throw new AuthError(400, 'You already own this model.');
    }
    await db().query(
      `INSERT INTO model_shares (model_id, invited_email, invited_by)
            VALUES ($1, $2, $3)
       ON CONFLICT (model_id, invited_email) DO NOTHING`,
      [id, email, principal.email],
    );
    json(res, 200, { shared: email });
    return;
  }

  if (req.method === 'DELETE') {
    await requireOwner(principal, id);
    const email = typeof req.query.email === 'string' ? req.query.email.toLowerCase() : '';
    if (!email) throw new AuthError(400, 'An email address is required.');
    await db().query(
      `DELETE FROM model_shares WHERE model_id = $1 AND lower(invited_email) = $2`,
      [id, email],
    );
    json(res, 200, { revoked: email });
    return;
  }

  methodNotAllowed(res, ['GET', 'POST', 'DELETE']);
});
