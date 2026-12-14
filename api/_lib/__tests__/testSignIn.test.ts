import { exportSPKI, generateKeyPair, SignJWT, type CryptoKey } from 'jose';
import { beforeAll, describe, expect, it } from 'vitest';
import { TEST_AUDIENCE, TEST_PRINCIPAL, testPrincipal } from '../testSignIn.js';

let privateKey: CryptoKey;
let otherKey: CryptoKey;
let preview: { VERCEL_ENV: string; CHAT_TEST_PUBLIC_KEY: string };

async function token(opts: { key?: CryptoKey; aud?: string; lifetime?: number; ageS?: number } = {}) {
  const now = Math.floor(Date.now() / 1000) - (opts.ageS ?? 0);
  return new SignJWT({})
    .setProtectedHeader({ alg: 'EdDSA' })
    .setAudience(opts.aud ?? TEST_AUDIENCE)
    .setIssuedAt(now)
    .setExpirationTime(now + (opts.lifetime ?? 900))
    .sign(opts.key ?? privateKey);
}

beforeAll(async () => {
  const pair = await generateKeyPair('EdDSA', { crv: 'Ed25519' });
  privateKey = pair.privateKey;
  otherKey = (await generateKeyPair('EdDSA', { crv: 'Ed25519' })).privateKey;
  preview = { VERCEL_ENV: 'preview', CHAT_TEST_PUBLIC_KEY: await exportSPKI(pair.publicKey) };
});

describe('preview-only test sign-in', () => {
  it('lets a token signed by the matching key in on a preview, as a non-admin test identity', async () => {
    const p = await testPrincipal(`Bearer test:${await token()}`, preview);
    expect(p).toEqual(TEST_PRINCIPAL);
    expect(p?.isAdmin).toBe(false);
  });

  it('accepts a public key stored with literal \\n line breaks', async () => {
    const flat = { ...preview, CHAT_TEST_PUBLIC_KEY: preview.CHAT_TEST_PUBLIC_KEY.replace(/\n/g, '\\n') };
    expect(await testPrincipal(`Bearer test:${await token()}`, flat)).toEqual(TEST_PRINCIPAL);
  });

  it('is closed on production and locally even with a valid token', async () => {
    const t = `Bearer test:${await token()}`;
    expect(await testPrincipal(t, { ...preview, VERCEL_ENV: 'production' })).toBeNull();
    expect(await testPrincipal(t, { ...preview, VERCEL_ENV: 'development' })).toBeNull();
    expect(await testPrincipal(t, { CHAT_TEST_PUBLIC_KEY: preview.CHAT_TEST_PUBLIC_KEY })).toBeNull();
  });

  it('is closed when no public key is configured', async () => {
    expect(await testPrincipal(`Bearer test:${await token()}`, { VERCEL_ENV: 'preview' })).toBeNull();
    expect(await testPrincipal(`Bearer test:${await token()}`, { VERCEL_ENV: 'preview', CHAT_TEST_PUBLIC_KEY: 'x' })).toBeNull();
  });

  it('refuses a token signed by another key, for another audience, expired, or too long-lived', async () => {
    expect(await testPrincipal(`Bearer test:${await token({ key: otherKey })}`, preview)).toBeNull();
    expect(await testPrincipal(`Bearer test:${await token({ aud: 'something-else' })}`, preview)).toBeNull();
    expect(await testPrincipal(`Bearer test:${await token({ ageS: 4000, lifetime: 900 })}`, preview)).toBeNull();
    expect(await testPrincipal(`Bearer test:${await token({ lifetime: 7200 })}`, preview)).toBeNull();
  });

  it('refuses a token without the test prefix, garbage, and a missing header', async () => {
    expect(await testPrincipal(`Bearer ${await token()}`, preview)).toBeNull();
    expect(await testPrincipal('Bearer test:not-a-jwt', preview)).toBeNull();
    expect(await testPrincipal(undefined, preview)).toBeNull();
  });
});
