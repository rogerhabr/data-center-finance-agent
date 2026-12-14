import { importSPKI, jwtVerify } from 'jose';
import type { Principal } from './auth.js';

/**
 * A sign-in for automated test runs of the case chat on a PREVIEW deployment only.
 *
 * Microsoft sign-in needs a person at a browser, so a scripted run of twelve questions in a
 * row cannot get a real token. This lets such a run in with a short-lived token signed by a
 * private key that never leaves the machine running the test. The deployment holds only the
 * matching PUBLIC key, so nothing stored in Vercel can be used to sign in.
 *
 * It is closed unless every one of these holds, and each is checked on every request:
 *  - VERCEL_ENV is exactly 'preview'. Production and local builds never accept it, whatever
 *    else is set, so a key copied to the wrong place still opens nothing live.
 *  - CHAT_TEST_PUBLIC_KEY holds an Ed25519 public key (SPKI PEM).
 *  - The header is `Bearer test:<jwt>`, the JWT is EdDSA-signed by that key, its audience
 *    is `case-chat-test`, and it lives at most MAX_LIFETIME_S from issue to expiry.
 * The caller only consults it for the chat actions; every other route still requires Entra.
 * The identity it grants is fixed, not an admin, and owns nothing but its own test chats.
 */

export const TEST_PREFIX = 'test:';
export const TEST_AUDIENCE = 'case-chat-test';
export const MAX_LIFETIME_S = 3_600;

export const TEST_PRINCIPAL: Principal = Object.freeze({
  oid: 'preview-chat-test',
  email: 'preview-chat-test@invalid',
  name: 'Preview chat test',
  isAdmin: false,
});

export interface TestSignInEnv {
  VERCEL_ENV?: string;
  CHAT_TEST_PUBLIC_KEY?: string;
}

/** Env values pasted into a dashboard often carry literal "\n" in place of line breaks. */
function pem(value: string): string {
  return value.includes('\\n') ? value.replace(/\\n/g, '\n') : value;
}

export async function testPrincipal(
  authorizationHeader: string | undefined,
  env: TestSignInEnv = process.env,
): Promise<Principal | null> {
  if (env.VERCEL_ENV !== 'preview') return null;
  const publicKey = env.CHAT_TEST_PUBLIC_KEY ?? '';
  if (!publicKey.includes('BEGIN PUBLIC KEY')) return null;
  const match = /^Bearer\s+(.+)$/i.exec((authorizationHeader ?? '').trim());
  if (!match || !match[1].startsWith(TEST_PREFIX)) return null;
  try {
    const key = await importSPKI(pem(publicKey), 'EdDSA');
    const { payload } = await jwtVerify(match[1].slice(TEST_PREFIX.length), key, {
      algorithms: ['EdDSA'],
      audience: TEST_AUDIENCE,
      requiredClaims: ['exp', 'iat'],
      clockTolerance: 30,
    });
    if ((payload.exp as number) - (payload.iat as number) > MAX_LIFETIME_S) return null;
    return TEST_PRINCIPAL;
  } catch {
    return null;
  }
}
