/**
 * Measure the engine's invariant failure rate over randomised cases.
 *
 * The target is stated in docs/sdlc/01-plan.md: fewer than one case per million
 * violating a stated invariant. That needs about 10^6 trials, and a model run
 * costs ~4 ms, so it needs workers — one process per core, each taking a
 * contiguous block of seeds.
 *
 *   npm run fuzz                    100k cases, the default sweep
 *   npm run fuzz -- --n 1000000     the full campaign
 *   npm run fuzz -- --seed 12345    re-run one case and print its violations
 *   npm run fuzz -- --mutate        prove the harness can fail (see below)
 *
 * Seeds are contiguous integers rather than random draws, so a campaign is
 * reproducible in full and an interrupted one can be resumed at an offset.
 * SplitMix64 decorrelates adjacent seeds, which is why numbering them 1..N does
 * not produce correlated cases.
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { cpus } from 'node:os';
import { writeFileSync, mkdirSync } from 'node:fs';

const run = promisify(execFile);

/** One block, as its own `tsx` process. Returns what it found. */
async function block(from, to, mutate) {
  const args = ['tsx', 'scripts/fuzz-worker.ts', '--from', String(from), '--to', String(to)];
  if (mutate) args.push('--mutate');
  const { stdout } = await run('npx', args, { maxBuffer: 256 * 1024 * 1024 });
  return JSON.parse(stdout.trim().split('\n').pop());
}

  const arg = (name, fallback) => {
    const i = process.argv.indexOf(`--${name}`);
    return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
  };
  const mutate = process.argv.includes('--mutate');
  const single = arg('seed', null);
  const N = Number(arg('n', '100000'));
  const OFFSET = Number(arg('offset', '1'));

  if (single) {
    // One case, in full, for reproducing a reported failure.
    const one = await block(Number(single), Number(single) + 1, false);
    console.log(`seed ${single}: ${one.found.length} violation(s)`);
    for (const v of one.found) console.log(`  [${v.id}] ${v.detail}`);
    process.exit(one.found.length ? 1 : 0);
  }

  const workers = Math.max(1, Math.min(cpus().length, 8));
  const per = Math.ceil(N / workers);
  const started = Date.now();
  console.log(`\nfuzzing ${N.toLocaleString()} cases across ${workers} workers, seeds ${OFFSET}..${OFFSET + N - 1}${mutate ? '  [MUTATE: corrupting 1 in 1000]' : ''}\n`);

  const results = await Promise.all(
    Array.from({ length: workers }, (_, i) => {
      const from = OFFSET + i * per;
      const to = Math.min(OFFSET + N, from + per);
      return block(from, to, mutate);
    }),
  );

  const ran = results.reduce((a, r) => a + r.ran, 0);
  const skipped = results.reduce((a, r) => a + (r.skipped ?? 0), 0);
  const scored = ran - skipped;
  const found = results.flatMap((r) => r.found);
  const seconds = (Date.now() - started) / 1000;

  // A case can break several invariants at once; the rate is over failing cases,
  // not over violations, or one bad case would look like several.
  const failingSeeds = new Set(found.map((f) => f.seed));
  const rate = scored > 0 ? failingSeeds.size / scored : 0;

  const byId = new Map();
  for (const f of found) {
    if (!byId.has(f.id)) byId.set(f.id, []);
    byId.get(f.id).push(f);
  }

  console.log(`ran        ${ran.toLocaleString()} cases in ${seconds.toFixed(1)}s  (${Math.round(ran / seconds).toLocaleString()}/s)`);
  console.log(`skipped    ${skipped.toLocaleString()} the product refuses (stop-level advice)`);
  console.log(`scored     ${scored.toLocaleString()} cases`);
  console.log(`failing    ${failingSeeds.size.toLocaleString()} cases`);
  console.log(`rate       ${rate.toExponential(3)}   target < 1e-6`);
  console.log(`accuracy   ${((1 - rate) * 100).toFixed(6)}%\n`);

  if (byId.size) {
    console.log('by invariant:\n');
    for (const [id, list] of [...byId].sort((a, b) => b[1].length - a[1].length)) {
      const seeds = [...new Set(list.map((f) => f.seed))];
      console.log(`  ${id.padEnd(6)} ${String(seeds.length).padStart(7)} cases   e.g. seed ${seeds[0]}`);
      console.log(`         ${list[0].detail.slice(0, 150)}`);
    }
    console.log('');
  }

  mkdirSync('docs/sdlc', { recursive: true });
  writeFileSync(
    'docs/sdlc/fuzz-latest.json',
    JSON.stringify(
      {
        ran, skipped, scored, failing: failingSeeds.size, rate, seconds,
        offset: OFFSET, mutate,
        byInvariant: Object.fromEntries([...byId].map(([id, l]) => [id, { cases: new Set(l.map((f) => f.seed)).size, example: l[0] }])),
      },
      null, 2,
    ),
  );

  const pass = !mutate && rate < 1e-6;
  console.log(mutate
    ? (found.length ? 'MUTATE: the checker saw the corruption. The harness can fail.' : 'MUTATE: NOTHING SEEN — the harness is blind and its zeros mean nothing.')
    : (pass ? 'PASS — below 1e-6' : `not yet — ${failingSeeds.size} failing cases to account for`));
  process.exit(mutate ? (found.length ? 0 : 1) : (pass ? 0 : 1));
