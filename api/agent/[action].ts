import type { VercelRequest, VercelResponse } from '@vercel/node';
import { AuthError, authenticate } from '../_lib/auth.js';
import { accessToModel } from '../_lib/access.js';
import { db, ensureSchema } from '../_lib/db.js';
import { handler, json, methodNotAllowed, readJsonBody } from '../_lib/http.js';
import type { RunMode } from '../_lib/agent/runStore.js';
import type { OutstandingQuestion } from '../_lib/agent/converse.js';
import type { ExtractDocument, ExtractField } from '../_lib/agent/extract.js';
import { MODEL_KEY_ENV, modelKeyFromEnv } from '../_lib/modelKey.js';


/*
 * NOTHING THIS FUNCTION ALONE NEEDS IS LOADED BEFORE IT IS ASKED FOR.
 *
 * Kept because it is right on its own — an action that reads a run should not pay to load
 * the agent, the document reader and the knowledge base to do it — and not because it fixes
 * anything. It was introduced as a fix and it was not one.
 *
 * Every action here answered FUNCTION_INVOCATION_FAILED for two days. Deferring these
 * imports appeared to cure it, and what it actually did was move the failure behind the
 * authentication check, where an unauthenticated request could no longer see it: the route
 * returned 401 and looked healthy, and the first caller to get past auth would have hit the
 * same error at the first dynamic import. Nothing had been fixed; the symptom had been made
 * harder to reach.
 *
 * The cause was `ERR_MODULE_NOT_FOUND` on extensionless relative imports inside `src/`,
 * which the serverless runtime cannot resolve and every local toolchain can. It is recorded
 * in `src/__tests__/nodeEsm.test.ts`, which holds the rule that prevents it.
 *
 * Two things are worth keeping from how long that took. A failure at module scope cannot
 * say why, so twelve deployments of bisecting module scope bought one bit each and pointed
 * twice at modules that turned out to be innocent; what found it in a single deployment was
 * a handler that imported each module in a `try` and returned the error. And a route that
 * answers 401 has not been shown to work — only to refuse.
 */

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
 * `step` advances a run by exactly one turn and returns. It is called again and
 * again — by the browser while someone watches, by a tick when nobody does —
 * because the function ceiling is sixty seconds and a whole run is not. Each
 * call reloads the session from the database, because the next one will usually
 * run in a different container and nothing in memory survives.
 *
 * Absent an API key it is a 501 and says so. A finance tool that silently
 * degrades is worse than one that admits a missing dependency.
 */
const MAX_GOAL = 2_000;
const MAX_STEER = 2_000;
const MAX_SAID = 1_000;
/** Turns of the brief carried back to the model. Enough to keep a thread, not a session. */
const MAX_TRANSCRIPT = 40;
/** Enough for the whole metric registry, bounded so a caller cannot send a prompt. */
const MAX_CITABLE = 64;

/** The outstanding interview question, or null. Validated rather than trusted. */
function parseQuestion(raw: unknown): OutstandingQuestion | null {
  if (!raw || typeof raw !== 'object') return null;
  const q = raw as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  const id = str(q.id);
  const ask = str(q.ask);
  const unit = str(q.unit);
  const name = str(q.name);
  return id && ask && unit && name ? { id, ask, unit, name } : null;
}

/** The largest document accepted, base64 characters: under the route's body ceiling with room for the fields. */
const MAX_DOCUMENT_BASE64 = 1_800_000; // ~1.35 MB of PDF, under MAX_BODY_BYTES with the fields beside it
const MAX_FIELDS = 40;

