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

## 3a. Delivery connectors — Primavera P6 and Procore (optional)

Both are optional. With none of these set the app runs exactly as before and the
two connector rows on **Delivery** say they are not configured and name the
variables they want; the `.xer` file import is unaffected.

Note what is **not** on this list: a `VITE_` prefix. A P6 service account can
read every project in an enterprise, and a Procore access token *is* the
application. Neither may reach the browser, so both connectors read through
`/api/connectors/*`, which requires a signed-in caller — meaning **the
connectors need section 1 configured**, even though the `.xer` import does not.

| Variable | Value |
| --- | --- |
| `P6_BASE_URL` | `https://p6.example.com/p6ws/restapi` |
| `P6_USERNAME` | a service account with read access to the projects wanted |
| `P6_PASSWORD` | its password |
| `P6_DATABASE` | EPPM database id; optional, defaults to `1` |
| `PROCORE_CLIENT_ID` | from the Procore developer portal app |
| `PROCORE_CLIENT_SECRET` | same |
| `PROCORE_COMPANY_ID` | the company the app is installed on |
| `PROCORE_BASE_URL` | optional; defaults to `https://api.procore.com`. Set it for the EU region or the developer sandbox, which are different hostnames |

```sh
npx vercel env add P6_BASE_URL production
npx vercel env add P6_USERNAME production
npx vercel env add P6_PASSWORD production
npx vercel env add PROCORE_CLIENT_ID production
npx vercel env add PROCORE_CLIENT_SECRET production
npx vercel env add PROCORE_COMPANY_ID production
```

The P6 service account should be **read-only** and scoped to the projects this
model needs. Nothing in this application writes to P6 or Procore; the routes
issue `GET` only.

Procore uses the OAuth 2.0 client credentials grant, so the app acts as itself
rather than as a user. Install it on the company in Procore's developer portal
before the first call, or the token request returns 401.

### When a first connection returns an empty programme

The P6 field names in `src/pmo/p6Api.ts` come from Oracle's published API
documentation and have not been run against a live server. They are read
tolerantly — every spelling the REST, SOAP and XER generations use — but if a
project imports with activities and no dates, the mapping missed. `rawFieldNames`
in that module reports the field names the server actually sent, which is what
tells an empty programme apart from a failed mapping. Add the real spelling to
the `pick(...)` call for that field; the tests in
`src/pmo/__tests__/connectors.test.ts` cover both the documented and the older
spellings and will catch a regression.

A Procore schedule carries no total float, so a snapshot built from one reports
`worstFloatDays: null` rather than `0`, and the PMO agent stays silent on
negative float instead of reporting a clean sheet. That is deliberate: a
programme with no float data is not a programme with no float problems.

---

## 3b. Live benchmarks (optional)

Every entered value is held against a reference figure. By default those come
from the tables compiled into the build (`src/engine/reference.ts`, stamped
`REFERENCE_CHECKED_ON`). With this section configured they are refreshed from
the bodies that publish them, and each gap then shows `LIVE` with the
publisher and the period the data describes.

**Nothing here is load-bearing.** No database, no key, no network, a source
having a bad afternoon — every one of them falls back to the bundled figure and
labels it as bundled. Seven failure modes are tested in a browser, and in all
seven the app renders every stage with no application errors. A benchmark
service that is down costs a label on a chip, never a model.

### Sources

| Source | Publishes | Needs | Verified |
| --- | --- | --- | --- |
| Ember, via Our World in Data | Grid carbon intensity for all 21 regions' countries | nothing | **yes — fetched live and parsed** |
| Eurostat `nrg_pc_205` | Industrial electricity price, Dublin and Frankfurt | nothing | parser only, against a recorded cube |
| US EIA Electric Power Monthly | Industrial electricity price, Northern Virginia | `EIA_API_KEY` | parser only, against a recorded response |

The Ember source needs no key and is the one that covers every region, so a
deployment gets live carbon intensity with no configuration at all. The two
price sources were written from published API documentation and have not been
run against their live endpoints — the sandbox this was built in denies
outbound traffic to everything but a short allowlist. Their first real call
reports what it actually received.

### Variables

| Variable | Value |
| --- | --- |
| `CRON_SECRET` | set by Vercel when a cron is configured; the scheduled refresh requires it |
| `EIA_API_KEY` | optional; free from eia.gov. Without it the US tariff stays bundled |
| `EUR_USD_RATE` | optional; defaults to 1.08. A currency assumption, so it is stated rather than buried |
| `BENCHMARK_REFRESH_SECRET` | optional alternative to `CRON_SECRET` for refreshing from outside Vercel |

`POSTGRES_URL` is already required by section 2; the same database holds the
cache.

### Refreshing

```sh
# scheduled: weekly, Mondays 04:17 UTC, configured in vercel.json
GET /api/cron/benchmarks      Authorization: Bearer $CRON_SECRET

# on demand, as an admin
POST /api/benchmarks
POST /api/benchmarks?source=ember-carbon-intensity

# what every source is doing, and every cached value
GET  /api/benchmarks
```

Weekly is deliberate: Ember publishes yearly, Eurostat twice a year and the EIA
monthly. Anything more frequent is load on somebody else's server for data that
has not changed. `GET /api/benchmarks` reports each source's last successful
run, so a publisher that has been quietly failing shows as a run of failures
rather than as a value that stopped moving.

### What a live figure may not do

A country measurement never displaces a local one that exists for a stated
reason. Abu Dhabi's grid carries Barakah and runs cleaner than the UAE average,
so the local figure stays the benchmark and the country figure is shown beside
it with the reason. That list is in `LOCAL_OVERRIDES` in
`src/engine/benchmark.ts`, deliberately short and deliberately explicit:
ignoring a live value needs a stated reason, every time.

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
