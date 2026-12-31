import type { VercelRequest, VercelResponse } from '@vercel/node';
import { AuthError, authenticate } from '../_lib/auth.js';
import { accessToModel } from '../_lib/access.js';
import { db, ensureSchema } from '../_lib/db.js';
import { handler, json, methodNotAllowed, readJsonBody } from '../_lib/http.js';
import type { RunMode } from '../_lib/agent/runStore.js';
import type { ExtractDocument, ExtractField } from '../_lib/agent/extract.js';
import type { Obligation, Requirement, Topic } from '../_lib/agent/requirements.js';
import type { KnownFact } from '../_lib/agent/position.js';
import { modelKeyFromEnv } from '../_lib/modelKey.js';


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
/** The largest document accepted, base64 characters: under the route's body ceiling with room for the fields. */
const MAX_DOCUMENT_BASE64 = 1_800_000; // ~1.35 MB of PDF, under MAX_BODY_BYTES with the fields beside it
const MAX_FIELDS = 40;
/** Most requirements answered in one pass, and most facts offered to answer them with. */
const MAX_REQUIREMENTS = 150;
const MAX_FACTS = 60;
const OBLIGATIONS = ['mandatory', 'optional', 'informational'] as const;
const TOPICS = ['site', 'capacity', 'power', 'cooling', 'programme', 'commercial', 'compliance', 'security', 'operations', 'other'] as const;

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

/*
 * A requirement and a fact come back from the browser to be answered, so both are parsed
 * here as strictly as they were produced. The quote is not re-checked against the document
 * — the document is not in this request — which is why `assess` never upgrades a stance:
 * it can only read the requirements it is given and say what is not settled.
 */
function parseRequirements(raw: unknown): Requirement[] {
  if (!Array.isArray(raw)) return [];
  const out: Requirement[] = [];
  for (const item of raw.slice(0, MAX_REQUIREMENTS)) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const ref = typeof r.ref === 'string' ? r.ref.trim().slice(0, 40) : '';
    const quote = typeof r.quote === 'string' ? r.quote.trim().slice(0, 600) : '';
    const demand = typeof r.demand === 'string' ? r.demand.trim().slice(0, 300) : '';
    const obligation = OBLIGATIONS.find((o) => o === r.obligation);
    const topic = TOPICS.find((t) => t === r.topic);
    if (!ref || !quote || !demand || !obligation || !topic) continue;
    const page = typeof r.page === 'number' && Number.isInteger(r.page) && r.page >= 1 ? r.page : null;
    out.push({ ref, quote, demand, obligation: obligation as Obligation, topic: topic as Topic, page });
  }
  return out;
}

function parseFacts(raw: unknown): KnownFact[] {
  if (!Array.isArray(raw)) return [];
  const out: KnownFact[] = [];
  const seen = new Set<string>();
  for (const item of raw.slice(0, MAX_FACTS)) {
    if (!item || typeof item !== 'object') continue;
    const f = item as Record<string, unknown>;
    const id = typeof f.id === 'string' ? f.id.trim().slice(0, 40) : '';
    const statement = typeof f.statement === 'string' ? f.statement.trim().slice(0, 600) : '';
    if (!id || !statement || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, statement, source: typeof f.source === 'string' ? f.source.trim().slice(0, 200) : 'provided by the team' });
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
  /* The voice rides here for the same reason (api/_lib/voice/route.ts). */
  if (asked.startsWith('voice-')) {
    req.query.action = asked.slice('voice-'.length);
    const { voiceRoute } = await import('../_lib/voice/route.js');
    await voiceRoute(req, res);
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
   * The conversation agent's audit log. Appends only.
   *
   * It rides this function as an action rather than taking a thirteenth file, like the
   * knowledge base above: Hobby allows twelve and this repo is at twelve.
   *
   * POST appends what the agent DID - which input it set, to what. It carries no utterance,
   * by design: see the table comment in `api/_lib/db.ts` for why the ledger was not moved
   * here wholesale. GET reads an owner's own log back, and only their own.
   */
  if (action === 'conversation') {
    if (req.method === 'POST') {
      const body = readJsonBody(req);
      const actions = Array.isArray(body.actions) ? body.actions : null;
      if (!actions) throw new AuthError(400, 'An actions array is required.');
      const { appendActions, shapeActions } = await import('../_lib/agent/conversationAudit.js');
      /*
       * Shaped in the module, not here. The table promises it holds no spoken sentence, and
       * that promise is only worth something if it is enforced where the writing happens -
       * and only provable if it is a function a test can reach.
       */
      let clean;
      try {
        clean = shapeActions(actions);
      } catch (error) {
        throw new AuthError(400, error instanceof Error ? error.message : 'Malformed actions.');
      }
      json(res, 201, { written: await appendActions(pool, principal, clean) });
      return;
    }
    if (req.method === 'GET') {
      const { listActions } = await import('../_lib/agent/conversationAudit.js');
      const asked = Number(req.query.limit);
      json(res, 200, { actions: await listActions(pool, principal.oid, Number.isFinite(asked) ? asked : 200) });
      return;
    }
    methodNotAllowed(res, ['GET', 'POST']);
    return;
  }

  /*
   * Reading a provided document. The document arrives from the browser as base64 and is
   * forwarded to the model with the fields it should settle; nothing is stored here and
   * nothing is written to the case here — the browser shows each finding with its quote
   * and page and the person applies it. Absent a key it is a 501 and says so.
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

  /*
   * Reading an employer's requirements document, and answering it.
   *
   * Two actions rather than one because they fail differently and are re-run for different
   * reasons: reading a document is slow, costs the most and is done once; answering it is
   * re-run every time the team learns another fact. Keeping them apart means a new fact
   * does not pay to read the document again.
   */
  if (action === 'requirements') {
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
    const [{ readRequirements }, { anthropicCall }] = await Promise.all([
      import('../_lib/agent/requirements.js'),
      import('../_lib/agent/anthropic.js'),
    ]);
    const result = await readRequirements({ call: anthropicCall(key) }, document);
    json(res, 200, { result });
    return;
  }

  if (action === 'assess') {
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
    const requirements = parseRequirements(body.requirements);
    if (requirements.length === 0) throw new AuthError(400, 'At least one requirement to answer is required.');
    const [{ takePositions }, { anthropicCall }] = await Promise.all([
      import('../_lib/agent/position.js'),
      import('../_lib/agent/anthropic.js'),
    ]);
    const result = await takePositions({ call: anthropicCall(key) }, { requirements, facts: parseFacts(body.facts) });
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
