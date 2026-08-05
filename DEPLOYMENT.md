# Deployment — Vercel + Entra ID

The app is a Vite SPA plus Vercel serverless functions under `api/`. Sign-in is
Microsoft Entra ID (your existing M365 tenant), so colleagues use their
`@gulfdatahubfzco.ae` accounts and there is no second password to manage.

Everything below needs your tenant admin and your Vercel account. I cannot run
these steps for you — they require signing in as you, which I will not do.

---

## 0. Tenant

Gulf Data Hub's directory, confirmed from the public discovery document at
`https://login.microsoftonline.com/gulfdatahubfzco.ae/v2.0/.well-known/openid-configuration`:

```
TENANT_ID = c5d73668-483d-49f6-99dd-3693d4d50f71
```

The other two ids do not exist until the registrations below are created — they
are minted by the act of registering, not looked up.

---

## 1. Entra ID app registrations

Two registrations: one for the API (so tokens have an audience the server can
check), one for the SPA. In the Entra admin centre → **App registrations**.

### 1a. API registration

| Field | Value |
| --- | --- |
| Name | `dcfa-api` |
| Supported account types | **Single tenant** |
| Redirect URI | none |

Then **Expose an API**:

1. Set the Application ID URI to `api://<API_CLIENT_ID>` (accept the default).
2. **Add a scope**:
   - Scope name `Models.ReadWrite`
   - Who can consent: **Admins and users**
   - Admin consent display name: `Read and write your own models`

Record `<API_CLIENT_ID>`.

### 1b. SPA registration

| Field | Value |
| --- | --- |
| Name | `dcfa-web` |
| Supported account types | **Single tenant** |
| Platform | **Single-page application** |
| Redirect URI | `https://<your-domain>` and `http://localhost:5173` |

Then **API permissions** → Add a permission → My APIs → `dcfa-api` →
`Models.ReadWrite` → **Grant admin consent for Gulf Data Hub**.

Granting consent once at tenant level means no colleague sees a consent prompt.

Record `<SPA_CLIENT_ID>` and `<TENANT_ID>`.

---

## 2. Database

Vercel dashboard → **Storage** → **Create Database** → Postgres (Neon). Choose
the region closest to Dubai. Vercel injects `POSTGRES_URL` automatically.

The schema is created on first request by `ensureSchema()` — there is no
migration step to forget.

---

## 3. Vercel project

```bash
npx vercel link
npx vercel env add VITE_ENTRA_CLIENT_ID production
npx vercel env add VITE_ENTRA_TENANT_ID production
npx vercel env add VITE_ENTRA_API_SCOPE production
npx vercel env add ENTRA_TENANT_ID production
npx vercel env add ENTRA_API_AUDIENCE production
npx vercel env add ALLOWED_EMAIL_DOMAINS production
npx vercel env add ADMIN_EMAILS production
npx vercel deploy --prod
```

Values, using the ids recorded above:

| Variable | Value |
| --- | --- |
| `VITE_ENTRA_CLIENT_ID` | `<SPA_CLIENT_ID>` |
| `VITE_ENTRA_TENANT_ID` | `<TENANT_ID>` |
| `VITE_ENTRA_API_SCOPE` | `api://<API_CLIENT_ID>/Models.ReadWrite` |
| `ENTRA_TENANT_ID` | `<TENANT_ID>` |
| `ENTRA_API_AUDIENCE` | `api://<API_CLIENT_ID>` |
| `ALLOWED_EMAIL_DOMAINS` | `gulfdatahubfzco.ae` |
| `ADMIN_EMAILS` | `roger@gulfdatahubfzco.ae` |

**`VITE_` variables are compiled into the browser bundle.** Client ids belong
there and are public by design. Never put `POSTGRES_URL` or anything secret
behind a `VITE_` prefix.

---

## 4. Access model

| Caller | `/api/models` | `/api/admin/corpus` |
| --- | --- | --- |
| No token | 401 | 401 |
| Token from another tenant | 403 | 403 |
| Valid account outside `ALLOWED_EMAIL_DOMAINS` | 403 | 403 |
| Valid colleague | their own models only | **404** |
| Account in `ADMIN_EMAILS` | their own models | full corpus |

The corpus answers **404** rather than 403 to a non-admin, so probing it does
not confirm it exists.

Model queries are scoped by the caller's Entra object id taken from the verified
token, never from the request body — one colleague cannot read another's models
by guessing an id.

---

## 5. The corpus

Every save writes an immutable row to `model_versions`, inside the same
transaction as the save itself, so a stored model without its version record
cannot exist. Deleting a model from the workspace does **not** delete its
versions.

Each row holds: full inputs, computed results, check verdicts, model name, user
email, user display name, app version, timestamp.

Read it with your own account:

```bash
# newest 5000 versions as JSONL, one object per line
curl -H "Authorization: Bearer $TOKEN" \
  "https://<your-domain>/api/admin/corpus?format=jsonl" > corpus.jsonl

# a browsable directory tree: corpus/<email>/<model>/<timestamp>.json
curl -H "Authorization: Bearer $TOKEN" \
  "https://<your-domain>/api/admin/corpus?format=tree" -o corpus.zip

# who is using it, and how much — no model contents
curl -H "Authorization: Bearer $TOKEN" \
  "https://<your-domain>/api/admin/corpus?format=stats"

# everything since a date, for an incremental training pull
curl -H "Authorization: Bearer $TOKEN" \
  "https://<your-domain>/api/admin/corpus?since=2026-08-01T00:00:00Z"
```

To get `$TOKEN`, sign in to the app and read the access token from session
storage in devtools, or use `az account get-access-token --resource api://<API_CLIENT_ID>`.

Nothing in the shipped UI references the corpus, and `/api/me` deliberately does
not return an `isAdmin` flag, so the client cannot reveal that the surface
exists.

---

## 6. Local development

```bash
cp .env.example .env
npm run dev
```

With `VITE_ENTRA_*` unset the `AuthGate` renders straight through and the app
runs signed-out against `localStorage` only — the offline single-file artifact
build keeps working the same way.

To exercise the API locally you need `vercel dev` and a `POSTGRES_URL`:

```bash
npx vercel dev
```
