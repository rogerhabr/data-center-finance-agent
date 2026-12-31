/**
 * Rebuild the financials of saved models on the current engine.
 *
 *   POSTGRES_URL=... npx tsx scripts/rebuild/rebuild.ts --owner <email> --out <dir>
 *     -> <dir>/cases.json      inputs for the Excel parity gate (scripts/flex-parity)
 *     -> <dir>/rebuild.json    per model: old vs new headline figures, integrity
 *     -> <dir>/REBUILD.md      the same, for a reader
 *
 *   ... --apply --parity <dir>/parity/parity.json
 *     -> appends one model_versions row per model (inputs hydrated, results and
 *        checks recomputed) and refreshes models.inputs, in one transaction per
 *        model. Refuses unless that model passed every Excel parity case and
 *        every integrity identity.
 *
 * Nothing is deleted or overwritten in history: versions are append-only, so the
 * pre-rebuild state stays readable and restorable.
 */
import { execSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import { runChecks } from '../../src/engine/checks.js';
import { runModel } from '../../src/engine/model.js';
import type { ModelInputs, ModelResults } from '../../src/engine/types.js';
import { hydrate } from '../../src/state.js';
import { runIntegrity, type StoredResults } from '../../api/_lib/integrity.js';

const arg = (flag: string) => {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const ownerArg = arg('--owner');
if (!ownerArg) throw new Error('--owner <email> is required: whose cases to rebuild');
const owner = ownerArg.toLowerCase();
const out = arg('--out') ?? 'rebuild-out';
const apply = process.argv.includes('--apply');
const parityPath = arg('--parity');

const HEADLINE: Array<[string, (r: ModelResults) => number | null]> = [
  ['Funded cost', (r) => r.capex.total],
  ['Debt funded', (r) => r.debtFunded],
  ['Contract price used', (r) => r.effectivePriceUsdPerKwMonth],
  ['Equity IRR (with TV)', (r) => r.equityIrrWithTvPct],
  ['Project IRR (with TV)', (r) => r.projectIrrWithTvPct],
  ['Equity XIRR', (r) => r.equityReturnTiming?.xirrPct ?? null],
  ['Project NPV', (r) => r.projectNpv],
  ['Min DSCR (stabilised)', (r) => r.minDscrStabilised],
  ['Exit equity value', (r) => r.exitEquityValue],
  ['Levelised capacity cost', (r) => r.levelisedCostUsdPerKwMonth],
];

const fmt = (v: number | null | undefined) =>
  v === null || v === undefined || !Number.isFinite(v) ? 'n/a' : Math.abs(v) >= 1000 ? Math.round(v).toLocaleString('en-US') : v.toFixed(4);

async function main() {
  const url = process.env.POSTGRES_URL;
  if (!url) throw new Error('POSTGRES_URL is not set.');
  const client = new pg.Client({ connectionString: url, ssl: url.includes('localhost') ? undefined : { rejectUnauthorized: true } });
  await client.connect();
  mkdirSync(out, { recursive: true });
  const sha = (() => {
    try {
      return execSync('git rev-parse --short HEAD').toString().trim();
    } catch {
      return 'unknown';
    }
  })();
  const appVersion = `rebuild-${new Date().toISOString().slice(0, 10)}-${sha}`;

  try {
    const { rows: models } = await client.query(
      `SELECT m.id, m.name, m.owner_oid, m.owner_email, m.inputs,
              (SELECT v.results FROM model_versions v WHERE v.model_id = m.id ORDER BY v.saved_at DESC LIMIT 1) AS last_results
         FROM models m WHERE lower(m.owner_email) = $1 ORDER BY m.name`,
      [owner],
    );
    if (!models.length) throw new Error(`No models owned by ${owner}.`);

    const parity: Array<{ name: string; flexes: Array<{ pass: boolean }> }> | null = parityPath
      ? JSON.parse(readFileSync(parityPath, 'utf8'))
      : null;

    const report = [];
    const cases = [];
    for (const m of models) {
      const inputs: ModelInputs = hydrate(m.inputs as Partial<ModelInputs>);
      const results = runModel(inputs);
      const checks = runChecks(inputs, results);
      const integrity = runIntegrity(inputs, results as unknown as StoredResults);
      const old = m.last_results as ModelResults | null;
      const headline = HEADLINE.map(([label, f]) => {
        const before = old ? (() => { try { return f(old); } catch { return null; } })() : null;
        const after = f(results);
        return { label, before, after };
      });
      const integrityFails = integrity.filter((c) => c.status === 'fail');
      const parityCase = parity?.find((c) => c.name === m.name);
      const parityPass = parityCase ? parityCase.flexes.every((f) => f.pass) : null;
      report.push({
        id: m.id,
        name: m.name,
        headline,
        integrity,
        integrityFails: integrityFails.length,
        parity: parityCase ? `${parityCase.flexes.filter((f) => f.pass).length}/${parityCase.flexes.length}` : 'not run',
        parityPass,
      });
      cases.push({ name: m.name, inputs });

      if (apply) {
        if (parityPass !== true || integrityFails.length) {
          console.log(`SKIP  ${m.name}: parity ${parityPass === null ? 'not run' : parityPass ? 'pass' : 'FAIL'}, ${integrityFails.length} integrity failure(s)`);
          continue;
        }
        await client.query('BEGIN');
        try {
          await client.query(`UPDATE models SET inputs = $2, updated_at = now() WHERE id = $1`, [m.id, JSON.stringify(inputs)]);
          await client.query(
            `INSERT INTO model_versions
               (model_id, model_name, owner_oid, owner_email, owner_name, app_version, inputs, results, checks)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
            [m.id, m.name, m.owner_oid, m.owner_email, 'Engine rebuild', appVersion,
             JSON.stringify(inputs), JSON.stringify(results), JSON.stringify(checks)],
          );
          await client.query('COMMIT');
          console.log(`WROTE ${m.name}`);
        } catch (error) {
          await client.query('ROLLBACK');
          throw error;
        }
      }
    }

    writeFileSync(join(out, 'cases.json'), JSON.stringify(cases));
    writeFileSync(join(out, 'rebuild.json'), JSON.stringify(report, null, 1));
    const md = [
      `# Engine rebuild — ${owner}`,
      ``,
      `${appVersion} · ${apply ? 'APPLIED' : 'dry run (nothing written)'} · ${models.length} model(s)`,
      ``,
      ...report.flatMap((r) => [
        `## ${r.name}`,
        ``,
        `Excel parity: ${r.parity} · integrity failures: ${r.integrityFails}`,
        ``,
        `| Metric | Last saved | Rebuilt | Change |`,
        `|---|---:|---:|---:|`,
        ...r.headline.map((h) => {
          const delta = h.before !== null && h.after !== null ? h.after - h.before : null;
          return `| ${h.label} | ${fmt(h.before)} | ${fmt(h.after)} | ${delta === null ? '' : fmt(delta)} |`;
        }),
        ``,
        ...r.integrity.filter((c) => c.status !== 'pass').map((c) => `- **${c.status.toUpperCase()}** ${c.label}: ${c.detail}`),
        ``,
      ]),
    ].join('\n');
    writeFileSync(join(out, 'REBUILD.md'), md);
    console.log(md);
  } finally {
    await client.end();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
