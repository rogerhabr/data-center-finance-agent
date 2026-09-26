import type { VercelRequest, VercelResponse } from '@vercel/node';
import { accessToModel, requireOwner } from '../../_lib/access.js';
import { AuthError, authenticate, isAllowedDomain } from '../../_lib/auth.js';
import { db, ensureSchema } from '../../_lib/db.js';
import { handler, json, methodNotAllowed, readJsonBody } from '../../_lib/http.js';

/**
 * Who a model is shared with.
 *
 * **The list belongs to the owner.** Reading it, not only changing it: a
 * collaborator learns that they have access and who owns the model, and nothing
 * about who else was invited. On a live deal the invitee list is itself
 * commercially sensitive — one counterparty being able to enumerate the others
 * you are talking to is a disclosure nobody agreed to — and the convenience of
 * seeing your fellow collaborators does not pay for it.
 *
 * A collaborator is still told the list exists and is withheld, rather than
 * being shown an empty one. "Not shared with anyone yet" would be a false
 * statement made to somebody who is themselves a share.
 */
export default handler(async (req: VercelRequest, res: VercelResponse) => {
  const principal = await authenticate(req.headers.authorization);
  await ensureSchema();

  const id = typeof req.query.id === 'string' ? req.query.id : '';
  if (!id) throw new AuthError(400, 'A model id is required.');

  if (req.method === 'GET') {
    // Still resolved for everyone with access: a caller who is neither owner nor
    // collaborator must get the same 404 as before, because answering anything
    // else confirms the model exists.
    const access = await accessToModel(principal, id);

    if (access.role !== 'owner') {
      json(res, 200, {
        role: access.role,
        ownerEmail: access.ownerEmail,
        shares: [],
        // Says the list is withheld rather than empty. The client shows the
        // difference; conflating them would tell a collaborator that a model
        // they are demonstrably on is shared with nobody.
        sharesVisible: false,
      });
      return;
    }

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
      sharesVisible: true,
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
