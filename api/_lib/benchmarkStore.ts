import { db, ensureSchema } from './db.js';
import { SOURCES, isConfigured, missingConfig, sourceById } from './sources/registry.js';
import type { LiveValue } from './sources/types.js';

/**
 * The live benchmark cache.
 *
 * Refreshing and reading are deliberately separate. A refresh reaches out to
 * other people's servers and can take tens of seconds; a read is one indexed
 * query and sits in the path of every page load. Tying them together would put
 * an upstream outage on the critical path of opening a model, which is exactly
 * the failure this whole layer exists to avoid.
 */

export interface StoredValue extends LiveValue {
  sourceId: string;
  fetchedAt: string;
}

export interface RefreshOutcome {
  sourceId: string;
  ok: boolean;
  stored: number;
  error?: string;
  /** Environment variables the source wanted and did not get. */
  missing?: string[];
}

/**
 * Pulls every configured source and stores what came back.
 *
 * Sources run in parallel and are settled independently: one failing must never
 * cost the others their values, because the commonest real failure is a single
 * publisher having a bad afternoon.
 */
export async function refreshAll(only?: string): Promise<RefreshOutcome[]> {
  await ensureSchema();
  const chosen = only ? [sourceById(only)].filter(Boolean) : SOURCES;
  const outcomes = await Promise.all(
    (chosen as typeof SOURCES).map(async (source): Promise<RefreshOutcome> => {
      if (!isConfigured(source)) {
        const missing = missingConfig(source);
        await recordRefresh(source.id, false, 0, `not configured: ${missing.join(', ')}`);
        return { sourceId: source.id, ok: false, stored: 0, error: 'not configured', missing };
      }
      try {
        const result = await source.fetch();
        if (!result.ok) {
          await recordRefresh(source.id, false, 0, result.error);
          return { sourceId: source.id, ok: false, stored: 0, error: result.error };
        }
        await storeValues(source.id, result.values);
        await recordRefresh(source.id, true, result.values.length);
        return { sourceId: source.id, ok: true, stored: result.values.length };
      } catch (error) {
        const message = error instanceof Error ? error.message : 'unknown failure';
        await recordRefresh(source.id, false, 0, message).catch(() => {});
        return { sourceId: source.id, ok: false, stored: 0, error: message };
      }
    }),
  );
  return outcomes;
}

async function storeValues(sourceId: string, values: LiveValue[]): Promise<void> {
  if (values.length === 0) return;
  const pool = db();
  // One statement, so a partial write cannot leave half a source's values from
  // this pull sitting beside half from the last one.
  //
  // The cast on the value is load-bearing: placeholders in a VALUES list feeding
  // a SELECT are typed text, and Postgres will not assign text to the DOUBLE
  // PRECISION column. Without it every refresh failed and the cache stayed empty.
  const cols = values.map(
    (_, i) =>
      `($${i * 8 + 1},$${i * 8 + 2},$${i * 8 + 3},$${i * 8 + 4}::double precision,$${i * 8 + 5},$${i * 8 + 6},$${i * 8 + 7},$${i * 8 + 8},now())`,
  );
  const params = values.flatMap((v) => [
    v.metric,
    v.scope,
    v.scopeId,
    v.value,
    v.unit,
    v.asOf,
    sourceId,
    v.source,
  ]);
  // `source_url` is constant per source in practice but stored per row so a
  // value can always be traced without joining anything.
  await pool.query(
    `INSERT INTO benchmark_values
       (metric, scope, scope_id, value, unit, as_of, source_id, source, fetched_at, source_url)
     SELECT metric, scope, scope_id, value, unit, as_of, source_id, source, fetched_at, $${params.length + 1}
     FROM (VALUES ${cols.join(',')})
       AS t (metric, scope, scope_id, value, unit, as_of, source_id, source, fetched_at)
     ON CONFLICT (metric, scope, scope_id, source_id) DO UPDATE SET
       value = EXCLUDED.value,
       unit = EXCLUDED.unit,
       as_of = EXCLUDED.as_of,
       source = EXCLUDED.source,
       source_url = EXCLUDED.source_url,
       fetched_at = now()`,
    [...params, values[0].sourceUrl],
  );
}

async function recordRefresh(
  sourceId: string,
  ok: boolean,
  count: number,
  error?: string,
): Promise<void> {
  await db().query(
    `INSERT INTO benchmark_refreshes (source_id, ok, values_in, error) VALUES ($1,$2,$3,$4)`,
    [sourceId, ok, count, error ?? null],
  );
}

/** Everything cached, for the client to merge over its bundled defaults. */
export async function readAll(): Promise<StoredValue[]> {
  await ensureSchema();
  const { rows } = await db().query(
    `SELECT metric, scope, scope_id, value, unit, as_of, source_id, source, source_url, fetched_at
     FROM benchmark_values`,
  );
  return rows.map((r) => ({
    metric: r.metric,
    scope: r.scope,
    scopeId: r.scope_id,
    value: Number(r.value),
    unit: r.unit,
    asOf: r.as_of,
    sourceId: r.source_id,
    source: r.source,
    sourceUrl: r.source_url,
    fetchedAt: new Date(r.fetched_at).toISOString(),
  }));
}

/** What each source is doing, for the status panel. */
export async function readStatus(): Promise<
  Array<{
    id: string;
    publisher: string;
    describe: string;
    metrics: string[];
    configured: boolean;
    missing: string[];
    lastOk: string | null;
    lastRun: string | null;
    lastError: string | null;
    values: number;
  }>
> {
  await ensureSchema();
  const pool = db();
  const [{ rows: last }, { rows: counts }] = await Promise.all([
    pool.query(
      `SELECT DISTINCT ON (source_id) source_id, ok, error, ran_at
       FROM benchmark_refreshes ORDER BY source_id, ran_at DESC`,
    ),
    pool.query(`SELECT source_id, count(*)::int AS n FROM benchmark_values GROUP BY source_id`),
  ]);
  const { rows: oks } = await pool.query(
    `SELECT DISTINCT ON (source_id) source_id, ran_at
     FROM benchmark_refreshes WHERE ok ORDER BY source_id, ran_at DESC`,
  );

  const lastBy = new Map(last.map((r) => [r.source_id, r]));
  const okBy = new Map(oks.map((r) => [r.source_id, r]));
  const countBy = new Map(counts.map((r) => [r.source_id, r.n as number]));

  return SOURCES.map((s) => {
    const l = lastBy.get(s.id);
    const o = okBy.get(s.id);
    return {
      id: s.id,
      publisher: s.publisher,
      describe: s.describe,
      metrics: s.metrics,
      configured: isConfigured(s),
      missing: missingConfig(s),
      lastOk: o ? new Date(o.ran_at).toISOString() : null,
      lastRun: l ? new Date(l.ran_at).toISOString() : null,
      lastError: l && !l.ok ? (l.error ?? 'failed') : null,
      values: countBy.get(s.id) ?? 0,
    };
  });
}
