import Anthropic from '@anthropic-ai/sdk';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { AuthError, authenticate } from '../../_lib/auth.js';
import { db, ensureSchema } from '../../_lib/db.js';
import { accessToModel } from '../../_lib/access.js';
import { handler, json, methodNotAllowed, readJsonBody } from '../../_lib/http.js';
import { isStoredResults, runIntegrity, type StoredInputs } from '../../_lib/integrity.js';
import { runAudit } from '../../_lib/audit.js';
import { modelKeyFromEnv } from '../../_lib/modelKey.js';

/**
 * GET   — past audits of a model, newest first (clicked and nightly), with
 *         their triage, and whether a new one can be run here (configured).
 * POST  — audit the latest saved version: integrity identities, then a Claude
 *         review under the audit-xls method. Audits the *saved* case, never a
 *         payload from the request, so a report always names a version that
 *         exists in model_versions.
 * PATCH — triage one finding: { auditId, finding, verdict: 'confirmed' |
 *         'dismissed' | null, note? }. Confirmed findings become regression
 *         cases (scripts/audit-eval/harvest.ts); dismissed ones are the
 *         reviewer's measured false-alarm rate on real cases.
 */
export default handler(async (req: VercelRequest, res: VercelResponse) => {
  const principal = await authenticate(req.headers.authorization);
  await ensureSchema();
  const id = typeof req.query.id === 'string' ? req.query.id : '';
  if (!id) throw new AuthError(400, 'A model id is required.');
  await accessToModel(principal, id);

  if (req.method === 'GET') {
    const { rows } = await db().query(
      `SELECT audit_id, version_id, created_at, requested_by, model, report, integrity, source, triage
         FROM model_audits WHERE model_id = $1 ORDER BY created_at DESC LIMIT 20`,
      [id],
    );
    json(res, 200, {
      // Whether this deployment can run the Claude review at all. Without a key
      // the panel hides its button and points at the on-demand audit instead.
      configured: Boolean(modelKeyFromEnv()),
      audits: rows.map((r) => ({
        auditId: String(r.audit_id),
        versionId: String(r.version_id),
        createdAt: (r.created_at as Date).toISOString(),
        requestedBy: r.requested_by as string,
        model: r.model as string,
        source: r.source as string,
        report: r.report,
        integrity: r.integrity,
        triage: r.triage ?? {},
      })),
    });
    return;
  }

  if (req.method === 'PATCH') {
    const body = readJsonBody(req);
    const auditId = typeof body.auditId === 'string' || typeof body.auditId === 'number' ? String(body.auditId) : '';
    const finding = typeof body.finding === 'number' && Number.isInteger(body.finding) ? body.finding : -1;
    const verdict = body.verdict === 'confirmed' || body.verdict === 'dismissed' ? body.verdict : body.verdict === null ? null : undefined;
    if (!/^\d+$/.test(auditId) || finding < 0 || verdict === undefined) {
      throw new AuthError(400, 'auditId, a finding index and a verdict (confirmed, dismissed or null) are required.');
    }
    const note = typeof body.note === 'string' ? body.note.slice(0, 2000) : null;
    const { rows } = await db().query(
      `SELECT report FROM model_audits WHERE audit_id = $1 AND model_id = $2`,
      [auditId, id],
    );
    if (!rows[0]) throw new AuthError(404, 'Not found.');
    const findings = (rows[0].report as { findings?: unknown[] }).findings ?? [];
    if (finding >= findings.length) throw new AuthError(400, 'No such finding on that audit.');
    const entry = verdict === null ? null : { verdict, by: principal.email, at: new Date().toISOString(), note };
    const { rows: updated } = await db().query(
      `UPDATE model_audits
          SET triage = CASE WHEN $3::jsonb IS NULL THEN triage - $2 ELSE jsonb_set(triage, ARRAY[$2], $3::jsonb) END
        WHERE audit_id = $1
        RETURNING triage`,
      [auditId, String(finding), entry === null ? null : JSON.stringify(entry)],
    );
    json(res, 200, { triage: updated[0].triage });
    return;
  }

  if (req.method === 'POST') {
    if (!modelKeyFromEnv()) {
      throw new AuthError(503, 'Audit is not configured on this deployment (ANTHROPIC_API_KEY is unset).');
    }
    const { rows } = await db().query(
      `SELECT version_id, model_name, inputs, results, checks
         FROM model_versions WHERE model_id = $1 ORDER BY saved_at DESC LIMIT 1`,
      [id],
    );
    const version = rows[0];
    if (!version) throw new AuthError(404, 'Not found.');
    if (!isStoredResults(version.results)) {
      throw new AuthError(409, 'The latest save carries no results. Save the model again, then audit.');
    }
    const inputs = version.inputs as StoredInputs & Record<string, unknown>;
    const integrity = runIntegrity(inputs, version.results);

    let audit;
    try {
      audit = await runAudit({
        name: version.model_name as string,
        inputs,
        results: version.results,
        checks: version.checks,
        integrity,
      });
    } catch (error) {
      // Rate limits and overload are worth retrying; everything else is not.
      if (error instanceof Anthropic.RateLimitError) throw new AuthError(429, 'Audit service is busy. Try again in a minute.');
      if (error instanceof Anthropic.APIError && (error.status ?? 0) >= 500) {
        throw new AuthError(503, 'Audit service is unavailable. Try again shortly.');
      }
      throw error;
    }

    const saved = await db().query(
      `INSERT INTO model_audits (model_id, version_id, requested_by, model, report, integrity, usage)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING audit_id, created_at`,
      [
        id,
        version.version_id,
        principal.email,
        audit.model,
        JSON.stringify(audit.report),
        JSON.stringify(integrity),
        JSON.stringify(audit.usage),
      ],
    );
    json(res, 200, {
      audit: {
        auditId: saved.rows[0].audit_id,
        versionId: version.version_id,
        createdAt: saved.rows[0].created_at,
        model: audit.model,
        report: audit.report,
        integrity,
      },
    });
    return;
  }

  methodNotAllowed(res, ['GET', 'POST', 'PATCH']);
});
