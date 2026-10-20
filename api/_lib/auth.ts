import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose';

/**
 * Every request is authenticated against Microsoft Entra ID before it is allowed
 * anywhere near the store. Nothing here trusts a claim the client asserts about
 * itself: the token is verified against Entra's published signing keys, and the
 * tenant, audience and issuer are all checked, so a valid token minted for some
 * other application or some other tenant is rejected rather than accepted as a
 * stranger with a plausible email address.
 */

const TENANT_ID = process.env.ENTRA_TENANT_ID ?? '';
const API_AUDIENCE = process.env.ENTRA_API_AUDIENCE ?? '';

/** Domains permitted to sign in, comma separated. */
const ALLOWED_DOMAINS = (process.env.ALLOWED_EMAIL_DOMAINS ?? 'gulfdatahubfzco.ae')
  .split(',')
  .map((d) => d.trim().toLowerCase())
  .filter(Boolean);

/** Accounts allowed to read the corpus, comma separated. */
const ADMIN_EMAILS = (process.env.ADMIN_EMAILS ?? '')
  .split(',')
  .map((e) => e.trim().toLowerCase())
  .filter(Boolean);

export interface Principal {
  /** Entra object id — stable even if the person's email changes. */
  oid: string;
  email: string;
  name: string;
  isAdmin: boolean;
}

export class AuthError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Both issuer forms Entra uses for the same tenant. */
const ACCEPTED_ISSUERS = [
  `https://login.microsoftonline.com/${TENANT_ID}/v2.0`,
  `https://sts.windows.net/${TENANT_ID}/`,
];

/** `api://<id>` and the bare `<id>`, since the version decides which appears. */
const ACCEPTED_AUDIENCES = [API_AUDIENCE, API_AUDIENCE.replace(/^api:\/\//, '')].filter(Boolean);

// One JWKS client for the process, so warm invocations reuse the cached keys
// rather than fetching Entra's key set on every request.
let jwks: ReturnType<typeof createRemoteJWKSet> | null = null;
function keySet() {
  if (!TENANT_ID) throw new AuthError(500, 'ENTRA_TENANT_ID is not configured.');
  if (!jwks) {
    jwks = createRemoteJWKSet(
      new URL(`https://login.microsoftonline.com/${TENANT_ID}/discovery/v2.0/keys`),
    );
  }
  return jwks;
}

/**
 * A guest invited from another tenant signs in under a mangled principal name:
 * `someone_theirdomain.ae#EXT#@hosttenant.onmicrosoft.com`. Read literally, the
 * domain check sees the host tenant's onmicrosoft.com address and refuses a
 * colleague who was deliberately invited. This puts the original address back
 * together — everything before `#EXT#`, with the final underscore returned to an
 * `@` — so the allowlist tests the address the person actually has.
 */
export function unwrapGuestAddress(value: string): string {
  const marker = value.indexOf('#EXT#');
  if (marker < 0) return value;
  const external = value.slice(0, marker);
  const split = external.lastIndexOf('_');
  return split < 0 ? external : `${external.slice(0, split)}@${external.slice(split + 1)}`;
}

/** Entra puts the sign-in name in one of these, depending on account type. */
function emailFrom(payload: JWTPayload): string {
  // `email` first: on a guest it carries the real address, where
  // preferred_username carries the mangled one.
  const candidates = [payload.email, payload.preferred_username, payload.upn, payload.unique_name];
  for (const value of candidates) {
    if (typeof value !== 'string') continue;
    const address = unwrapGuestAddress(value).toLowerCase();
    if (address.includes('@')) return address;
  }
  throw new AuthError(403, 'The token carries no email claim.');
}

export function isAllowedDomain(email: string): boolean {
  const domain = email.split('@')[1]?.toLowerCase() ?? '';
  return ALLOWED_DOMAINS.includes(domain);
}

export function isAdmin(email: string): boolean {
  return ADMIN_EMAILS.includes(email.toLowerCase());
}

/**
 * Verifies the bearer token on a request and returns who is calling. Throws
 * AuthError with the status the caller should return; never returns a partially
 * trusted principal.
 */
export async function authenticate(authorizationHeader: string | undefined): Promise<Principal> {
  /*
   * The missing-token check comes first, before the configuration check.
   *
   * It used to be the other way round, and an external review of the deployed app
   * reported `/api/agent/runs` answering 500 to an unauthenticated request where it should
   * answer 401 — reading it, fairly, as a sloppy or missing auth check. The auth check was
   * neither missing nor out of order: `authenticate` runs before `ensureSchema` and `db`
   * on every route, so an anonymous caller never reaches the store. What it hit was this
   * function's own `ENTRA_API_AUDIENCE` guard, which fired before anyone asked whether a
   * token had been presented at all.
   *
   * A request with no bearer token is a client error whatever the server's configuration,
   * and answering 500 to it is wrong twice over: it tells the caller the fault is theirs
   * to retry, and it hides a missing environment variable behind a status that looks like
   * a crash. The 500 is kept for the case where it is the truth — a token WAS presented
   * and the server cannot verify it, which no client can fix.
   */
  const raw = (authorizationHeader ?? '').trim();
  const match = /^Bearer\s+(.+)$/i.exec(raw);
  if (!match) throw new AuthError(401, 'Missing bearer token.');

  if (!API_AUDIENCE) throw new AuthError(500, 'ENTRA_API_AUDIENCE is not configured.');

  let payload: JWTPayload;
  try {
    ({ payload } = await jwtVerify(match[1], keySet(), {
      // Entra issues v1.0 access tokens for a custom API unless the manifest
      // sets accessTokenAcceptedVersion to 2, and the default is not 2. A v1
      // token is signed by the same tenant but stamped
      // https://sts.windows.net/{tid}/ rather than the v2 issuer, so verifying
      // against the v2 form alone rejects a perfectly valid token. Both are
      // accepted; the tenant is checked separately below either way.
      issuer: ACCEPTED_ISSUERS,
      // Likewise the audience arrives as the Application ID URI on one version
      // and the bare client id on the other.
      audience: ACCEPTED_AUDIENCES,
      clockTolerance: 60,
    }));
  } catch {
    // Deliberately opaque: distinguishing "expired" from "wrong signature" for an
    // unauthenticated caller only helps someone probing the endpoint.
    throw new AuthError(401, 'Token rejected.');
  }

  // A token can be correctly signed by Entra and still belong to a different
  // tenant's directory. The audience check alone does not cover that.
  if (payload.tid !== TENANT_ID) throw new AuthError(403, 'Token is from another tenant.');

  const email = emailFrom(payload);
  if (!isAllowedDomain(email)) {
    throw new AuthError(403, 'This account is outside the permitted email domains.');
  }

  const oid = typeof payload.oid === 'string' ? payload.oid : (payload.sub ?? '');
  if (!oid) throw new AuthError(403, 'The token carries no subject.');

  return {
    oid,
    email,
    name: typeof payload.name === 'string' ? payload.name : email,
    isAdmin: isAdmin(email),
  };
}

/** Admin-only gate for the corpus endpoints. */
export async function authenticateAdmin(
  authorizationHeader: string | undefined,
): Promise<Principal> {
  const principal = await authenticate(authorizationHeader);
  // 404, not 403: an endpoint that answers "forbidden" confirms it exists.
  if (!principal.isAdmin) throw new AuthError(404, 'Not found.');
  return principal;
}
