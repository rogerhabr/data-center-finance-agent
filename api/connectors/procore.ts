import type { VercelRequest, VercelResponse } from '@vercel/node';
import { authenticate } from '../_lib/auth.js';
import { handler, json } from '../_lib/http.js';

/**
 * Procore, read server-side.
 *
 * Same reasoning as P6: the credentials stay on the server. Procore's client
 * credentials grant reaches every project a company has, and the access token
 * it mints is a bearer token — anything holding it is the application.
 *
 *   PROCORE_CLIENT_ID
 *   PROCORE_CLIENT_SECRET
 *   PROCORE_COMPANY_ID
 *   PROCORE_BASE_URL    optional; defaults to the US production host. Set it
 *                       for the EU or developer sandbox, which are different
 *                       hostnames rather than different paths.
 */

const DEFAULT_BASE = 'https://api.procore.com';

interface ProcoreConfig {
  baseUrl: string;
  clientId: string;
  clientSecret: string;
  companyId: string;
}

function configure(): { ok: true; config: ProcoreConfig } | { ok: false; missing: string[] } {
  const clientId = process.env.PROCORE_CLIENT_ID ?? '';
  const clientSecret = process.env.PROCORE_CLIENT_SECRET ?? '';
  const companyId = process.env.PROCORE_COMPANY_ID ?? '';
  const missing = [
    !clientId && 'PROCORE_CLIENT_ID',
    !clientSecret && 'PROCORE_CLIENT_SECRET',
    !companyId && 'PROCORE_COMPANY_ID',
  ].filter((x): x is string => Boolean(x));
  if (missing.length > 0) return { ok: false, missing };
  return {
    ok: true,
    config: {
      baseUrl: (process.env.PROCORE_BASE_URL ?? DEFAULT_BASE).replace(/\/+$/, ''),
      clientId,
      clientSecret,
      companyId,
    },
  };
}

class ConnectorError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/**
 * A client-credentials token.
 *
 * Held for the life of the warm function only. Procore's tokens last two hours
 * and a serverless instance rarely does, so caching beyond the process buys
 * nothing and a token in a database is a token to protect.
 */
let cached: { token: string; expires: number } | null = null;

async function token(config: ProcoreConfig): Promise<string> {
  if (cached && cached.expires > Date.now() + 60_000) return cached.token;

  const response = await fetch(`${config.baseUrl}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      grant_type: 'client_credentials',
      client_id: config.clientId,
      client_secret: config.clientSecret,
    }),
  });
  if (!response.ok) {
    throw new ConnectorError(
      response.status === 401
        ? 'Procore rejected the client credentials. Check PROCORE_CLIENT_ID and PROCORE_CLIENT_SECRET, and that the app is installed on the company.'
        : `Procore returned ${response.status} for the token request.`,
      502,
    );
  }
  const body = (await response.json()) as { access_token?: string; expires_in?: number };
  if (!body.access_token) throw new ConnectorError('Procore returned no access token.', 502);
  cached = {
    token: body.access_token,
    expires: Date.now() + (body.expires_in ?? 7200) * 1000,
  };
  return cached.token;
}

const TIMEOUT_MS = 25_000;

async function get(config: ProcoreConfig, path: string, params: Record<string, string> = {}): Promise<unknown> {
  const url = new URL(`${config.baseUrl}${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      headers: {
        Authorization: `Bearer ${await token(config)}`,
        // Required on every company-scoped call; without it Procore answers 403
        // with a message that does not say why.
        'Procore-Company-Id': config.companyId,
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
    if (!response.ok) {
      const body = await response.text().catch(() => '');
      throw new ConnectorError(`Procore answered ${response.status}. ${body.slice(0, 200)}`, 502);
    }
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

const asArray = (v: unknown): Array<Record<string, unknown>> =>
  Array.isArray(v) ? (v as Array<Record<string, unknown>>) : [];

/**
 * GET /api/connectors/procore                       — configuration status
 * GET /api/connectors/procore?list=1                — projects on the company
 * GET /api/connectors/procore?project=<id>          — schedule and commitments
 * GET /api/connectors/procore?project=<id>&only=... — one of the two
 */
export default handler(async (req: VercelRequest, res: VercelResponse) => {
  await authenticate(req.headers.authorization);

  if (req.method !== 'GET') {
    json(res, 405, { error: 'Method not allowed.' });
    return;
  }

  const configured = configure();
  if (!configured.ok) {
    json(res, 501, {
      configured: false,
      missing: configured.missing,
      error: `Procore is not configured on this deployment. Missing: ${configured.missing.join(', ')}.`,
    });
    return;
  }
  const { config } = configured;
  const projectId = typeof req.query.project === 'string' ? req.query.project : '';
  const only = typeof req.query.only === 'string' ? req.query.only : '';

  try {
    if (!projectId) {
      const projects = asArray(
        await get(config, '/rest/v1.0/projects', { company_id: config.companyId }),
      );
      json(res, 200, {
        configured: true,
        projects: projects.map((p) => ({
          id: String(p.id ?? ''),
          code: String(p.project_number ?? ''),
          name: String(p.name ?? ''),
        })),
      });
      return;
    }

    const wantSchedule = only !== 'commitments';
    const wantCommitments = only !== 'schedule';

    // Requested together and tolerated separately: a company can license the
    // financial tools without the schedule, or the other way round, and a 403
    // on one should not lose the other.
    const [schedule, commitments] = await Promise.all([
      wantSchedule
        ? get(config, `/rest/v1.0/projects/${encodeURIComponent(projectId)}/schedule/tasks`).catch(
            (e: unknown) => ({ __error: e instanceof Error ? e.message : 'failed' }),
          )
        : Promise.resolve(null),
      wantCommitments
        ? get(config, `/rest/v1.0/projects/${encodeURIComponent(projectId)}/commitments`).catch(
            (e: unknown) => ({ __error: e instanceof Error ? e.message : 'failed' }),
          )
        : Promise.resolve(null),
    ]);

    const errorOf = (v: unknown): string | null =>
      v && typeof v === 'object' && '__error' in v ? String((v as { __error: unknown }).__error) : null;

    json(res, 200, {
      configured: true,
      fetchedOn: new Date().toISOString().slice(0, 10),
      schedule: errorOf(schedule) ? null : asArray(schedule),
      scheduleError: errorOf(schedule),
      commitments: errorOf(commitments) ? null : asArray(commitments),
      commitmentsError: errorOf(commitments),
    });
  } catch (error) {
    if (error instanceof ConnectorError) {
      json(res, error.status, { configured: true, error: error.message });
      return;
    }
    const message = error instanceof Error ? error.message : 'unknown error';
    console.error('[procore]', error);
    json(res, 502, { configured: true, error: `Could not reach Procore: ${message}` });
  }
});
