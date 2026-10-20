# Security headers, and why each directive is the shape it is

`vercel.json` carries the response headers. It is JSON, so it cannot carry the reasoning,
and a Content-Security-Policy with no stated derivation is one nobody will dare change.
This is that derivation.

Written after an external review of the deployed app reported no CSP. That was true.

## What the app actually loads

Measured from the build, not assumed — these are the facts every directive below rests on,
and the ones to re-check if a directive starts breaking something.

| Fact | Where |
|---|---|
| One module script, same origin, no inline `<script>` | `dist/index.html` |
| One stylesheet, same origin, no inline `<style>` element | `dist/index.html` |
| 9 React `style={{…}}` attributes | `src/**/*.tsx` |
| No external fonts, no font CDN | `index.html` has no `<link>` to one |
| Entra sign-in via `@azure/msal-browser` v5, single tenant | `src/auth/msal.ts` |
| `loginRedirect`, `acquireTokenSilent`, `acquireTokenPopup` | `src/auth/msal.ts` |
| Workbook download via `URL.createObjectURL` + `a[download]` | `src/stages/ExportStage.tsx` |
| No `new Worker`, no `eval`, no `wasm` | measured by grep over `src/` |

## The policy, directive by directive

```
default-src 'self';
base-uri 'self';
object-src 'none';
frame-ancestors 'none';
form-action 'self' https://login.microsoftonline.com;
script-src 'self';
style-src 'self' 'unsafe-inline';
img-src 'self' data:;
font-src 'self';
connect-src 'self' https://login.microsoftonline.com;
frame-src https://login.microsoftonline.com
```

- **`default-src 'self'`** — the floor. Everything not named below falls to it.
- **`base-uri 'self'`** — stops an injected `<base>` repointing every relative URL in the
  document, which would otherwise redirect the app's own API calls.
- **`object-src 'none'`** — no plugins, ever. Nothing here needs one.
- **`frame-ancestors 'none'`** — this app is never framed. It is the modern form of the
  `X-Frame-Options: DENY` beside it; both are sent because the older header is what some
  scanners still look for.
- **`form-action 'self' https://login.microsoftonline.com`** — Entra's redirect flow can
  POST the authorization response back. Without the Entra origin a sign-in can dead-end.
- **`script-src 'self'`** — no `'unsafe-inline'` and no `'unsafe-eval'`, because the build
  emits neither. This is the directive that actually stops injected script, so if a change
  ever seems to need `'unsafe-inline'` here, the change is what to question.
- **`style-src 'self' 'unsafe-inline'`** — the `'unsafe-inline'` is for the 9 React style
  attributes, which a style-attribute block would strip. It is a real weakening and the way
  to remove it is to move those 9 into the stylesheet, not to delete the directive.
- **`img-src 'self' data:`** — `favicon.svg` is same-origin; `data:` covers inline SVG and
  any small embedded image a chart adds later.
- **`font-src 'self'`** — deliberately narrow. Adding a font CDN means adding it here.
- **`connect-src 'self' https://login.microsoftonline.com`** — `'self'` for `/api/*`, and
  the Entra origin for MSAL's OIDC metadata and token exchange.
- **`frame-src https://login.microsoftonline.com`** — `acquireTokenSilent` renews a token in
  a hidden iframe against Entra. Omit this and silent renewal fails, which does not look
  like a CSP problem: the user is simply signed out sooner than they should be.

`blob:` is deliberately absent. The workbook download assigns a blob URL to an
`a[download]`, which is a download rather than a navigation or a fetch, so no directive
governs it — verified by downloading a workbook with the policy enforced.

## What was verified, and what was not

Verified in Chromium against `dist` served with this exact header: all 14 stages render,
**0 CSP violations and 0 console errors**, and the `.xlsx` download completes.

**Not verified: the Entra sign-in flow.** The sandbox this was written in cannot reach
`login.microsoftonline.com`, so `form-action`, `connect-src` and `frame-src` for that
origin are reasoned from MSAL's documented behaviour rather than exercised. They are
permissive directives — a missing one breaks sign-in, it does not weaken anything — so the
failure mode if they are wrong is visible immediately rather than silent.

If sign-in misbehaves after a deploy, do not delete the policy. Rename the header to
`Content-Security-Policy-Report-Only` in `vercel.json`, reproduce the sign-in, and read the
violation the browser console names: it will name the directive and the origin to add.

## Things this does not cover

- **No `report-uri` / `report-to`.** There is nowhere to send violations, so a policy that
  breaks something in a browser nobody is watching breaks it quietly. An endpoint that
  logs the report body would close that.
- **The API's own headers.** `api/_lib/http.ts` sets `Cache-Control: no-store` and
  `X-Content-Type-Options: nosniff` per response. A JSON API does not need a CSP, but it
  also sends no `Access-Control-Allow-Origin`, which is what keeps another origin's page
  from reading a signed-in response — checked, and the absence is deliberate. Do not add a
  wildcard there.
