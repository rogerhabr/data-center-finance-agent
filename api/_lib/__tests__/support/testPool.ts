import { Pool } from 'pg';
import { newDb } from 'pg-mem';
import { SCHEMA } from '../../db.js';

/**
 * An empty database on the real DDL, for a test that needs one.
 *
 * By default this is pg-mem: in-process, no server, and the reason the database-backed
 * tests run anywhere. pg-mem is an emulator, though, and an emulator is a second
 * implementation of Postgres — which is the same defect as a second copy of a number. It
 * will differ somewhere, and where it differs the test is measuring the emulator.
 *
 * So the engine is a switch rather than a fixture. Set `POSTGRES_TEST_URL` and every test
 * that asks for a pool here runs against a real PostgreSQL server instead, with the same
 * assertions. Nothing is skipped and nothing is conditional: the suite is the same suite,
 * run against the other engine, and `npm run test:pg` is how it is run that way.
 *
 * Which engine ran is printed once per process, because a measurement that does not say
 * what it measured is the thing this repository keeps being bitten by.
 */

/**
 * Which engine the database tests are running on.
 *
 * Exported because one assertion legitimately differs between them — see the dedup test
 * in runStore.test.ts, where pg-mem's `INSERT ... ON CONFLICT DO NOTHING RETURNING`
 * reports a row it did not write. A test that has to know which engine it is on should
 * say so out loud, and assert the right thing for each, rather than assert the emulator's
 * behaviour and call it Postgres.
 */
export const DATABASE_ENGINE: 'postgres' | 'pg-mem' = process.env.POSTGRES_TEST_URL ? 'postgres' : 'pg-mem';

let announced = false;
function announce(engine: string): void {
  if (announced) return;
  announced = true;
  // eslint-disable-next-line no-console
  console.log(`database tests: ${engine}`);
}

/**
 * One pool per test process, in a schema of its own.
 *
 * Vitest runs test files in parallel workers against one server, so a shared schema would
 * have one file's reset truncating another file's fixtures — a flake that would look like
 * a bug in the code under test. The schema is named for the worker and put on the
 * connection's `search_path`, so the application's own unqualified SQL lands in it with
 * nothing in the application changed for the test.
 */
let real: Pool | null = null;
// Named for the worker both ways round, so it stays distinct whether vitest isolates
// files in processes (its default) or in threads, which share a pid.
const SCHEMA_NAME = `dcf_test_${process.pid}_${process.env.VITEST_WORKER_ID ?? process.env.VITEST_POOL_ID ?? '0'}`;

async function realPool(url: string): Promise<Pool> {
  if (!real) real = new Pool({ connectionString: url, options: `-c search_path=${SCHEMA_NAME}`, max: 4 });
  // Each pool handed out starts empty, and re-running the DDL every time means the DDL
  // itself is exercised on every call rather than once.
  await real.query(`DROP SCHEMA IF EXISTS ${SCHEMA_NAME} CASCADE`);
  await real.query(`CREATE SCHEMA ${SCHEMA_NAME}`);
  await real.query(SCHEMA);
  return real;
}

export async function freshPool(): Promise<Pool> {
  const url = process.env.POSTGRES_TEST_URL;
  if (url) {
    announce(`real PostgreSQL (${url.replace(/\/\/[^@/]*@/, '//')})`);
    return realPool(url);
  }
  announce('pg-mem (set POSTGRES_TEST_URL to run them against a real server)');
  const pool = new (newDb().adapters.createPg().Pool)() as unknown as Pool;
  await pool.query(SCHEMA);
  return pool;
}
