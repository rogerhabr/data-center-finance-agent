import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { VercelRequest, VercelResponse } from '@vercel/node';

/**
 * Who may read the collaborator list.
 *
 * The rule changed: it used to be anyone with access to the model, and it is
 * now its owner. That is a disclosure boundary, so it is tested at the
 * endpoint rather than trusted to a comment — including the part that is easy
 * to get half right, which is that a collaborator must be told the list is
 * withheld rather than shown an empty one.
 */

const query = vi.fn();
const authenticate = vi.fn();
const accessToModel = vi.fn();
const requireOwner = vi.fn();

vi.mock('../../_lib/db.js', () => ({
  db: () => ({ query }),
  ensureSchema: async () => undefined,
}));
vi.mock('../../_lib/auth.js', async () => {
  const actual = await vi.importActual<typeof import('../../_lib/auth.js')>('../../_lib/auth.js');
  return { ...actual, authenticate: (...a: unknown[]) => authenticate(...a) };
});
vi.mock('../../_lib/access.js', () => ({
  accessToModel: (...a: unknown[]) => accessToModel(...a),
  requireOwner: (...a: unknown[]) => requireOwner(...a),
}));

const { default: shares } = await import('../[id]/shares.js');

const OWNER = { oid: 'oid-owner', email: 'owner@gulfdatahubfzco.ae', name: 'Owner' };
const GUEST = { oid: 'oid-guest', email: 'guest@gulfdatahubfzco.ae', name: 'Guest' };

function call(method: string, principal: typeof OWNER, extra: Partial<VercelRequest> = {}) {
  authenticate.mockResolvedValue(principal);
  const res = { status: 0, body: undefined as unknown, headers: {} as Record<string, string> };
  const fake = {
    status(code: number) { res.status = code; return this; },
    setHeader(k: string, v: string) { res.headers[k] = v; return this; },
    send(payload: string) { res.body = JSON.parse(payload); return this; },
  } as unknown as VercelResponse;
  const req = { method, query: { id: 'model-1' }, headers: {}, ...extra } as unknown as VercelRequest;
  return shares(req, fake).then(() => res);
}

beforeEach(() => {
  query.mockReset();
  authenticate.mockReset();
  accessToModel.mockReset();
  requireOwner.mockReset();
});

describe('reading the collaborator list', () => {
  it('gives the owner every invitee, with who added them and when', async () => {
    accessToModel.mockResolvedValue({ role: 'owner', ownerEmail: OWNER.email, name: 'Case' });
    query.mockResolvedValue({
      rows: [
        { invited_email: 'a@gulfdatahubfzco.ae', invited_by: OWNER.email, invited_at: new Date('2026-09-01') },
        { invited_email: 'b@gulfdatahubfzco.ae', invited_by: OWNER.email, invited_at: new Date('2026-09-02') },
      ],
    });

    const res = await call('GET', OWNER);
    const body = res.body as { shares: Array<{ email: string }>; sharesVisible: boolean };
    expect(res.status).toBe(200);
    expect(body.sharesVisible).toBe(true);
    expect(body.shares.map((s) => s.email)).toEqual(['a@gulfdatahubfzco.ae', 'b@gulfdatahubfzco.ae']);
  });

  /** The change. A collaborator can no longer enumerate the others. */
  it('gives a collaborator no invitees at all', async () => {
    accessToModel.mockResolvedValue({ role: 'collaborator', ownerEmail: OWNER.email, name: 'Case' });

    const res = await call('GET', GUEST);
    const body = res.body as { shares: unknown[]; sharesVisible: boolean; ownerEmail: string };
    expect(res.status).toBe(200);
    expect(body.shares).toEqual([]);
    expect(body.sharesVisible).toBe(false);
    // They are still told who owns it — that is who they got it from.
    expect(body.ownerEmail).toBe(OWNER.email);
  });

  /**
   * The disclosure that would survive a careless fix: returning an empty list
   * having already read the rows. The addresses must never leave the database.
   */
  it('never even queries for the list when the caller is not the owner', async () => {
    accessToModel.mockResolvedValue({ role: 'collaborator', ownerEmail: OWNER.email, name: 'Case' });
    await call('GET', GUEST);
    expect(query).not.toHaveBeenCalled();
  });

  /** Withheld and empty are different facts and must be distinguishable. */
  it('marks an owner’s genuinely empty list as visible', async () => {
    accessToModel.mockResolvedValue({ role: 'owner', ownerEmail: OWNER.email, name: 'Case' });
    query.mockResolvedValue({ rows: [] });
    const body = (await call('GET', OWNER)).body as { shares: unknown[]; sharesVisible: boolean };
    expect(body.shares).toEqual([]);
    expect(body.sharesVisible).toBe(true);
  });

  /**
   * Unchanged, and the reason it must stay unchanged: a 403 here would confirm
   * the model exists to somebody with no access to it.
   */
  it('still answers 404 to someone with no access', async () => {
    const { AuthError } = await import('../../_lib/auth.js');
    accessToModel.mockRejectedValue(new AuthError(404, 'Not found.'));
    const res = await call('GET', GUEST);
    expect(res.status).toBe(404);
    expect((res.body as { error: string }).error).toBe('Not found.');
  });
});

describe('changing the collaborator list is unchanged', () => {
  it('requires ownership to add', async () => {
    const { AuthError } = await import('../../_lib/auth.js');
    requireOwner.mockRejectedValue(new AuthError(403, 'Only the owner can change sharing.'));
    const res = await call('POST', GUEST, { body: { email: 'c@gulfdatahubfzco.ae' } });
    expect(res.status).toBe(403);
    expect(query).not.toHaveBeenCalled();
  });

  it('requires ownership to revoke', async () => {
    const { AuthError } = await import('../../_lib/auth.js');
    requireOwner.mockRejectedValue(new AuthError(403, 'Only the owner can change sharing.'));
    const res = await call('DELETE', GUEST, { query: { id: 'model-1', email: 'a@gulfdatahubfzco.ae' } });
    expect(res.status).toBe(403);
    expect(query).not.toHaveBeenCalled();
  });

  it('lets the owner add inside the permitted domains', async () => {
    requireOwner.mockResolvedValue({ role: 'owner', ownerEmail: OWNER.email, name: 'Case' });
    query.mockResolvedValue({ rows: [] });
    const res = await call('POST', OWNER, { body: { email: 'C@gulfdatahubfzco.ae' } });
    expect(res.status).toBe(200);
    expect((res.body as { shared: string }).shared).toBe('c@gulfdatahubfzco.ae');
  });
});
