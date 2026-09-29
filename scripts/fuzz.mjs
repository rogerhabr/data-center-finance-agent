/**
 * Measure the engine's invariant failure rate over randomised cases.
 *
 * The target is stated in docs/sdlc/01-plan.md: fewer than one case per million
 * violating a stated invariant. That needs about 10^6 trials, and a model run
 * costs ~4 ms, so it needs workers — one process per core, each taking a
 * contiguous block of seeds.
 *
 *   npm run fuzz                    100k cases, the default sweep
 *   npm run fuzz -- --n 3200000     enough to demonstrate the target
 *   npm run fuzz -- --seed 12345    re-run one case and print its violations
 *   npm run fuzz -- --mutate        prove the harness can fail (see below)
 *   npm run fuzz:sizing             3k cases through the debt sizing, bounded
 *
 * Sizing has a mode rather than invariants in the main sweep because it costs sixteen
 * model runs a case: folding it in would put a 3.2M campaign out of reach, and it would
 * put two denominators into one rate. It gets its own record and its own bound, and the
 * bound is a weak one by construction — a few thousand cases is what a function costing
 * sixteen runs each can be asked for, and the run says so rather than implying better.
 *
 * The default sweep does **not** demonstrate one in a million and no longer says
 * it does. Zero failures in n scored cases bounds the rate below 3/n at 95%, so
 * 100k bounds it at about 3e-5 — thirty times the target. The run prints the
 * bound it supports and how many cases the target would need; the gate for
 * merging is that no case failed, which is a different and weaker statement.
 *
 * Seeds are contiguous integers rather than random draws, so a campaign is
 * reproducible in full and an interrupted one can be resumed at an offset.
 * SplitMix64 decorrelates adjacent seeds, which is why numbering them 1..N does
 * not produce correlated cases.
 */
/**
 * The failure rate the plan targets: fewer than one scored case per million.
 *
 * Basis: `derived` — it is a stated engineering goal in docs/sdlc/01-plan.md, not
 * a measured quantity. The bound a run supports is measured; this is what it is
 * measured against.
 */
