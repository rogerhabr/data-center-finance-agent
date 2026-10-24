import Anthropic from '@anthropic-ai/sdk';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { db, ensureSchema } from '../db.js';
import { handler, json } from '../http.js';
import { auditParams, parseAuditMessage, AUDIT_MODEL } from '../audit.js';
import { isStoredResults, runIntegrity, type StoredInputs } from '../integrity.js';
import { modelKeyFromEnv } from '../modelKey.js';

/**
 * The nightly audit: every model's latest saved version, reviewed without
 * anyone asking.
 *
 * Runs through the Message Batches API rather than calling the model inline.
 * A function here has 60 seconds and one audit can take most of that, so a
 * loop would audit one model a night; a batch takes any number, finishes within
 * a day, and costs half. Each run therefore does two things:
 *
 *  1. collect — for every batch submitted on an earlier night that has ended,
 *     store each audit against the version it read (source 'nightly');
 *  2. submit — every latest version with saved results that has no audit yet
 *     and is not already in an open batch, in one new batch.
 *
 * A version is audited once. Saving again makes a new version, which the next
 * run picks up. Errors are logged and reported, never retried in a loop: the
 * next night is the retry.
 */
const MAX_PER_BATCH = 200;

export default handler(async (req: VercelRequest, res: VercelResponse) => {
  if (req.method !== 'GET') {
    json(res, 405, { error: 'Method not allowed.' });
    return;
  }
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    json(res, 503, { error: 'No CRON_SECRET is configured, so the nightly audit is disabled.' });
    return;
  }
  if (req.headers.authorization !== `Bearer ${secret}`) {
    json(res, 404, { error: 'Not found.' });
    return;
  }
  if (!modelKeyFromEnv()) {
    // 200: nothing is broken, the feature is simply not switched on.
    json(res, 200, { skipped: 'ANTHROPIC_API_KEY is unset; nightly audits are off.' });
    return;
  }

  await ensureSchema();
  const client = new Anthropic();

  // ---------------------------------------------------------------- collect
  const collected = { batches: 0, stored: 0, failed: 0 };
  const { rows: open } = await db().query(
    `SELECT batch_id FROM audit_batches WHERE collected_at IS NULL ORDER BY submitted_at`,
  );
  for (const { batch_id: batchId } of open as Array<{ batch_id: string }>) {
    try {
      const batch = await client.messages.batches.retrieve(batchId);
      if (batch.processing_status !== 'ended') continue;
      const errors: Record<string, string> = {};
      for await (const r of await client.messages.batches.results(batchId)) {
        const versionId = Number(r.custom_id.replace(/^v/, ''));
        if (r.result.type !== 'succeeded') {
          errors[r.custom_id] = r.result.type;
          collected.failed += 1;
          continue;
        }
        try {
          const report = parseAuditMessage(r.result.message);
          const { rows } = await db().query(
            `SELECT model_id, inputs, results FROM model_versions WHERE version_id = $1`,
            [versionId],
          );
          if (!rows[0]) continue;
          const integrity = isStoredResults(rows[0].results)
            ? runIntegrity(rows[0].inputs as StoredInputs, rows[0].results)
            : [];
          await db().query(
            `INSERT INTO model_audits (model_id, version_id, requested_by, model, report, integrity, usage, source)
             VALUES ($1, $2, 'nightly', $3, $4, $5, $6, 'nightly')`,
            [rows[0].model_id, versionId, r.result.message.model, JSON.stringify(report),
             JSON.stringify(integrity), JSON.stringify(r.result.message.usage)],
          );
          collected.stored += 1;
        } catch (error) {
          errors[r.custom_id] = error instanceof Error ? error.message : 'unparseable';
          collected.failed += 1;
        }
      }
      await db().query(
        `UPDATE audit_batches SET collected_at = now(), outcome = $2 WHERE batch_id = $1`,
        [batchId, JSON.stringify({ errors })],
      );
      collected.batches += 1;
    } catch (error) {
      console.error(`[audits] collecting ${batchId} failed`, error);
    }
  }

  // ----------------------------------------------------------------- submit
  const { rows: due } = await db().query(
    `SELECT DISTINCT ON (v.model_id) v.version_id, v.model_id, v.model_name, v.inputs, v.results, v.checks
       FROM model_versions v
       JOIN models m ON m.id = v.model_id
      WHERE v.results IS NOT NULL
      ORDER BY v.model_id, v.saved_at DESC`,
  );
  const pending = new Set<number>(
    (await db().query(`SELECT unnest(version_ids) AS v FROM audit_batches WHERE collected_at IS NULL`)).rows.map(
      (r: { v: string }) => Number(r.v),
    ),
  );
  const audited = new Set<number>(
    (await db().query(`SELECT DISTINCT version_id FROM model_audits`)).rows.map((r: { version_id: string }) =>
      Number(r.version_id),
    ),
  );
  const toAudit = (due as Array<Record<string, unknown>>)
    .filter((v) => !pending.has(Number(v.version_id)) && !audited.has(Number(v.version_id)))
    .filter((v) => isStoredResults(v.results))
    .slice(0, MAX_PER_BATCH);

  let submitted: string | null = null;
  if (toAudit.length) {
    const requests = toAudit.map((v) => {
      const inputs = v.inputs as StoredInputs & Record<string, unknown>;
      const results = v.results as never;
      return {
        custom_id: `v${v.version_id}`,
        params: auditParams({
          name: v.model_name as string,
          inputs,
          results,
          checks: v.checks,
          integrity: runIntegrity(inputs, results),
        }),
      };
    });
    const batch = await client.messages.batches.create({ requests });
    submitted = batch.id;
    await db().query(`INSERT INTO audit_batches (batch_id, version_ids) VALUES ($1, $2)`, [
      batch.id,
      toAudit.map((v) => Number(v.version_id)),
    ]);
  }

  json(res, 200, {
    model: AUDIT_MODEL,
    collected,
    submitted: submitted ? { batchId: submitted, versions: toAudit.length } : null,
  });
});
