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
      system: {
        // Silent renewal runs in a hidden iframe against login.microsoftonline.com.
        // Browsers that block third-party cookies stall it, and the default 6s
        // gives up while the frame is still negotiating. Longer is cheap: the
        // popup fallback below is what actually rescues a genuine block.
        iframeBridgeTimeout: 12_000,
        popupBridgeTimeout: 12_000,
      },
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
    // Any silent failure falls back to interaction, not only a consent one.
    // Restricting this to InteractionRequiredAuthError left the commonest
    // failure of all unhandled: silent renewal runs in a hidden iframe, browsers
    // that block third-party cookies stall it, and MSAL reports that as a
    // BrowserAuthError "timed_out" — a different class, which fell through to a
    // throw. Whatever the reason silence failed, asking is the way out of it.
    //
    // A popup, never a redirect: a redirect navigates the whole page away
    // mid-save, so the local copy is written, the note says it saved, and the
    // POST never happens. Consent is a one-off; losing the user's work to
    // collect it is not.
    try {
      const result = await client.acquireTokenPopup({ scopes: [API_SCOPE], account });
      return result.accessToken;
    } catch (interactive) {
      const silent = describe(error).message;
      throw new Error(`${describe(interactive).message} (after silent failed: ${silent})`);
    }
  }
}

/**
 * A token if one can be had without asking, and null otherwise.
 *
 * `apiToken` above falls back to a POPUP when silent renewal fails, which is right for a save
 * the person is waiting on and wrong for anything happening in the background: a window
 * appearing mid-sentence because an audit append wanted a token is worse than the append not
 * happening. Everything that is fire-and-forget uses this one.
 *
 * Returns null for every reason - not signed in, not configured, renewal blocked, iframe
 * stalled - because to a background caller those are the same answer: no token, carry on.
 */
export async function silentApiToken(): Promise<string | null> {
  if (!authConfigured) return null;
  try {
    const client = await msal();
    const account = client.getAllAccounts()[0];
    if (!account) return null;
    const result = await client.acquireTokenSilent({ scopes: [API_SCOPE], account });
    return result.accessToken;
  } catch {
    return null;
  }
}

/** MSAL errors carry the useful part in a code; surface it rather than a stack. */
function describe(error: unknown): Error {
  const e = error as { errorCode?: string; errorMessage?: string; message?: string };
  const code = e?.errorCode ? `${e.errorCode}: ` : '';
  return new Error(`${code}${e?.errorMessage ?? e?.message ?? String(error)}`);
}

/**
 * What the sign-in and token chain is actually doing, for when a save reports a
 * failure nobody can act on. Every step is reported rather than thrown, so one
 * broken link does not hide the state of the others.
 */
export async function diagnose(): Promise<Array<{ step: string; ok: boolean; detail: string }>> {
  const out: Array<{ step: string; ok: boolean; detail: string }> = [];
  const add = (step: string, ok: boolean, detail: string) => out.push({ step, ok, detail });

  add('Sign-in configured', authConfigured,
    authConfigured
      ? `tenant ${TENANT_ID.slice(0, 8)}… · client ${CLIENT_ID.slice(0, 8)}…`
      : 'No Entra configuration in this build — the app runs local-only.');
  if (!authConfigured) return out;
  add('API scope requested', true, API_SCOPE);

  let client: Awaited<ReturnType<typeof msal>>;
  try {
    client = await msal();
  } catch (error) {
    add('MSAL initialised', false, describe(error).message);
    return out;
  }
  add('MSAL initialised', true, 'ready');

  const account = client.getAllAccounts()[0];
  add('Signed in', Boolean(account), account ? account.username : 'No account in this session.');
  if (!account) return out;

  let token = '';
  try {
    const silent = await client.acquireTokenSilent({ scopes: [API_SCOPE], account });
    token = silent.accessToken;
    add('Access token for the API', true, `acquired silently, ${token.length} chars`);
  } catch (error) {
    const code = (error as { errorCode?: string }).errorCode ?? '';
    const needsConsent = error instanceof InteractionRequiredAuthError;
    const timedOut = code.includes('timed_out') || code.includes('monitor_window');
    add(
      'Access token silently',
      false,
      needsConsent
        ? `Consent has not been given for this scope yet. ${describe(error).message}`
        : timedOut
          ? `${describe(error).message} — silent renewal runs in a hidden iframe and this browser is blocking the third-party cookies it needs. Falling back to a popup.`
          : describe(error).message,
    );
    // Silence failing is not the end of it; the app asks instead, so the
    // diagnostic has to try the same thing or it reports a failure the app
    // recovers from.
    try {
      const popup = await client.acquireTokenPopup({ scopes: [API_SCOPE], account });
      token = popup.accessToken;
      add('Access token via popup', true, `acquired, ${token.length} chars`);
    } catch (interactive) {
      add('Access token via popup', false,
        `${describe(interactive).message} — if the browser blocked the popup, allow popups for this site and run the check again.`);
      return out;
    }
  }

  // The claims the server verifies against. Read straight off the token this
  // browser already holds — nothing secret is revealed that the browser did not
  // already have, and guessing which issuer Entra stamped is what cost the last
  // two rounds.
  try {
    const [, body] = token.split('.');
    const claims = JSON.parse(atob(body.replace(/-/g, '+').replace(/_/g, '/'))) as Record<
      string,
      unknown
    >;
    add('Token issuer', true, String(claims.iss ?? '(none)'));
    add('Token audience', true, String(claims.aud ?? '(none)'));
    add('Token tenant', true, String(claims.tid ?? '(none)'));
  } catch {
    add('Token claims readable', false, 'Could not decode the token payload.');
  }

  try {
    const response = await fetch('/api/me', { headers: { Authorization: `Bearer ${token}` } });
    const body = await response.text();
    add(`API accepted the token (${response.status})`, response.ok, body.slice(0, 200));
  } catch (error) {
    add('API reachable', false, describe(error).message);
  }
  return out;
}
