import Anthropic from '@anthropic-ai/sdk';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { AuthError, authenticate } from '../../_lib/auth.js';
import { db, ensureSchema } from '../../_lib/db.js';
import { accessToModel } from '../../_lib/access.js';
import { handler, json, methodNotAllowed } from '../../_lib/http.js';
import { isStoredResults, runIntegrity, type StoredInputs } from '../../_lib/integrity.js';
import { runAudit } from '../../_lib/audit.js';

/**
 * GET  — past audits of a model, newest first.
 * POST — audit the latest saved version: integrity identities, then a Claude
 *        review under the audit-xls method. Audits the *saved* case, never a
 *        payload from the request, so a report always names a version that
 *        exists in model_versions.
 */
export default handler(async (req: VercelRequest, res: VercelResponse) => {
  const principal = await authenticate(req.headers.authorization);
  await ensureSchema();
  const id = typeof req.query.id === 'string' ? req.query.id : '';
  if (!id) throw new AuthError(400, 'A model id is required.');
  await accessToModel(principal, id);

  if (req.method === 'GET') {
    const { rows } = await db().query(
      `SELECT audit_id, version_id, created_at, requested_by, model, report, integrity
         FROM model_audits WHERE model_id = $1 ORDER BY created_at DESC LIMIT 20`,
      [id],
    );
    json(res, 200, { audits: rows });
    return;
  }

  if (req.method === 'POST') {
    if (!process.env.ANTHROPIC_API_KEY) {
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

  methodNotAllowed(res, ['GET', 'POST']);
});
