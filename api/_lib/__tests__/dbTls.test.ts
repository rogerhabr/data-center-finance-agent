import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * WHAT THIS PINS, AND THE WARNING THAT LED TO IT.
 *
 * Production has logged this 24 times since 29 Sep 2026, across five routes, and nobody had
 * triaged it:
 *
 *   SECURITY WARNING: The SSL modes 'prefer', 'require', and 'verify-ca' are treated as aliases
 *   for 'verify-full'. In the next major version (pg-connection-string v3.0.0 and pg v9.0.0),
 *   these modes will adopt standard libpq semantics, which have weaker security guarantees.
 *
 * Read it carefully, because it is easy to read backwards. Today `sslmode=require` in the
 * connection string means verify-full: the certificate chain AND the hostname are checked. After
 * that major version it will mean libpq's `require`, which encrypts and verifies NOTHING - any
 * host that can answer on that address, with any certificate, is accepted. On a database holding
 * an append-only audit log, that is a silent downgrade from authenticated transport to encrypted
 * transport with an unauthenticated peer, delivered by a routine dependency bump.
 *
 * `db()` is already safe, which is why this is a test and not a fix: it passes `ssl` explicitly
 * rather than leaving TLS to the connection string, and an explicit option is not reinterpreted
 * by a parser upgrade. The warning fires at parse time; the pool is governed by the option.
 *
 * So what was missing was not safety but a guard on it. Nothing stated that `rejectUnauthorized`
 * is load-bearing, and it reads like boilerplate - the kind of line a refactor drops, or
 * "simplifies" to rely on the URL, re-introducing the downgrade with no test to notice. These
 * assertions make that a failing build.
 *
 * They check the pool's configuration, not a live handshake. A Pool opens no socket until it is
 * queried, so this runs anywhere with no database and no credentials - which is the point: a
 * security property worth asserting on every commit cannot need production to assert it.
 */
const NEON = 'postgres://user:secret@ep-example-123.eu-central-1.aws.neon.tech/neondb?sslmode=require';

async function poolFor(url: string): Promise<{ ssl?: unknown; max?: number }> {
  vi.resetModules();
  process.env.POSTGRES_URL = url;
  const { db } = await import('../db.js');
  return db() as unknown as { ssl?: unknown; max?: number };
}

describe('database transport', () => {
  const had = process.env.POSTGRES_URL;
  beforeEach(() => vi.resetModules());
  afterEach(() => {
    if (had === undefined) delete process.env.POSTGRES_URL;
    else process.env.POSTGRES_URL = had;
  });

  it('verifies the server certificate for a remote database, whatever the URL says', async () => {
    const pool = await poolFor(NEON);
    const ssl = (pool as unknown as { options: { ssl?: { rejectUnauthorized?: boolean } } }).options.ssl;
    expect(ssl, 'TLS must be configured in code, not left to sslmode in the URL').toBeTruthy();
    expect(
      ssl?.rejectUnauthorized,
      'rejectUnauthorized must stay true: false, or dropping it, accepts any certificate from any host that answers',
    ).toBe(true);
  });

  /*
   * The URL above says `sslmode=require`, which is exactly the mode the warning is about. If the
   * pool ever started taking its TLS from the string, this is the case that would catch it -
   * today the string's mode is overridden and the pool verifies regardless.
   */
  it('does not weaken when the URL asks for a mode that will later mean "do not verify"', async () => {
    for (const mode of ['require', 'prefer', 'verify-ca', 'no-verify']) {
      const pool = await poolFor(`${NEON.split('?')[0]}?sslmode=${mode}`);
      const ssl = (pool as unknown as { options: { ssl?: { rejectUnauthorized?: boolean } } }).options.ssl;
      expect(ssl?.rejectUnauthorized, `sslmode=${mode} must not disable verification`).toBe(true);
    }
  });

  /*
   * Local development is the deliberate exception - a developer Postgres has no certificate a
   * public CA would sign - and it is pinned too, so the exception cannot quietly widen from
   * "localhost" to "any host that is not production".
   */
  it('skips TLS only for localhost', async () => {
    const local = await poolFor('postgres://postgres:postgres@localhost:5432/dcfa');
    expect((local as unknown as { options: { ssl?: unknown } }).options.ssl).toBeUndefined();
  });

  it('refuses to build a pool with no URL at all, rather than guessing one', async () => {
    vi.resetModules();
    delete process.env.POSTGRES_URL;
    const { db } = await import('../db.js');
    expect(() => db()).toThrow(/POSTGRES_URL/);
  });
});
