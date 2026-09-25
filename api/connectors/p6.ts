import type { VercelRequest, VercelResponse } from '@vercel/node';
import { authenticate } from '../_lib/auth.js';
import { handler, json } from '../_lib/http.js';

/**
 * Primavera P6 EPPM, read server-side.
 *
 * The credentials never reach the browser. A P6 service account can read every
 * project in an enterprise, so putting it in a bundle — or in localStorage, or
 * in a request the client composes — would hand every visitor the whole
 * portfolio. The browser asks this route, this route asks P6, and the only
 * thing that comes back is the reduced snapshot.
 *
 * Configured entirely by environment variable, because there is one P6 server
 * per company and a per-user secret store would be a vault to guard for no
 * gain:
 *
 *   P6_BASE_URL   https://p6.example.com/p6ws/restapi
 *   P6_USERNAME   a service account with read access to the projects wanted
 *   P6_PASSWORD
 *   P6_DATABASE   optional; the EPPM database id, when the server hosts more
 *                 than one. Defaults to 1, which is what single-database
 *                 installations use.
 *
 * With none of them set the route answers 501 and says which are missing, so
 * the section can show "not configured" rather than "failed".
 */

interface P6Config {
  baseUrl: string;
  username: string;
  password: string;
  database: string;
}

function configure(): { ok: true; config: P6Config } | { ok: false; missing: string[] } {
  const baseUrl = (process.env.P6_BASE_URL ?? '').replace(/\/+$/, '');
  const username = process.env.P6_USERNAME ?? '';
  const password = process.env.P6_PASSWORD ?? '';
  const missing = [
    !baseUrl && 'P6_BASE_URL',
    !username && 'P6_USERNAME',
    !password && 'P6_PASSWORD',
  ].filter((x): x is string => Boolean(x));
  if (missing.length > 0) return { ok: false, missing };
  return {
    ok: true,
    config: { baseUrl, username, password, database: process.env.P6_DATABASE ?? '1' },
  };
}

/** How long to wait on P6 before giving up. A large project is slow to serialise. */
const TIMEOUT_MS = 25_000;

async function p6Get(config: P6Config, path: string, params: Record<string, string>): Promise<unknown> {
  const url = new URL(`${config.baseUrl}${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      headers: {
        // EPPM accepts HTTP Basic against a service account. The database id
        // goes in its own header; without it a multi-database server answers
        // 400 rather than choosing one.
        Authorization: `Basic ${Buffer.from(`${config.username}:${config.password}`).toString('base64')}`,
        'x-p6-dbid': config.database,
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
    if (!response.ok) {
      const body = await response.text().catch(() => '');
      throw new ConnectorError(
        response.status === 401 || response.status === 403
          ? 'P6 rejected the service account. Check P6_USERNAME and P6_PASSWORD, and that the account can read this project.'
          : `P6 answered ${response.status}. ${body.slice(0, 200)}`,
        response.status === 401 || response.status === 403 ? 502 : 502,
      );
    }
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

class ConnectorError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

const asArray = (v: unknown): Array<Record<string, unknown>> =>
  Array.isArray(v) ? (v as Array<Record<string, unknown>>) : [];

/**
 * GET  /api/connectors/p6                 — configuration status
 * GET  /api/connectors/p6?list=1          — the projects the account can see
 * GET  /api/connectors/p6?project=<id>    — one project, as a raw payload the
 *                                           client maps with programmeFromP6
 */
export default handler(async (req: VercelRequest, res: VercelResponse) => {
  // Signed in first. This route reaches a system of record; it is not public
  // even though it holds no user data of its own.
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
      error: `Primavera P6 is not configured on this deployment. Missing: ${configured.missing.join(', ')}.`,
    });
    return;
  }
  const { config } = configured;

  const projectId = typeof req.query.project === 'string' ? req.query.project : '';
  const wantsList = req.query.list === '1' || !projectId;

  try {
    if (wantsList) {
      const projects = asArray(
        await p6Get(config, '/project', {
          Fields: 'ObjectId,Id,Name,Status,PlannedStartDate,PlannedFinishDate,ScheduledFinishDate,DataDate',
        }),
      );
      json(res, 200, {
        configured: true,
        projects: projects.map((p) => ({
          id: String(p.ObjectId ?? p.Id ?? ''),
          code: String(p.Id ?? ''),
          name: String(p.Name ?? ''),
          finish: String(p.ScheduledFinishDate ?? p.PlannedFinishDate ?? ''),
        })),
      });
      return;
    }

    // One project, its activities and its WBS. Fields are named explicitly:
    // asking P6 for everything on a 1,500-activity project returns megabytes of
    // resource assignments and user fields that are thrown away on arrival.
    const filter = `ProjectObjectId = ${Number(projectId) || 0}`;
    const [project, activities, wbs] = await Promise.all([
      p6Get(config, '/project', {
        Filter: `ObjectId = ${Number(projectId) || 0}`,
        Fields: 'ObjectId,Id,Name,PlannedStartDate,PlannedFinishDate,ScheduledFinishDate,DataDate',
      }),
      p6Get(config, '/activity', {
        Filter: filter,
        Fields:
          'ObjectId,Id,Name,Status,Type,TotalFloat,StartDate,FinishDate,PlannedFinishDate,EarlyFinishDate,ActualFinishDate,WBSObjectId,LongestPath',
      }),
      p6Get(config, '/wbs', { Filter: filter, Fields: 'ObjectId,Name,ParentObjectId,Code' }),
    ]);

    const rows = asArray(project);
    if (rows.length === 0) {
      json(res, 404, { error: 'P6 has no project with that id, or the account cannot see it.' });
      return;
    }

    json(res, 200, {
      configured: true,
      payload: {
        project: rows[0],
        activities: asArray(activities),
        wbs: asArray(wbs),
        serverVersion: 'EPPM REST',
        fetchedOn: new Date().toISOString().slice(0, 10),
      },
    });
  } catch (error) {
    if (error instanceof ConnectorError) {
      json(res, error.status, { configured: true, error: error.message });
      return;
    }
    // A timeout or a DNS failure. The message is useful and carries no secret.
    const message = error instanceof Error ? error.message : 'unknown error';
    console.error('[p6]', error);
    json(res, 502, {
      configured: true,
      error: `Could not reach P6 at the configured address: ${message}`,
    });
  }
});