function parseDocument(raw: unknown): ExtractDocument | null {
  if (!raw || typeof raw !== 'object') return null;
  const d = raw as Record<string, unknown>;
  const name = typeof d.name === 'string' ? d.name.trim().slice(0, 200) : '';
  const mediaType = (['application/pdf', 'text/plain', 'image/png', 'image/jpeg', 'image/webp'] as const).find((m) => m === d.mediaType) ?? null;
  const base64 = typeof d.base64 === 'string' ? d.base64.replace(/\s+/g, '') : '';
  if (!name || !mediaType || !base64) return null;
  if (base64.length > MAX_DOCUMENT_BASE64) throw new AuthError(413, 'That document is too large to read here; split it or send the pages that matter.');
  return { name, mediaType, base64 };
}

function parseFields(raw: unknown): ExtractField[] {
  if (!Array.isArray(raw)) return [];
  const out: ExtractField[] = [];
  for (const item of raw.slice(0, MAX_FIELDS)) {
    if (!item || typeof item !== 'object') continue;
    const f = item as Record<string, unknown>;
    if (typeof f.path !== 'string' || !/^[a-z]+\.[A-Za-z0-9]+$/.test(f.path)) continue;
    out.push({
      path: f.path,
      label: typeof f.label === 'string' ? f.label.slice(0, 120) : f.path,
      unit: typeof f.unit === 'string' ? f.unit.slice(0, 40) : '',
      hint: typeof f.hint === 'string' ? f.hint.slice(0, 300) : '',
    });
  }
  return out;
}

