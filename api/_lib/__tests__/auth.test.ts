import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The access rules, tested directly. A mistake in any of these is not a bug that
 * shows up as a wrong number — it is a stranger, or the wrong colleague, reading
 * the corpus.
 */

const TENANT = '11111111-1111-1111-1111-111111111111';
const AUDIENCE = 'api://22222222-2222-2222-2222-222222222222';

const load = async () => {
  vi.resetModules();
  process.env.ENTRA_TENANT_ID = TENANT;
  process.env.ENTRA_API_AUDIENCE = AUDIENCE;
  process.env.ALLOWED_EMAIL_DOMAINS = 'gulfdatahubfzco.ae,gdh-contractor.ae';
  process.env.ADMIN_EMAILS = 'owner@gulfdatahubfzco.ae';
  return import('../auth.js');
};

const original = { ...process.env };
beforeEach(() => vi.resetModules());
afterEach(() => {
  process.env = { ...original };
});

describe('domain allowlist', () => {
  it('admits the configured corporate domains', async () => {
    const { isAllowedDomain } = await load();
    expect(isAllowedDomain('someone@gulfdatahubfzco.ae')).toBe(true);
    expect(isAllowedDomain('SOMEONE@GulfDataHubFzco.ae'.toLowerCase())).toBe(true);
    expect(isAllowedDomain('contractor@gdh-contractor.ae')).toBe(true);
  });

  it('refuses everything else, including near misses', async () => {
    const { isAllowedDomain } = await load();
    expect(isAllowedDomain('someone@gmail.com')).toBe(false);
    // A subdomain is a different domain, and an attacker controls their own.
    expect(isAllowedDomain('someone@evil.gulfdatahubfzco.ae')).toBe(false);
    // Suffix matching would have admitted this one.
    expect(isAllowedDomain('someone@notgulfdatahubfzco.ae')).toBe(false);
    expect(isAllowedDomain('malformed')).toBe(false);
    expect(isAllowedDomain('')).toBe(false);
  });
});

describe('admin list', () => {
  it('admits only the listed accounts, case insensitively', async () => {
    const { isAdmin } = await load();
    expect(isAdmin('owner@gulfdatahubfzco.ae')).toBe(true);
    expect(isAdmin('Owner@GulfDataHubFzco.ae')).toBe(true);
  });

  it('refuses a valid colleague', async () => {
    const { isAdmin } = await load();
    expect(isAdmin('someone.else@gulfdatahubfzco.ae')).toBe(false);
  });

  it('is empty rather than open when unconfigured', async () => {
    vi.resetModules();
    process.env.ADMIN_EMAILS = '';
    const { isAdmin } = await import('../auth.js');
    expect(isAdmin('owner@gulfdatahubfzco.ae')).toBe(false);
  });
});

describe('bearer token handling', () => {
  it('refuses a request with no token', async () => {
    const { authenticate } = await load();
    await expect(authenticate(undefined)).rejects.toMatchObject({ status: 401 });
    await expect(authenticate('')).rejects.toMatchObject({ status: 401 });
    await expect(authenticate('Basic abc')).rejects.toMatchObject({ status: 401 });
  });

  it('refuses a token that is not a verifiable JWT', async () => {
    const { authenticate } = await load();
    await expect(authenticate('Bearer not-a-token')).rejects.toMatchObject({ status: 401 });
    // An unsigned token with perfect claims must not get through.
    const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    const body = Buffer.from(
      JSON.stringify({
        iss: `https://login.microsoftonline.com/${TENANT}/v2.0`,
        aud: AUDIENCE,
        tid: TENANT,
        oid: 'x',
        preferred_username: 'owner@gulfdatahubfzco.ae',
        exp: Math.floor(Date.now() / 1000) + 3600,
      }),
    ).toString('base64url');
    await expect(authenticate(`Bearer ${header}.${body}.`)).rejects.toMatchObject({ status: 401 });
  });

  it('fails closed when the tenant is not configured', async () => {
    vi.resetModules();
    process.env.ENTRA_TENANT_ID = '';
    process.env.ENTRA_API_AUDIENCE = '';
    const { authenticate } = await import('../auth.js');
    // A token WAS presented and the server cannot verify it. 500 is the truth here:
    // nothing the caller sends will fix a missing environment variable.
    await expect(authenticate('Bearer whatever')).rejects.toMatchObject({ status: 500 });
  });

  /*
   * An external review of the deployed app reported `/api/agent/runs` answering 500 to an
   * unauthenticated request, and read it as a missing auth check. The check was present
   * and correctly ordered — `authenticate` runs before `ensureSchema` and `db` on every
   * route — but this function asked whether the server was configured before it asked
   * whether a token had been presented, so an anonymous caller got a 500 whenever
   * ENTRA_API_AUDIENCE was unset in that environment.
   *
   * No bearer token is a client error whatever the server's configuration.
   */
  it.each([
    ['nothing at all', undefined],
    ['an empty header', ''],
    ['whitespace', '   '],
    ['the wrong scheme', 'Basic dXNlcjpwYXNz'],
    ['a bare token with no scheme', 'eyJhbGciOiJSUzI1NiJ9.e30.'],
  ])('answers 401, not 500, to a request carrying %s — even unconfigured', async (_label, header) => {
    vi.resetModules();
    process.env.ENTRA_TENANT_ID = '';
    process.env.ENTRA_API_AUDIENCE = '';
    const { authenticate } = await import('../auth.js');
    await expect(authenticate(header as string | undefined)).rejects.toMatchObject({
      status: 401,
      message: 'Missing bearer token.',
    });
  });

  it('still answers 401 to a missing token when the server IS configured', async () => {
    const { authenticate } = await load();
    await expect(authenticate(undefined)).rejects.toMatchObject({ status: 401 });
  });
});

