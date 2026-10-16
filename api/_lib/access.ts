import { AuthError, type Principal } from './auth.js';
import { db } from './db.js';

/**
 * Who may do what to a model.
 *
 * Defined once because it is checked from four endpoints, and an access rule
 * expressed in four places is an access rule that will eventually disagree with
 * itself. Ownership is by Entra object id; sharing is by email, because an
 * invitation is written before the invitee has ever signed in and their object
 * id does not exist until they do.
 */

export type ModelRole = 'owner' | 'collaborator';

export interface ModelAccess {
  role: ModelRole;
  ownerEmail: string;
  name: string;
  /** The client the case belongs to, for knowledge isolation; null when unassigned. */
  client: string | null;
}

/**
 * The caller's access to a model, or a 404. Deliberately 404 and not 403: an
 * endpoint that answers "forbidden" confirms the model exists, which is a fact
 * about someone else's work.
 */
export async function accessToModel(
  principal: Principal,
  modelId: string,
): Promise<ModelAccess> {
  const { rows } = await db().query(
    // A join rather than a correlated EXISTS: the same answer, in a form pg-mem runs too,
    // so the knowledge route's isolation tests exercise this real check instead of a mock.
    `SELECT m.owner_oid, m.owner_email, m.name, m.client, (s.model_id IS NOT NULL) AS shared
       FROM models m
       LEFT JOIN model_shares s ON s.model_id = m.id AND lower(s.invited_email) = lower($2)
      WHERE m.id = $1`,
    [modelId, principal.email],
  );
  const row = rows[0];
  if (!row) throw new AuthError(404, 'Not found.');

  if (row.owner_oid === principal.oid) {
    return { role: 'owner', ownerEmail: row.owner_email as string, name: row.name as string, client: (row.client as string | null) ?? null };
  }
  if (row.shared) {
    return {
      role: 'collaborator',
      ownerEmail: row.owner_email as string,
      name: row.name as string,
      client: (row.client as string | null) ?? null,
    };
  }
  throw new AuthError(404, 'Not found.');
}

/** Sharing and deleting a model belong to whoever owns it. */
export async function requireOwner(principal: Principal, modelId: string): Promise<ModelAccess> {
  const access = await accessToModel(principal, modelId);
  if (access.role !== 'owner') throw new AuthError(403, 'Only the owner can change sharing.');
  return access;
}
