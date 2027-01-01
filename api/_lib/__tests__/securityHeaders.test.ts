import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * The response headers the deployment sends, pinned.
 *
 * An external review of the deployed app reported no Content-Security-Policy, and asked
 * whether the `/api` routes send a wildcard `Access-Control-Allow-Origin`. The first was
 * true and is fixed; the second was not true and this is what keeps it that way. Both are
 * facts about a config file that nothing else in the suite reads, so without this they are
 * one careless edit from being untrue again, and neither would fail a test.
 *
 * See docs/security-headers.md for why each directive is the shape it is.
 */

const vercel = JSON.parse(readFileSync(new URL('../../../vercel.json', import.meta.url), 'utf8')) as {
  headers: Array<{ source: string; headers: Array<{ key: string; value: string }> }>;
};

const headersFor = (source: string): Map<string, string> => {
  const rule = vercel.headers.find((h) => h.source === source);
  if (!rule) throw new Error(`No header rule for ${source}`);
  return new Map(rule.headers.map((h) => [h.key.toLowerCase(), h.value]));
};

const all = headersFor('/(.*)');
const csp = all.get('content-security-policy') ?? '';

/** The policy as directive -> source list, so a test can ask about one directive. */
const directives = new Map(
  csp
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const [name, ...sources] = part.split(/\s+/);
      return [name.toLowerCase(), sources];
    }),
);

describe('the headers every response carries', () => {
  it('sends the four that were already there', () => {
    expect(all.get('x-content-type-options')).toBe('nosniff');
    expect(all.get('x-frame-options')).toBe('DENY');
    expect(all.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
    expect(all.get('strict-transport-security')).toContain('max-age=31536000');
  });

  it('sends a Content-Security-Policy at all', () => {
    expect(csp.length).toBeGreaterThan(0);
  });

  it('enforces rather than only reporting', () => {
    // A Report-Only header is a diagnostic, not a control. Switching to it is the
    // documented escape hatch if sign-in breaks, so this test is what makes that a
    // deliberate choice someone has to come here and make.
    const keys = [...all.keys()];
    expect(keys).toContain('content-security-policy');
    expect(keys).not.toContain('content-security-policy-report-only');
  });
});

describe('the policy closes the holes it exists to close', () => {
  /*
   * The directive that actually stops injected script. The build emits no inline script
   * and calls no `eval`, so neither escape is needed — and a policy carrying them would
   * pass a scanner looking for the header's presence while stopping almost nothing.
   */
  it('allows no inline script and no eval, only WebAssembly compiled from our own origin', () => {
    /*
     * 'wasm-unsafe-eval' admits WebAssembly.compile and nothing else: no eval(), no
     * Function(), no inline script. It is what lets the natural voice (Kokoro, in a worker)
     * run, with the runtime served from this deployment rather than a CDN.
     */
    expect(directives.get('script-src')).toEqual(["'self'", "'wasm-unsafe-eval'"]);
    expect(directives.get('worker-src')).toEqual(["'self'"]);
  });
  it('lets the speech model be fetched from its public repository, and nowhere else new', () => {
    const sources = directives.get('connect-src') ?? [];
    expect(sources).toEqual([
      "'self'",
      'https://login.microsoftonline.com',
      'https://huggingface.co',
      'https://*.huggingface.co',
      'https://*.hf.co',
    ]);
    expect(directives.get('media-src')).toEqual(["'self'", 'blob:', 'data:']);
  });

  it('has a floor, so an unnamed fetch destination is denied rather than open', () => {
    expect(directives.get('default-src')).toEqual(["'self'"]);
  });

  it.each([
    ['base-uri', "'self'"],
    ['object-src', "'none'"],
    ['frame-ancestors', "'none'"],
    ['font-src', "'self'"],
  ])('pins %s to %s', (name, expected) => {
    expect(directives.get(name)).toEqual([expected]);
  });

  /*
   * MSAL needs these three and nothing else off-origin. A missing one does not weaken the
   * policy, it breaks sign-in — `frame-src` most quietly of the three, because losing the
   * silent-renewal iframe just signs people out early.
   */
  it.each(['form-action', 'frame-src'])(
    'lets %s reach Entra, and only Entra',
    (name) => {
      const sources = directives.get(name) ?? [];
      expect(sources).toContain('https://login.microsoftonline.com');
      for (const source of sources) {
        expect(["'self'", 'https://login.microsoftonline.com']).toContain(source);
      }
    },
  );

  /*
   * The one weakening in the policy, pinned so it stays a known cost rather than becoming
   * a habit. It is there for 9 React style attributes; removing them removes the need.
   */
  it('weakens style-src and nothing else with unsafe-inline', () => {
    expect(directives.get('style-src')).toContain("'unsafe-inline'");
    for (const [name, sources] of directives) {
      if (name === 'style-src') continue;
      expect(sources, `${name} must not carry unsafe-inline`).not.toContain("'unsafe-inline'");
    }
  });

  it('carries no wildcard source anywhere', () => {
    for (const [name, sources] of directives) {
      expect(sources, `${name} must not be a wildcard`).not.toContain('*');
      expect(sources, `${name} must not allow all https`).not.toContain('https:');
    }
  });
});

describe('the API sends no cross-origin read permission', () => {
  /*
   * The review asked whether the `/api` routes send wildcard CORS. They send no CORS
   * header at all, which is what stops another origin's page reading a signed-in
   * response, and the absence is the control. A wildcard here would hand any site the
   * contents of someone's model.
   *
   * Asserted against the config and the handler, because "we never added one" is not a
   * guarantee — it is the state of the repository on the day somebody looked.
   */
  it('declares no Access-Control header in the deployment config', () => {
    const declared = vercel.headers.flatMap((rule) => rule.headers.map((h) => h.key.toLowerCase()));
    expect(declared.filter((k) => k.startsWith('access-control'))).toEqual([]);
  });

  it('sets none in the shared handler either', () => {
    const http = readFileSync(new URL('../http.ts', import.meta.url), 'utf8');
    expect(http).not.toMatch(/Access-Control-Allow-Origin/i);
    // What it does set, which is the part worth keeping.
    expect(http).toMatch(/Cache-Control.*no-store/);
  });
});
