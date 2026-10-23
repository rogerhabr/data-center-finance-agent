import { apiToken, authConfigured } from './auth/msal.js';
import { programmeFromP6, type P6Payload } from './pmo/p6Api.js';
import {
  commitmentsFromProcore,
  programmeFromProcore,
  type CommittedPosition,
  type ProcoreCommitment,
  type ProcoreTask,
} from './pmo/procore.js';
import type { ProgrammeSnapshot } from './pmo/programme.js';

/**
 * The browser side of the P6 and Procore connectors.
 *
 * Nothing here holds a credential. The server routes hold them, this module asks
 * the server, and what comes back is a payload mapped to the same
 * `ProgrammeSnapshot` a file import produces. The mapping runs here rather than
 * on the server so the two import paths share one implementation — the one the
 * tests cover.
 *
 * Split deliberately: the transport is three lines of `fetch`, and everything
 * that decides what the user is told is a pure function below it. A connector
 * that says "connected" when it is not, or "failed" when it is simply not
 * configured, is worse than no connector, so those decisions are tested rather
 * than trusted.
 */

export interface ConnectorProject {
  id: string;
  code: string;
  name: string;
  finish?: string;
}

/** What a connector section needs to render without guessing. */
export type ConnectorState =
  | { status: 'unavailable'; reason: string }
  | { status: 'unconfigured'; missing: string[]; reason: string }
  | { status: 'error'; reason: string }
  | { status: 'ready'; projects: ConnectorProject[] };

/** Sign-in gates the routes, so a build without it cannot reach either system. */
export const connectorsEnabled = authConfigured;

/** Why a build with no sign-in cannot reach either system. Said, not implied. */
export const DISABLED_REASON =
  'Sign-in is not configured on this build. Both connectors read through an authenticated route, ' +
  'so the credentials never reach the browser — which also means there is no route to reach ' +
  'without it. Import a .xer file above instead.';

interface Envelope {
  configured?: boolean;
  missing?: string[];
  error?: string;
  projects?: ConnectorProject[];
}

/* ------------------------------------------------------------ pure: decisions */

export type Interpreted<T> = { ok: true; body: T } | { ok: false; state: ConnectorState };

/**
 * An HTTP status and an envelope, turned into the state the UI shows.
 *
 * 501 is the deployment saying it holds no credentials for this system, which is
 * a configuration fact and not a failure — it reads differently, and it names
 * the variables to set rather than telling the user to try again.
 */
export function interpret<T extends Envelope>(status: number, body: T): Interpreted<T> {
  if (status === 501) {
    return {
      ok: false,
      state: {
        status: 'unconfigured',
        missing: body.missing ?? [],
        reason: body.error ?? 'Not configured on this deployment.',
      },
    };
  }
  if (status < 200 || status >= 300) {
    return {
      ok: false,
      state: { status: 'error', reason: body.error ?? `Request failed (${status}).` },
    };
  }
  return { ok: true, body };
}

/** The status line, as words rather than as a colour the component picks. */
export function describeConnector(
  state: ConnectorState | null,
  busy: boolean,
): { tone: 'idle' | 'busy' | 'ready' | 'unconfigured' | 'unavailable' | 'error'; headline: string; detail: string | null } {
  if (busy) return { tone: 'busy', headline: 'Connecting…', detail: null };
  if (state === null) return { tone: 'idle', headline: 'Not connected', detail: null };
  switch (state.status) {
    case 'ready': {
      const n = state.projects.length;
      return {
        tone: 'ready',
        headline: `Connected · ${n.toLocaleString('en-US')} ${n === 1 ? 'project' : 'projects'} visible`,
        // A connection that can see nothing is not a working connection, and
        // saying "connected" alone would let it read as one.
        detail:
          n === 0
            ? 'The account connected but can see no projects. Check that the service account has read access to the ones wanted.'
            : null,
      };
    }
    case 'unconfigured':
      return {
        tone: 'unconfigured',
        headline:
          state.missing.length > 0
            ? `Not configured — set ${state.missing.join(', ')}`
            : 'Not configured on this deployment',
        detail: state.reason,
      };
    case 'unavailable':
      return { tone: 'unavailable', headline: 'Not available on this build', detail: state.reason };
    case 'error':
      return { tone: 'error', headline: 'Could not connect', detail: state.reason };
  }
}

/* ------------------------------------------------------------- pure: payloads */

/** A P6 route body, reduced to the snapshot the PMO agent reads. */
export function p6ProgrammeFrom(
  body: { payload?: P6Payload },
): { ok: true; programme: ProgrammeSnapshot } | { ok: false; reason: string } {
  if (!body.payload) return { ok: false, reason: 'P6 returned no project data.' };
  const programme = programmeFromP6(body.payload);
  if (programme.activityCount === 0) {
    // An empty snapshot and a failed field mapping look identical from here, so
    // it is reported as a question rather than as an imported programme.
    return {
      ok: false,
      reason:
        'That project returned no activities. It may be empty, or filtered out by the service account’s access.',
    };
  }
  return { ok: true, programme };
}

