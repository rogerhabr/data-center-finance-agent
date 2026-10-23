import type { VercelRequest, VercelResponse } from '@vercel/node';
import { AuthError, authenticate } from '../_lib/auth.js';
import { accessToModel } from '../_lib/access.js';
import { db, ensureSchema } from '../_lib/db.js';
import { handler, json, methodNotAllowed, readJsonBody } from '../_lib/http.js';
import type { RunMode } from '../_lib/agent/runStore.js';
import type { OutstandingQuestion } from '../_lib/agent/converse.js';
import type { ExtractDocument, ExtractField } from '../_lib/agent/extract.js';

/* ---------------------------------------------------------------- BISECT PROBE
 * Nothing at module scope. The probe is now the `loadcheck` action in the handler, which
 * reports what each import actually does instead of killing the function. Removed, with
 * that action, in the commit that closes the bisect.
 */
/* -------------------------------------------------------------- END BISECT PROBE */

/*
 * Every import this function makes, attempted one at a time with the error kept.
 *
 * Ten deployments of the module-scope bisect bought ten bits, and the tenth contradicted
 * the nine before it: a module that cannot throw killed the function, and a module that
 * another route loads in production killed it too. A failure at module scope cannot say
 * why, because there is no handler left to say it in — so the question moves inside one,
 * where the error can be caught and read.
 *
 * Each specifier is written out literally so the trace that builds this function still
 * sees it; a variable here would be invisible to the bundler and the absence would be the
 * thing under test. The result carries the error's message and code and nothing else.
 */
const LOADS: readonly (readonly [string, () => Promise<unknown>])[] = [
  ['agent/runStore', () => import('../_lib/agent/runStore.js')],
  ['agent/session', () => import('../_lib/agent/session.js')],
  ['agent/stepper', () => import('../_lib/agent/stepper.js')],
  ['agent/anthropic', () => import('../_lib/agent/anthropic.js')],
  ['agent/converse', () => import('../_lib/agent/converse.js')],
  ['agent/extract', () => import('../_lib/agent/extract.js')],
  ['agent/intake', () => import('../_lib/agent/intake.js')],
  ['agent/tools', () => import('../_lib/agent/tools.js')],
  ['knowledge/route', () => import('../_lib/knowledge/route.js')],
  ['knowledge/run', () => import('../_lib/knowledge/run.js')],
  ['src/knowledge/rules', () => import('../../src/knowledge/rules.js')],
  ['src/excel/sheets', () => import('../../src/excel/sheets.js')],
  ['src/excel/index', () => import('../../src/excel/index.js')],
  ['src/excel/evaluate', () => import('../../src/excel/evaluate.js')],
  ['src/excel/workbook', () => import('../../src/excel/workbook.js')],
  ['src/engine/model', () => import('../../src/engine/model.js')],
  ['pkg/exceljs', () => import('exceljs')],
  ['pkg/fast-formula-parser', () => import('fast-formula-parser')],
];

async function loadCheck(): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const [name, load] of LOADS) {
    try {
      await load();
      out[name] = 'ok';
    } catch (error) {
      const e = error as { code?: unknown; message?: unknown };
      const code = typeof e?.code === 'string' ? e.code : 'no code';
      const message = typeof e?.message === 'string' ? e.message : String(error);
      out[name] = `${code}: ${message.slice(0, 300)}`;
    }
  }
  return out;
}


/*
 * NOTHING THIS FUNCTION ALONE NEEDS IS LOADED BEFORE IT IS ASKED FOR.
 *
 * Every action under /api/agent/* answers FUNCTION_INVOCATION_FAILED in production. The
 * function dies before the handler runs — an action the handler does not have gets the
 * same 500 — while the other eleven functions on the deployment answer correctly.
 *
 * Nothing reachable from the build environment reproduces it, and a good deal has been
 * ruled out with evidence rather than by inspection: the module graph loads under tsx,
 * under plain Node as ESM and as CJS, and from an @vercel/nft trace copied into an empty
 * tree; no npm package is unique to this function (only `node:crypto`); the engine and the
 * knowledge modules are loaded by api/models/[id].ts, which answers; the one import cycle
 * in the graph is benign, since neither side dereferences the other at evaluation; there
 * is no filesystem read, no require() and no module-scope throw in the files unique to it;
 * and the whole graph initialises in 281 ms, so it is not an init timeout.
 *
 * What is left is the size and shape of the graph itself, which is the one thing about
 * this function that is unusual: 63 files against the next largest function's 23.
 *
 * So the static imports above are now exactly the modules that ANOTHER, WORKING function
 * on this deployment already loads — auth, access, db and http are proven to load in
 * production because /api/me, /api/models and the rest answer with them. Everything else
 * is imported inside the branch that uses it. `loadGraph.test.ts` holds that property:
 * this function may load nothing at module scope that a working one does not.
 *
 * It is an experiment with a definite reading either way. If the deployment answers after
 * this, the cause is in the graph and the next step bisects it by moving one import back.
 * If it still dies with a module scope that loads nothing unproven, the cause is not the
 * code at all — it is the route, its configuration or how this function is built — and
 * that is a far smaller place to look.
 *
 * It is also right on its own: an action that reads a run should not pay to load the
 * agent, the document reader and the knowledge base to do it.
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
  /*
   * The bisect's reporting endpoint, answered before authentication because the failure it
   * is diagnosing happens before a request can be authenticated. It reads nothing, writes
   * nothing and returns only module names with the error each one raised. It comes out in
   * the commit that closes the bisect.
   */
  if (asked === 'loadcheck') {
    json(res, 200, { loads: await loadCheck() });
    return;
  }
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
    const key = process.env.ANTHROPIC_API_KEY;
    if (!key) {
      json(res, 501, { error: 'No model is configured for this deployment.' });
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
  if (action === 'intake') {
    if (req.method !== 'POST') {
      methodNotAllowed(res, ['POST']);
      return;
    }
    const key = process.env.ANTHROPIC_API_KEY;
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

    const [{ intake }, { anthropicCall }] = await Promise.all([
      import('../_lib/agent/intake.js'),
      import('../_lib/agent/anthropic.js'),
    ]);
    const result = await intake(
      { call: anthropicCall(key) },
      { said, scenario: scenario as never, transcript },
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
    const key = process.env.ANTHROPIC_API_KEY;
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
    const key = process.env.ANTHROPIC_API_KEY;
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
    const [{ loadSession, saveMessages, saveScenario }, { makeStepper }, { anthropicCall }, { proposeFromRun, runKnowledge }] =
      await Promise.all([
        import('../_lib/agent/session.js'),
        import('../_lib/agent/stepper.js'),
        import('../_lib/agent/anthropic.js'),
        import('../_lib/knowledge/run.js'),
      ]);
    const session = await loadSession(pool, before);
    const messagesBefore = session.messages.length;
    const at = new Date();
    const knowledge = await runKnowledge(pool, principal, before.modelId, at);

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
