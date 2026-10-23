import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The client half of the corpus screen.
 *
 * One rule carries the whole design: a 404 from the server is not an error, it
 * is "there is nothing here for you". The server answers 404 to any caller who
 * is not on ADMIN_EMAILS, including a perfectly valid signed-in colleague, so if
 * the client reported that as a failure, every non-admin in the tenant would see
 * a red message about a screen they were never meant to know exists.
 *
 * The other rule is that a version loaded from here goes through the same
 * `hydrate` as any other load. A case saved by an older build predates fields the
 * engine now reads, and handing those straight to the model is what put a black
 * screen in front of someone once already.
 */

const token = vi.fn(async () => 'tok');
let configured = true;
vi.mock('../auth/msal', () => ({
  get authConfigured() {
    return configured;
  },
  apiToken: () => token(),
}));

const { whoAmI, listCorpus, openCorpusModel } = await import('../corpus.js');

interface Reply {
  status: number;
  body: unknown;
}
let reply: Reply | Error = { status: 200, body: {} };
const calls: Array<{ url: string; auth: string | undefined }> = [];

const fetchMock = vi.fn(async (url: string, init?: { headers?: Record<string, string> }) => {
  calls.push({ url, auth: init?.headers?.Authorization });
  if (reply instanceof Error) throw reply;
  return {
    ok: reply.status >= 200 && reply.status < 300,
    status: reply.status,
    json: async () => reply instanceof Error ? {} : reply.body,
  };
});
vi.stubGlobal('fetch', fetchMock);

beforeEach(() => {
  configured = true;
  calls.length = 0;
  token.mockClear();
  fetchMock.mockClear();
  reply = { status: 200, body: {} };
});

describe('a refusal is not an error', () => {
  /**
   * The one that matters. Anything other than a null error here puts a failure
   * message in front of a colleague who simply is not an admin.
   */
  it('reads a 404 from the list as an empty corpus with nothing to report', async () => {
    reply = { status: 404, body: { error: 'Not found.' } };
    expect(await listCorpus()).toEqual({ models: [], error: null });
  });

  /**
   * And the other side of it: a genuine fault must still surface. If every
   * status collapsed to silence, a misconfigured deployment would look exactly
   * like a tenant with no saved models.
   */
  it('still reports a server fault', async () => {
    reply = { status: 500, body: { error: 'Database unavailable.' } };
    const result = await listCorpus();
    expect(result.models).toEqual([]);
    expect(result.error).toBe('Database unavailable.');
  });

  it('reports a network failure rather than swallowing it', async () => {
    reply = new Error('Failed to fetch');
    const result = await listCorpus();
    expect(result.error).toBe('Failed to fetch');
  });

  it('says nothing at all when the build has no sign-in configured', async () => {
    configured = false;
    const result = await listCorpus();
    expect(result.models).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
    // A build without auth cannot have a corpus, and there is no admin to tell.
    expect(result.error).toBeNull();
  });
});

describe('who the server says you are', () => {
  it('passes the admin flag through as the server sent it', async () => {
    reply = { status: 200, body: { email: 'r@x.ae', name: 'R', admin: true } };
    expect(await whoAmI()).toEqual({ email: 'r@x.ae', name: 'R', admin: true });
  });

  it('returns null when it cannot say, rather than guessing', async () => {
    reply = { status: 401, body: {} };
    expect(await whoAmI()).toBeNull();
  });

  it('sends the bearer token', async () => {
    reply = { status: 200, body: { email: 'r@x.ae', name: 'R', admin: false } };
    await whoAmI();
    expect(calls[0].auth).toBe('Bearer tok');
  });
});

describe('opening a model from the corpus', () => {
  const saved = {
    modelId: 'm1',
    name: 'Kuwait DC',
    ownerEmail: 'a@x.ae',
    ownerName: 'A',
    savedAt: '2026-09-20T10:00:00.000Z',
    appVersion: '1.0.0',
    inputs: { technical: { projectName: 'Kuwait DC' } },
  };

  it('asks for the model by id, escaped', async () => {
    reply = { status: 200, body: saved };
    await openCorpusModel('a b/c');
    expect(calls[0].url).toBe('/api/admin/corpus?model=a%20b%2Fc');
  });

  /**
   * The load path a stale save depends on. `hydrate` fills fields added since
   * the version was written; without it a case from an older build reaches the
   * engine missing keys it now reads.
   */
  it('hydrates the inputs so an older save is complete', async () => {
    reply = { status: 200, body: saved };
    const result = await openCorpusModel('m1');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const { inputs } = result.version;
    // Only technical.projectName was saved; everything else has to be filled in.
    expect(inputs.technical.projectName).toBe('Kuwait DC');
    expect(inputs.finance).toBeDefined();
    expect(inputs.commercial).toBeDefined();
    expect(inputs.technical.itLoadMw).toBeTypeOf('number');
  });

  it('keeps the provenance of the copy — whose it was and when', async () => {
    reply = { status: 200, body: saved };
    const result = await openCorpusModel('m1');
    if (!result.ok) throw new Error('expected ok');
    expect(result.version.ownerEmail).toBe('a@x.ae');
    expect(result.version.savedAt).toBe('2026-09-20T10:00:00.000Z');
  });

  /**
   * Opening is the one place a refusal must be spoken aloud: the reader chose to
   * open this, so silence would look like a dead button.
   */
  it('reports a refusal when opening, unlike listing', async () => {
    reply = { status: 404, body: { error: 'No saved version of that model.' } };
    const result = await openCorpusModel('m1');
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toBe('No saved version of that model.');
  });
});
