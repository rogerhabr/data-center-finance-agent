import {
  PublicClientApplication,
  InteractionRequiredAuthError,
  type AccountInfo,
} from '@azure/msal-browser';

/**
 * Entra ID sign-in for the SPA. Authorization code with PKCE, no client secret —
 * a secret shipped to a browser is not a secret. Tokens are held in session
 * storage so closing the tab ends the session, which is the behaviour a shared
 * or hot-desked machine needs.
 */

const CLIENT_ID = import.meta.env.VITE_ENTRA_CLIENT_ID ?? '';
const TENANT_ID = import.meta.env.VITE_ENTRA_TENANT_ID ?? '';
/** Scope exposed by the API app registration, e.g. api://<id>/Models.ReadWrite */
const API_SCOPE = import.meta.env.VITE_ENTRA_API_SCOPE ?? '';

/** True when the deployment is wired for sign-in at all. */
export const authConfigured = Boolean(CLIENT_ID && TENANT_ID && API_SCOPE);

let app: PublicClientApplication | null = null;
let ready: Promise<PublicClientApplication> | null = null;

export function msal(): Promise<PublicClientApplication> {
  if (!authConfigured) return Promise.reject(new Error('Sign-in is not configured.'));
  if (!ready) {
    app = new PublicClientApplication({
      auth: {
        clientId: CLIENT_ID,
        authority: `https://login.microsoftonline.com/${TENANT_ID}`,
        redirectUri: window.location.origin,
      },
      // Session storage: closing the tab ends the session, which is what a
      // shared or hot-desked machine needs. Single tenant authority means an
      // account from any other directory is refused before the API sees a token.
      cache: { cacheLocation: 'sessionStorage' },
    });
    ready = app.initialize().then(async () => {
      // A redirect back from Entra lands here; resolving it before anything else
      // stops the app rendering a signed-out state it is about to leave.
      await app!.handleRedirectPromise();
      return app!;
    });
  }
  return ready;
}

export async function currentAccount(): Promise<AccountInfo | null> {
  const client = await msal();
  return client.getAllAccounts()[0] ?? null;
}

export async function signIn(): Promise<void> {
  const client = await msal();
  await client.loginRedirect({ scopes: [API_SCOPE] });
}

export async function signOut(): Promise<void> {
  const client = await msal();
  const account = client.getAllAccounts()[0];
  await client.logoutRedirect(account ? { account } : {});
}

/**
 * A token for the API. Silent when possible; falls back to a redirect only when
 * Entra says interaction is genuinely required, so an expired token does not
 * throw the user out mid-edit for no reason.
 */
export async function apiToken(): Promise<string> {
  const client = await msal();
  const account = client.getAllAccounts()[0];
  if (!account) throw new Error('Not signed in.');
  try {
    const result = await client.acquireTokenSilent({ scopes: [API_SCOPE], account });
    return result.accessToken;
  } catch (error) {
    if (error instanceof InteractionRequiredAuthError) {
      await client.acquireTokenRedirect({ scopes: [API_SCOPE], account });
      throw new Error('Redirecting to sign in.');
    }
    throw error;
  }
}