export interface ProcoreImport {
  /** Null when the schedule tool is not licensed, not readable, or empty. */
  programme: ProgrammeSnapshot | null;
  /** Null when the financial tools are not licensed or readable. */
  committed: CommittedPosition | null;
  /** Whichever half did not arrive, so a partial import says what it is missing. */
  scheduleError: string | null;
  commitmentsError: string | null;
  /** One line covering both halves, including the one that failed. */
  summary: string;
}

export interface ProcoreBody {
  fetchedOn?: string;
  schedule?: ProcoreTask[] | null;
  scheduleError?: string | null;
  commitments?: ProcoreCommitment[] | null;
  commitmentsError?: string | null;
}

/**
 * A Procore route body, split into schedule and commitments.
 *
 * The two halves are tolerated separately: a company can license the financial
 * tools without the schedule, and losing both because one is unavailable would
 * throw away the half that worked. Both outcomes are reported — a partial import
 * that looks complete is worse than one that failed outright.
 */
export function procoreImportFrom(body: ProcoreBody, projectName: string): ProcoreImport {
  const fetchedOn = body.fetchedOn ?? new Date().toISOString().slice(0, 10);
  const tasks = body.schedule ?? [];
  const commitments = body.commitments ?? [];

  const programme = tasks.length > 0 ? programmeFromProcore({ projectName, tasks, fetchedOn }) : null;
  const committed =
    commitments.length > 0 ? commitmentsFromProcore({ projectName, commitments, fetchedOn }) : null;

  const count = (n: number, one: string, many: string): string =>
    `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
  const got = [
    programme ? count(programme.activityCount, 'schedule task', 'schedule tasks') : null,
    committed ? count(committed.contracts.length, 'commitment', 'commitments') : null,
  ].filter((x): x is string => Boolean(x));
  const lost = [
    body.scheduleError ? `Schedule unavailable: ${body.scheduleError}` : null,
    body.commitmentsError ? `Commitments unavailable: ${body.commitmentsError}` : null,
  ].filter((x): x is string => Boolean(x));

  return {
    programme,
    committed,
    scheduleError: body.scheduleError ?? null,
    commitmentsError: body.commitmentsError ?? null,
    summary: [
      got.length > 0 ? `Imported ${got.join(' and ')}.` : 'Nothing came back from this project.',
      ...lost,
    ].join(' '),
  };
}

/* ------------------------------------------------------------------ transport */

async function call<T extends Envelope>(path: string): Promise<Interpreted<T>> {
  if (!connectorsEnabled) {
    return { ok: false, state: { status: 'unavailable', reason: DISABLED_REASON } };
  }
  try {
    const token = await apiToken();
    const response = await fetch(path, { headers: { Authorization: `Bearer ${token}` } });
    const body = (await response.json().catch(() => ({}))) as T;
    return interpret(response.status, body);
  } catch (error) {
    return {
      ok: false,
      state: { status: 'error', reason: error instanceof Error ? error.message : 'Network error.' },
    };
  }
}

const reasonOf = (state: ConnectorState): string =>
  state.status === 'ready' ? 'No data returned.' : state.reason;

/** Whether P6 is reachable, and which projects the service account can see. */
export async function p6Status(): Promise<ConnectorState> {
  const result = await call('/api/connectors/p6?list=1');
  if (!result.ok) return result.state;
  return { status: 'ready', projects: result.body.projects ?? [] };
}

/** One P6 project, as a programme snapshot. */
export async function importFromP6(
  projectId: string,
): Promise<{ ok: true; programme: ProgrammeSnapshot } | { ok: false; reason: string }> {
  const result = await call<Envelope & { payload?: P6Payload }>(
    `/api/connectors/p6?project=${encodeURIComponent(projectId)}`,
  );
  if (!result.ok) return { ok: false, reason: reasonOf(result.state) };
  return p6ProgrammeFrom(result.body);
}

export async function procoreStatus(): Promise<ConnectorState> {
  const result = await call('/api/connectors/procore');
  if (!result.ok) return result.state;
  return { status: 'ready', projects: result.body.projects ?? [] };
}

/** A Procore project's schedule and commitments. */
export async function importFromProcore(
  projectId: string,
  projectName: string,
): Promise<{ ok: true; data: ProcoreImport } | { ok: false; reason: string }> {
  const result = await call<Envelope & ProcoreBody>(
    `/api/connectors/procore?project=${encodeURIComponent(projectId)}`,
  );
  if (!result.ok) return { ok: false, reason: reasonOf(result.state) };
  return { ok: true, data: procoreImportFrom(result.body, projectName) };
}