export default handler(async (req: VercelRequest, res: VercelResponse) => {
  /*
   * The knowledge base rides on this function rather than taking a thirteenth (see
   * api/_lib/knowledge/route.ts). Handed over before anything here runs, so it does its
   * own authentication and its own errors exactly as it would on a route of its own.
   */
  const asked = typeof req.query.action === 'string' ? req.query.action : '';
  if (asked.startsWith('knowledge-')) {
    req.query.action = asked.slice('knowledge-'.length);
    const { knowledgeRoute } = await import('../_lib/knowledge/route.js');
    await knowledgeRoute(req, res);
    return;
  }
  const principal = await authenticate(req.headers.authorization);
  await ensureSchema();
  const pool = db();
  const action = typeof req.query.action === 'string' ? req.query.action : '';

  if (action === 'runs') {
    if (req.method === 'GET') {
      const { listRuns } = await import('../_lib/agent/runStore.js');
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

      /*
       * A run tied to a case may draw on that case's client's knowledge, so the caller must
       * be able to open the case. Unchecked, naming another client's case id here would
       * have been a way to read that client's knowledge through Rodge.
       */
      const modelId = typeof body.modelId === 'string' && body.modelId ? body.modelId : null;
      if (modelId) await accessToModel(principal, modelId);
      const { createRun } = await import('../_lib/agent/runStore.js');
      const run = await createRun(pool, {
        ownerOid: principal.oid,
        ownerEmail: principal.email,
        goal,
        mode: mode as RunMode,
        modelId,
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

  /*
   * One conversational turn, with no run behind it.
   *
   * Placed above the run id requirement because it has none: this is the turn Rodge's own
   * parser could not take, it holds no state, and it writes nothing. It is here rather
   * than in a route of its own because this project sits on the twelve-function ceiling,
   * which is the same reason the connectors share one route.
   *
   * Absent a key it is a 501 and says so, which the browser treats as "answer with the
   * reworded question instead". A deployment with no model degrades to the deterministic
   * parser rather than to silence.
   */
  if (action === 'converse') {
    if (req.method !== 'POST') {
      methodNotAllowed(res, ['POST']);
      return;
    }
    const key = modelKeyFromEnv();
    if (!key) {
      /*
       * Naming the variables, because the message without them is a dead end. "No model is
       * configured" tells somebody who has just set one in their host's dashboard nothing
       * about why it did not arrive, and the commonest reasons — set on the wrong
       * environment, saved without a redeploy, a typo in the name — are all invisible from
       * the screen. The names are the one thing this side knows for certain.
       */
      json(res, 501, {
        error: 'No model is configured for this deployment.',
        lookedFor: MODEL_KEY_ENV,
      });
      return;
    }
    const body = readJsonBody(req);
    const said = typeof body.said === 'string' ? body.said.trim() : '';
    if (!said) throw new AuthError(400, 'Nothing was said.');
    if (said.length > MAX_SAID) throw new AuthError(400, 'That was too long.');

    const [{ converse }, { anthropicCall }] = await Promise.all([
      import('../_lib/agent/converse.js'),
      import('../_lib/agent/anthropic.js'),
    ]);
    const result = await converse(
      { call: anthropicCall(key) },
      {
        said,
        question: parseQuestion(body.question),
        citable: Array.isArray(body.citable) ? (body.citable as never[]).slice(0, MAX_CITABLE) : [],
        // The engine result arrives from the browser, which is where the case lives. It is
        // the caller's own model and it is never stored here.
        recorded: [{ id: 'model', tool: 'run_model', result: body.results }],
      },
    );
    json(res, 200, { result });
    return;
  }

  /*
   * One turn of the brief, taken by talking.
   *
   * Placed beside `converse` and for the same reasons: it holds no state, it needs no run,
   * and it writes nothing here. The case arrives from the browser, the turn's writes are
   * applied to that copy and it goes straight back — so a person's unsaved case never
   * rests on this server, exactly as it does not for `converse` or `extract`.
   *
   * Absent a key it is a 501 and says so. There is no deterministic fallback on this path
   * on purpose: the old interview was a question list with a grammar behind it, and
   * degrading a conversation into one would be offering the thing this replaced while
   * calling it Rodge.
   */
  /*
   * Rodge, as one streaming conversation (api/_lib/agent/rodgeChat.ts).
   *
   * Server-sent events, one JSON object per event: sentences as each passes the figure
   * check, writes to the case, and a closing event carrying the case back. Like intake,
   * the browser owns the case and nothing is stored here. Absent a key it is a 501, which
   * the panel reads as "use the grammar", exactly as before this route existed.
   */
  if (action === 'chat') {
    if (req.method !== 'POST') {
      methodNotAllowed(res, ['POST']);
      return;
    }
    const key = modelKeyFromEnv();
    if (!key) {
      json(res, 501, { error: 'No model is configured for this deployment.' });
      return;
    }
    const body = readJsonBody(req);
    const said = typeof body.said === 'string' ? body.said.trim() : '';
    if (!said) throw new AuthError(400, 'Nothing was said.');
    if (said.length > MAX_SAID) throw new AuthError(400, 'That was too long.');
    const scenario = body.scenario;
    if (!scenario || typeof scenario !== 'object' || Array.isArray(scenario)) {
      throw new AuthError(400, 'The case to talk about is required.');
    }
    const transcript = Array.isArray(body.transcript)
      ? (body.transcript as unknown[])
          .filter((t): t is { role: string; text: string } => Boolean(t) && typeof t === 'object')
          .filter((t) => (t.role === 'rodge' || t.role === 'person') && typeof t.text === 'string')
          .slice(-MAX_TRANSCRIPT)
          .map((t) => ({ role: t.role as 'rodge' | 'person', text: t.text.slice(0, MAX_SAID * 2) }))
      : [];
    const told = Array.isArray(body.told)
      ? (body.told as unknown[]).filter((p): p is string => typeof p === 'string').slice(0, 200)
      : [];

    const [{ chatTurn }, { anthropicChat }] = await Promise.all([
      import('../_lib/agent/rodgeChat.js'),
      import('../_lib/agent/rodgeModel.js'),
    ]);

    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
    const controller = new AbortController();
    req.on('close', () => controller.abort());
    const send = (event: unknown) => res.write(`data: ${JSON.stringify(event)}\n\n`);
    try {
      for await (const event of chatTurn(anthropicChat(key), { said, scenario: scenario as never, transcript, told }, controller.signal)) {
        send(event);
      }
    } catch (error) {
      // Headers are gone, so the failure travels as an event. A refused key says so; the
      // rest stays generic here and in full in the platform log.
      console.error('[chat]', error);
      send({ type: 'error', message: error instanceof AuthError ? error.message : 'Rodge could not finish that answer.' });
    }
    res.end();
    return;
  }

  if (action === 'intake') {
    if (req.method !== 'POST') {
      methodNotAllowed(res, ['POST']);
      return;
    }
    const key = modelKeyFromEnv();
    if (!key) {
      json(res, 501, { error: 'No model is configured for this deployment.' });
      return;
    }
    const body = readJsonBody(req);
    const said = typeof body.said === 'string' ? body.said.trim() : '';
    if (said.length > MAX_SAID) throw new AuthError(400, 'That was too long.');
    const scenario = body.scenario;
    if (!scenario || typeof scenario !== 'object' || Array.isArray(scenario)) {
      throw new AuthError(400, 'The case to take the brief against is required.');
    }
    const transcript = Array.isArray(body.transcript)
      ? (body.transcript as unknown[])
          .filter((t): t is { role: string; text: string } => Boolean(t) && typeof t === 'object')
          .filter((t) => (t.role === 'rodge' || t.role === 'person') && typeof t.text === 'string')
          .slice(-MAX_TRANSCRIPT)
          .map((t) => ({ role: t.role as 'rodge' | 'person', text: t.text.slice(0, MAX_SAID) }))
      : [];

    // What the person has actually stated, as opposed to what the case happens to hold.
    // The conversation now opens on the region's reference figures, so a populated field
    // is no evidence anybody said anything, and this is the only record that is.
    const told = Array.isArray(body.told)
      ? (body.told as unknown[]).filter((p): p is string => typeof p === 'string').slice(0, 200)
      : [];

    const [{ intake }, { anthropicCall }] = await Promise.all([
      import('../_lib/agent/converseIntake.js'),
      import('../_lib/agent/anthropic.js'),
    ]);
    const result = await intake(
      { call: anthropicCall(key) },
      { said, scenario: scenario as never, transcript, told },
    );
    // The scenario goes back with the turn's writes on it: the browser owns the case and
    // this is the only way it learns what was recorded.
    json(res, 200, { result, scenario });
    return;
  }

  /*
   * Reading a provided document. The document arrives from the browser as base64 and is
   * forwarded to the model with the fields it should settle; nothing is stored here and
   * nothing is written to the case here — the browser shows each finding with its quote
   * and page and the person applies it. Absent a key it is a 501, like converse.
   */
  if (action === 'extract') {
    if (req.method !== 'POST') {
      methodNotAllowed(res, ['POST']);
      return;
    }
    const key = modelKeyFromEnv();
    if (!key) {
      json(res, 501, { error: 'No model is configured for this deployment.' });
      return;
    }
    const body = readJsonBody(req);
    const document = parseDocument(body.document);
    if (!document) throw new AuthError(400, 'A document with a name, a media type and base64 content is required.');
    const fields = parseFields(body.fields);
    if (fields.length === 0) throw new AuthError(400, 'At least one field to look for is required.');
    const [{ extract }, { anthropicCall }] = await Promise.all([
      import('../_lib/agent/extract.js'),
      import('../_lib/agent/anthropic.js'),
    ]);
    const result = await extract({ call: anthropicCall(key) }, { document, fields });
    json(res, 200, { result });
    return;
  }

  // Everything below addresses one run.
  const runId = typeof req.query.run === 'string' ? req.query.run : '';
  if (!runId) throw new AuthError(400, 'A run id is required.');

  if (action === 'run' && req.method === 'GET') {
    const { getRun, readEntries } = await import('../_lib/agent/runStore.js');
    const run = await getRun(pool, runId, principal.oid);
    if (!run) throw new AuthError(404, 'Run not found.');
    const after = Number(req.query.after ?? 0);
    const entries = await readEntries(pool, runId, Number.isFinite(after) ? after : 0);
    json(res, 200, { run, entries });
    return;
  }

  if (action === 'step' && req.method === 'POST') {
    const key = modelKeyFromEnv();
    if (!key) {
      json(res, 501, { error: 'No model is configured for this deployment.' });
      return;
    }

    const { getRun, readEntries, step } = await import('../_lib/agent/runStore.js');
    const before = await getRun(pool, runId, principal.oid);
    if (!before) throw new AuthError(404, 'Run not found.');

    // Loading settles an approved gate: it applies the parked change and closes the
    // tool call the model is still holding open. Doing that here rather than in
    // `decide` is what makes the change land against the scenario as it stands now.
    const [
      { loadSession, saveMessages, saveScenario },
      { makeStepper },
      { anthropicCall },
      { proposeFromRun, runKnowledge },
      { learnFromRun, recallLessons },
    ] = await Promise.all([
      import('../_lib/agent/session.js'),
      import('../_lib/agent/stepper.js'),
      import('../_lib/agent/anthropic.js'),
      import('../_lib/knowledge/run.js'),
      import('../_lib/agent/lessonStore.js'),
    ]);
    const session = await loadSession(pool, before);
    const messagesBefore = session.messages.length;
    const at = new Date();
    const knowledge = await runKnowledge(pool, principal, before.modelId, at);
    /*
     * What previous runs showed this owner, read before the turn so it reaches the prompt.
     *
     * Knowledge is what the world is; this is what the agent keeps getting wrong. The two
     * are loaded side by side and kept apart on purpose — a figure has a basis and a
     * provenance trail, and a lesson has neither and carries no figures at all.
     */
    const lessons = await recallLessons(pool, principal.oid);

    const result = await step(
      pool,
      runId,
      principal.oid,
      makeStepper({
        call: anthropicCall(key),
        scenario: session.scenario,
        recorded: session.recorded,
        messages: session.messages,
        knowledge,
        lessons,
        // The client comes from the same resolution the knowledge did — read from the
        // case after checking this caller can still open it — so a proposal lands under
        // the client a run may actually see, and under no other.
        propose: proposeFromRun(pool, { runId, ownerEmail: principal.email, modelId: before.modelId }, knowledge.client, at),
      }),
    );

    // Only persist the working material when the step actually committed. A step that
    // lost its lease produced work for a run somebody else is now advancing, and
    // writing its scenario would overwrite theirs.
    if (result.ok) {
      await saveScenario(pool, runId, session.scenario);
      await saveMessages(pool, runId, session.messages, messagesBefore);
      /*
       * A run teaches only once it has settled, and only from its own record.
       *
       * Written after the working material, and only on a committed step, for the reason
       * that guards those: a step that lost its lease did work for a run somebody else is
       * advancing, and counting its mistakes would attribute them twice.
       */
      const settled = result.run?.status;
      if (settled === 'done' || settled === 'awaiting_approval') {
        await learnFromRun(
          pool,
          principal.oid,
          { goal: before.goal, status: settled, entries: await readEntries(pool, runId, 0) },
          at,
        );
      }
    }

    const entries = await readEntries(pool, runId, Number(req.query.after ?? 0) || 0);
    json(res, result.ok ? 200 : 409, {
      ok: result.ok,
      reason: result.ok ? undefined : result.reason,
      run: result.run,
      entries,
    });
    return;
  }

  if (action === 'steer' && req.method === 'POST') {
    const { getRun, queueSteer } = await import('../_lib/agent/runStore.js');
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
    const { decide } = await import('../_lib/agent/runStore.js');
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
    const { cancel } = await import('../_lib/agent/runStore.js');
    const run = await cancel(pool, runId, principal.oid, reason);
    if (!run) throw new AuthError(409, 'That run has already finished.');
    json(res, 200, { run });
    return;
  }

  json(res, 404, { error: 'Not found.' });
});