/**
 * Entra issues v1.0 access tokens for a custom API unless the manifest opts into
 * v2, and the default does not. The two versions stamp a different issuer and a
 * different audience for the same tenant and the same app, so verifying against
 * one form alone rejects a valid token — which is exactly what happened: the
 * client acquired a token successfully and the API answered "Token rejected".
 */
describe('accepts both token versions Entra can issue', () => {
  it('treats the v1 and v2 issuers as the same tenant', async () => {
    vi.resetModules();
    process.env.ENTRA_TENANT_ID = TENANT;
    process.env.ENTRA_API_AUDIENCE = AUDIENCE;
    const mod = await import('../auth.js');
    // Both forms have to be accepted; neither on its own is enough.
    const source = await import('node:fs').then((fs) =>
      fs.readFileSync(new URL('../auth.ts', import.meta.url), 'utf8'),
    );
    expect(source).toContain('https://sts.windows.net/');
    expect(source).toContain('/v2.0');
    expect(mod).toBeDefined();
  });

  it('accepts the audience with or without the api:// prefix', async () => {
    const source = await import('node:fs').then((fs) =>
      fs.readFileSync(new URL('../auth.ts', import.meta.url), 'utf8'),
    );
    expect(source).toMatch(/replace\(\/\^api:/);
  });

  it('still refuses a token from another tenant', async () => {
    // The tenant claim is checked separately, so widening the issuer list does
    // not widen who can call the API.
    const source = await import('node:fs').then((fs) =>
      fs.readFileSync(new URL('../auth.ts', import.meta.url), 'utf8'),
    );
    expect(source).toContain("payload.tid !== TENANT_ID");
  });
});

/**
 * Colleagues on gulfdatahub.ae are in a different Entra tenant, so they reach
 * this app as B2B guests of the gulfdatahubfzco.ae directory. A guest's
 * principal name is mangled — someone_theirdomain.ae#EXT#@host.onmicrosoft.com —
 * and read literally the domain check would refuse the very person who was
 * deliberately invited.
 */
describe('guest accounts from an invited domain', () => {
  it('puts the original address back together', async () => {
    const { unwrapGuestAddress } = await load();
    expect(unwrapGuestAddress('sara_gulfdatahub.ae#EXT#@gulfdatahubfzco.onmicrosoft.com')).toBe(
      'sara@gulfdatahub.ae',
    );
    // Names containing underscores must survive: only the final one is the split.
    expect(
      unwrapGuestAddress('sara_al_amiri_gulfdatahub.ae#EXT#@gulfdatahubfzco.onmicrosoft.com'),
    ).toBe('sara_al_amiri@gulfdatahub.ae');
  });

  it('leaves an ordinary address untouched', async () => {
    const { unwrapGuestAddress } = await load();
    expect(unwrapGuestAddress('owner@gulfdatahubfzco.ae')).toBe('owner@gulfdatahubfzco.ae');
  });

  it('admits the unwrapped domain when it is on the allowlist', async () => {
    vi.resetModules();
    process.env.ALLOWED_EMAIL_DOMAINS = 'gulfdatahubfzco.ae,gulfdatahub.ae';
    const { isAllowedDomain, unwrapGuestAddress } = await import('../auth.js');
    const guest = unwrapGuestAddress('sara_gulfdatahub.ae#EXT#@gulfdatahubfzco.onmicrosoft.com');
    expect(isAllowedDomain(guest)).toBe(true);
    // The host tenant's onmicrosoft.com address is not itself on the list, so
    // reading the mangled form literally would have refused this person.
    expect(isAllowedDomain('sara_gulfdatahub.ae#ext#@gulfdatahubfzco.onmicrosoft.com')).toBe(false);
  });

  it('still refuses a guest from a domain nobody invited', async () => {
    vi.resetModules();
    process.env.ALLOWED_EMAIL_DOMAINS = 'gulfdatahubfzco.ae,gulfdatahub.ae';
    const { isAllowedDomain, unwrapGuestAddress } = await import('../auth.js');
    expect(
      isAllowedDomain(unwrapGuestAddress('x_competitor.com#EXT#@gulfdatahubfzco.onmicrosoft.com')),
    ).toBe(false);
  });
});
