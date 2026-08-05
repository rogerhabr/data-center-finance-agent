import { useEffect, useState, type ReactNode } from 'react';
import { authConfigured, currentAccount, msal, signIn, signOut } from './msal';

interface Props {
  children: (identity: { email: string; name: string } | null) => ReactNode;
}

type State =
  | { status: 'checking' }
  | { status: 'signed-out' }
  | { status: 'signed-in'; email: string; name: string }
  | { status: 'error'; message: string };

/**
 * Gates the whole app behind Entra sign-in. When the build has no auth
 * configuration — a local dev run, or the offline single-file artifact — it
 * renders straight through, so the model stays usable without a tenant.
 */
export function AuthGate({ children }: Props) {
  const [state, setState] = useState<State>(
    authConfigured ? { status: 'checking' } : { status: 'signed-out' },
  );

  useEffect(() => {
    if (!authConfigured) return;
    let live = true;
    msal()
      .then(() => currentAccount())
      .then((account) => {
        if (!live) return;
        setState(
          account
            ? {
                status: 'signed-in',
                email: (account.username ?? '').toLowerCase(),
                name: account.name ?? account.username ?? '',
              }
            : { status: 'signed-out' },
        );
      })
      .catch((error: unknown) => {
        if (!live) return;
        setState({
          status: 'error',
          message: error instanceof Error ? error.message : 'Sign-in failed.',
        });
      });
    return () => {
      live = false;
    };
  }, []);

  if (!authConfigured) return <>{children(null)}</>;

  if (state.status === 'checking') {
    return (
      <div className="authScreen">
        <p>Checking your sign-in…</p>
      </div>
    );
  }

  if (state.status === 'signed-in') {
    return (
      <>
        <div className="authBar">
          <span>
            {state.name} · {state.email}
          </span>
          <button type="button" onClick={() => void signOut()}>
            Sign out
          </button>
        </div>
        {children({ email: state.email, name: state.name })}
      </>
    );
  }

  return (
    <div className="authScreen">
      <h1>data-center-finance-agent</h1>
      <p>Sign in with your Gulf Data Hub account to open the model.</p>
      {state.status === 'error' ? <p className="authError">{state.message}</p> : null}
      <button type="button" className="authButton" onClick={() => void signIn()}>
        Sign in with Microsoft
      </button>
    </div>
  );
}