const TARGET_RATE = 1e-6;

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { cpus } from 'node:os';
import { writeFileSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const run = promisify(execFile);

/** One block, as its own `tsx` process. Returns what it found. */
async function block(from, to, mutate, sizing) {
  const args = ['tsx', 'scripts/fuzz-worker.ts', '--from', String(from), '--to', String(to)];
  if (mutate) args.push('--mutate');
  if (sizing) args.push('--sizing');
  const { stdout } = await run('npx', args, { maxBuffer: 256 * 1024 * 1024 });
  return JSON.parse(stdout.trim().split('\n').pop());
}

  const arg = (name, fallback) => {
    const i = process.argv.indexOf(`--${name}`);
    return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
  };
  const mutate = process.argv.includes('--mutate');
  const sizing = process.argv.includes('--sizing');
  const single = arg('seed', null);
  // Sizing runs a fraction of the cases because each one costs about fifty model runs.
  const N = Number(arg('n', sizing ? '3000' : '100000'));
  const OFFSET = Number(arg('offset', '1'));

  if (single) {
    // One case, in full, for reproducing a reported failure.
    const one = await block(Number(single), Number(single) + 1, false, sizing);
    console.log(`seed ${single}: ${one.found.length} violation(s)`);
    for (const v of one.found) console.log(`  [${v.id}] ${v.detail}`);
    process.exit(one.found.length ? 1 : 0);
  }

  /** The commit the workers will load their modules from, captured before any of them start. */
  const startedAt = (() => {
    try {
      return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    } catch {
      return null;
    }
  })();

  const workers = Math.max(1, Math.min(cpus().length, 8));
  const per = Math.ceil(N / workers);
  const started = Date.now();
  console.log(`\n${sizing ? 'sizing ' : 'fuzzing '}${N.toLocaleString()} cases across ${workers} workers, seeds ${OFFSET}..${OFFSET + N - 1}${mutate ? '  [MUTATE: corrupting 1 in 1000]' : ''}\n`);

  const results = await Promise.all(
    Array.from({ length: workers }, (_, i) => {
      const from = OFFSET + i * per;
      const to = Math.min(OFFSET + N, from + per);
      return block(from, to, mutate, sizing);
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
  /**
   * The bound the run actually supports, not the point estimate.
   *
   * `rate < 1e-6` was the pass test, and with no failures the rate is exactly
   * zero, so ten clean cases satisfied it as well as ten million. Zero events in
   * n trials bounds the rate below 3/n at 95% — the rule of three — and that is
   * the number a reviewer is entitled to. With failures observed the bound is a
   * one-sided normal approximation, which is looser than exact but never
   * flattering.
   *
   * A hundred thousand scored cases bound the rate at about 3e-5. Claiming 1e-6
   * from them is claiming thirty times what was measured.
   */
  const bound95 =
    scored === 0
      ? Number.POSITIVE_INFINITY
      : failingSeeds.size === 0
        ? 3 / scored
        : rate + 1.645 * Math.sqrt((rate * (1 - rate)) / scored);
  const neededScored = Math.ceil(3 / TARGET_RATE);

  console.log(`rate       ${rate.toExponential(3)}   target < ${TARGET_RATE.toExponential(0)}`);
  console.log(
    `bound      < ${bound95.toExponential(3)} at 95% ` +
      `(${failingSeeds.size === 0 ? 'rule of three' : 'normal approximation'} on ${scored.toLocaleString()} scored)`,
  );
  console.log(`supports   1 in ${bound95 > 0 && Number.isFinite(bound95) ? Math.floor(1 / bound95).toLocaleString() : '0'}`);
  console.log(`accuracy   ${((1 - rate) * 100).toFixed(6)}% observed, >= ${((1 - Math.min(1, bound95)) * 100).toFixed(6)}% at 95%\n`);

  if (byId.size) {
    console.log('by invariant:\n');
    for (const [id, list] of [...byId].sort((a, b) => b[1].length - a[1].length)) {
      const seeds = [...new Set(list.map((f) => f.seed))];
      console.log(`  ${id.padEnd(6)} ${String(seeds.length).padStart(7)} cases   e.g. seed ${seeds[0]}`);
      console.log(`         ${list[0].detail.slice(0, 150)}`);
    }
    console.log('');
  }

  /*
   * What the record has to carry to be worth anything.
   *
   * A committed file saying "3,038,277 scored, 0 failing" cannot be checked by a
   * reader: a seed identifies a case only against a fixed generator, so a clean
   * run under generator v4 says nothing about v5, and neither figure says which
   * engine was measured. `rate: 0` is also the weakest line in the file — the
   * bound is the number a reviewer is entitled to, and recomputing the rule of
   * three by hand is not their job. So the record states the generator, the
   * bound it supports, the commit it was taken against and when.
   */
  const generators = [...new Set(results.map((r) => r.generator).filter((v) => v !== undefined))];
  /*
   * Read at the start of the run, not here.
   *
   * It used to be read where the record is written, which is wrong for any run long enough
   * to matter: block 1 of a sizing campaign took four hours, four commits landed while it
   * ran, and the record named the last of them though the workers had loaded their modules
   * from the first. A record that misattributes what it measured is worse than one with no
   * commit at all, because it looks checkable.
   */
  const commit = startedAt;

  mkdirSync('docs/sdlc', { recursive: true });
  writeFileSync(
    // Its own file. Writing a 3k sizing run over the 3.2M campaign's record would
    // replace a strong bound with a weak one and lose which was which.
    sizing ? 'docs/sdlc/fuzz-sizing-latest.json' : 'docs/sdlc/fuzz-latest.json',
    JSON.stringify(
      {
        ran, skipped, scored, failing: failingSeeds.size, rate, seconds,
        offset: OFFSET, mutate, mode: sizing ? 'sizing' : 'engine',
        /*
         * Which generator produced these seeds.
         *
         * Every worker imports the same module from the same checkout, so the array
         * branch below cannot fire today — it is recorded, not relied on. It is kept
         * because the failure it would catch is silent and expensive: a run split
         * across generator versions would aggregate cases that are not the same
         * population, and the merged bound would be meaningless while looking fine.
         */
        generator: generators.length === 1 ? generators[0] : generators,
        bound95: Number.isFinite(bound95) ? bound95 : null,
        supports: Number.isFinite(bound95) && bound95 > 0 ? Math.floor(1 / bound95) : null,
        commit,
        at: new Date().toISOString(),
        byInvariant: Object.fromEntries([...byId].map(([id, l]) => [id, { cases: new Set(l.map((f) => f.seed)).size, example: l[0] }])),
      },
      null, 2,
    ),
  );

  // Clean means no failing case was found, which is the gate for merging. It is
  // not the same as having demonstrated the target, and the message says which
  // of the two this run did.
  const clean = !mutate && failingSeeds.size === 0 && scored > 0;
  const pass = clean || (!mutate && rate < TARGET_RATE);
  const verdict = mutate
    ? (found.length
        ? 'MUTATE: the checker saw the corruption. The harness can fail.'
        : 'MUTATE: NOTHING SEEN — the harness is blind and its zeros mean nothing.')
    : scored === 0
      ? 'NOTHING SCORED — every case was refused, so this run measured nothing at all.'
      : bound95 < TARGET_RATE
        ? `PASS — below ${TARGET_RATE.toExponential(0)} at 95% on ${scored.toLocaleString()} scored cases.`
        : clean
          ? `CLEAN, BOUND ${bound95.toExponential(2)} — no failing case in ${scored.toLocaleString()} scored, ` +
            `which bounds the rate at 1 in ${Math.floor(1 / bound95).toLocaleString()}, not 1 in ${Math.floor(1 / TARGET_RATE).toLocaleString()}. ` +
            `Demonstrating the target needs about ${neededScored.toLocaleString()} scored cases: npm run fuzz${sizing ? ':sizing' : ''} -- --n ${Math.ceil(neededScored / Math.max(0.5, scored / Math.max(1, ran))).toLocaleString('en-US', { useGrouping: false })}`
          : `not yet — ${failingSeeds.size} failing cases to account for`;
  console.log(verdict);
  process.exit(mutate ? (found.length ? 0 : 1) : (pass ? 0 : 1));
