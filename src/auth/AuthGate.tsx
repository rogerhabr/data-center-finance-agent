import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { authConfigured, currentAccount, msal, signIn, signOut } from './msal.js';

interface Props {
  children: (identity: { email: string; name: string } | null) => ReactNode;
}

/**
 * The signed-in bar, which publishes its own height to the document.
 *
 * It exists as a component rather than inline markup so it can own a hook: the bar is
 * rendered conditionally, and a measurement hook inside `AuthGate` would sit after an
 * early return.
 *
 * WHY IT MEASURES ITSELF. The voice assistant's corner mark is `position: fixed`, so it is laid out
 * against the viewport and cannot see this bar at all. At `top: 12px` with a 38px mark it
 * occupied y 12-50 and x 1386-1424, while "Sign out" sat at y 7-21 and x 1377-1420 — a
 * 34x9px overlap directly on the button, measured in a browser at 1440x900. The mark has
 * to start below the bar.
 *
 * The offset could have been a second constant holding the bar's height, which would then
 * be a copy of a number this element already knows and would drift the first time the
 * padding or the font changed. Publishing the measured height instead means there is one
 * source for it: this box. `--authbar-h` was read by that mark's corner style, which went with it.
 */
function AuthBar({ name, email }: { name: string; email: string }) {
  const ref = useRef<HTMLDivElement | null>(null);

  const publish = useCallback(() => {
    const height = ref.current?.getBoundingClientRect().height ?? 0;
    document.documentElement.style.setProperty('--authbar-h', `${Math.round(height)}px`);
  }, []);

  useEffect(() => {
    publish();
    document.documentElement.setAttribute('data-authbar', '');

    // ResizeObserver rather than a resize listener: the bar's height changes when the
    // email wraps at narrow widths, which no window event reports. Guarded because
    // jsdom-based tests and the offline artifact may not have it.
    const element = ref.current;
    let observer: ResizeObserver | null = null;
    if (element && typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(publish);
      observer.observe(element);
    }

    return () => {
      observer?.disconnect();
      document.documentElement.removeAttribute('data-authbar');
      document.documentElement.style.removeProperty('--authbar-h');
    };
  }, [publish]);

  return (
    <div className="authBar" ref={ref}>
      <span>
        {name} · {email}
      </span>
      <button type="button" onClick={() => void signOut()}>
        Sign out
      </button>
    </div>
  );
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
        <AuthBar name={state.name} email={state.email} />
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
