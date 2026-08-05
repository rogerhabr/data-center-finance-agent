# Request to IT — two Entra app registrations

**Requested by:** Roger Habr, Chief of Data Center Delivery
**For:** an internal data-centre project-finance modelling tool, staff-only
**Tenant:** `c5d73668-483d-49f6-99dd-3693d4d50f71` (gulfdatahubfzco.ae)

Two app registrations are needed so the tool can use Entra ID sign-in instead of
its own accounts and passwords. Both are **single tenant**, so only
`@gulfdatahubfzco.ae` accounts can ever sign in. Neither needs a client secret,
and neither requests any Microsoft Graph permission — no mail, no files, no
directory data. The only permission involved is one the tool defines for itself.

---

## 1. `dcfa-api`

Entra admin centre → Applications → App registrations → **New registration**

| Setting | Value |
| --- | --- |
| Name | `dcfa-api` |
| Supported account types | **Accounts in this organizational directory only** (single tenant) |
| Redirect URI | *(none)* |

Then **Expose an API**:

1. **Add** the Application ID URI — accept the default `api://<client-id>`.
2. **Add a scope**:
   - Scope name: `Models.ReadWrite`
   - Who can consent: **Admins and users**
   - Admin consent display name: `Read and write your own models`
   - Admin consent description: `Allows the tool to read and write the signed-in user's own saved models.`
   - State: **Enabled**

**→ Send back the Application (client) ID from the Overview page.**

---

## 2. `dcfa-web`

**New registration** again.

| Setting | Value |
| --- | --- |
| Name | `dcfa-web` |
| Supported account types | **Accounts in this organizational directory only** (single tenant) |
| Platform | **Single-page application (SPA)** |
| Redirect URIs | `https://data-center-finance-agent.vercel.app`<br>`http://localhost:5173` |

SPA platform means authorization code flow with PKCE and **no client secret**,
which is the current Microsoft-recommended pattern for browser apps.

Then **API permissions**:

1. **Add a permission** → **My APIs** → `dcfa-api` → **Delegated** → `Models.ReadWrite`
2. **Grant admin consent for Gulf Data Hub**

Step 2 is what avoids every user seeing a consent prompt on first sign-in. It
grants access only to the scope defined in §1 — nothing in Microsoft 365.

**→ Send back the Application (client) ID from the Overview page.**

---

## What comes back

Two GUIDs:

```
dcfa-api  Application (client) ID = ........-....-....-....-............
dcfa-web  Application (client) ID = ........-....-....-....-............
```

That is everything. No secrets, no certificates, nothing confidential — client
ids are public values by design and are visible in the browser bundle anyway.

## Notes

- Additional redirect URIs can be added later in under a minute if the hosting
  domain changes; it does not invalidate anything or require a redeploy.
- Access is restricted twice over: Entra refuses accounts outside this directory,
  and the application separately checks the email domain on every API call.
- If registration is blocked by tenant policy, the requester needs the
  **Application Developer** role; the consent grant in §2 needs **Cloud
  Application Administrator** or higher.
