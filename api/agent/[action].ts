import type { VercelRequest, VercelResponse } from '@vercel/node';
import { AuthError, authenticate } from '../_lib/auth.js';
import {
  cancel,
  createRun,
  decide,
  getRun,
  listRuns,
  queueSteer,
  readEntries,
  type RunMode,
} from '../_lib/agent/runStore.js';
import { db, ensureSchema } from '../_lib/db.js';
import { handler, json, methodNotAllowed, readJsonBody } from '../_lib/http.js';

/**
 * The agent's durable surface: create a run, read it, steer it, decide a gate,
 * stop it.
 *
 * One dynamic route because Vercel's Hobby plan deploys twelve functions and
 * this project sits on that ceiling — the same reason `api/cron/[job].ts` and
 * `api/connectors/[connector].ts` exist. Collapsing the two connectors into one
 * route is what freed the slot this uses.
 *
 * Every action is scoped to the caller's object id inside the query, never
 * checked afterwards, so there is no path that reads another person's run and
 * then decides not to return it.
 *
 * `step` is deliberately absent. The store can advance a run given a `Stepper`,
 * and that half is tested, but no stepper is deployed yet: the reasoning layer
 * and the `value_ref` rule that stops it emitting a numeral are the next two
 * pieces of work. An endpoint that advanced a run with no stepper would be a
 * button that looks like an agent and is not one.
 */
const MAX_GOAL = 2_000;
const MAX_STEER = 2_000;

export default handler(async (req: VercelRequest, res: VercelResponse) => {
  const principal = await authenticate(req.headers.authorization);
  await ensureSchema();
  const pool = db();
  const action = typeof req.query.action === 'string' ? req.query.action : '';

  if (action === 'runs') {
    if (req.method === 'GET') {
      json(res, 200, { runs: await listRuns(pool, principal.oid) });
      return;
    }
    if (req.method === 'POST') {
      const body = readJsonBody(req);
      const goal = typeof body.goal === 'string' ? body.goal.trim() : '';
      if (!goal) throw new AuthError(400, 'A goal is required.');
      if (goal.length > MAX_GOAL) throw new AuthError(400, 'Goal is too long.');

      // The mode is required, not defaulted. Which mode a run is in decides
      // what it may do without asking, so inferring it from silence is the one
      // place a default would be a safety decision taken on the user's behalf.
      const mode = body.mode;
      if (mode !== 'supervised' && mode !== 'autonomous') {
        throw new AuthError(400, 'Mode must be "supervised" or "autonomous".');
      }

      const run = await createRun(pool, {
        ownerOid: principal.oid,
        ownerEmail: principal.email,
        goal,
        mode: mode as RunMode,
        modelId: typeof body.modelId === 'string' ? body.modelId : null,
        scenario: body.scenario,
        stepBudget: typeof body.stepBudget === 'number' ? body.stepBudget : undefined,
        // Recorded so a run's numbers can be tied to the build that produced
        // them. Absent on a deployment that does not expose it, which is
        // unknown rather than "whatever is current now".
        engineRev: process.env.VERCEL_GIT_COMMIT_SHA ?? null,
      });
      json(res, 201, { run });
      return;
    }
    methodNotAllowed(res, ['GET', 'POST']);
    return;
  }

  // Everything below addresses one run.
  const runId = typeof req.query.run === 'string' ? req.query.run : '';
  if (!runId) throw new AuthError(400, 'A run id is required.');

  if (action === 'run' && req.method === 'GET') {
    const run = await getRun(pool, runId, principal.oid);
    if (!run) throw new AuthError(404, 'Run not found.');
    const after = Number(req.query.after ?? 0);
    const entries = await readEntries(pool, runId, Number.isFinite(after) ? after : 0);
    json(res, 200, { run, entries });
    return;
  }

  if (action === 'steer' && req.method === 'POST') {
    const run = await getRun(pool, runId, principal.oid);
    if (!run) throw new AuthError(404, 'Run not found.');
    const body = readJsonBody(req);
    const text = typeof body.text === 'string' ? body.text.trim() : '';
    if (!text) throw new AuthError(400, 'Steering text is required.');
    if (text.length > MAX_STEER) throw new AuthError(400, 'Steering text is too long.');
    await queueSteer(pool, runId, text);
    // "queued", not "applied". The next step reads it at its own boundary; the
    // agent is not interrupted mid-thought and the response must not imply it.
    json(res, 202, { queued: true, appliesFromStep: run.stepCount + 1 });
    return;
  }

  if (action === 'decide' && req.method === 'POST') {
    const body = readJsonBody(req);
    if (typeof body.approved !== 'boolean') {
      throw new AuthError(400, 'A decision requires approved: true or false.');
    }
    const note = typeof body.note === 'string' ? body.note : null;
    const run = await decide(pool, runId, principal.oid, body.approved, note, principal.email);
    if (!run) throw new AuthError(409, 'That run is not waiting on a decision.');
    json(res, 200, { run });
    return;
  }

  if (action === 'cancel' && req.method === 'POST') {
    const body = readJsonBody(req);
    const reason = typeof body.reason === 'string' && body.reason.trim()
      ? body.reason.trim()
      : 'Stopped by the owner.';
    const run = await cancel(pool, runId, principal.oid, reason);
    if (!run) throw new AuthError(409, 'That run has already finished.');
    json(res, 200, { run });
    return;
  }

  json(res, 404, { error: 'Not found.' });
});
