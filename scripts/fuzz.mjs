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
 * A run is resumable. The range is cut into chunks of a few minutes each, every
 * finished chunk is appended to `.fuzz-checkpoints/`, and re-running the identical
 * command picks up the chunks that are missing. So an interrupted run costs the chunks
 * that were in flight rather than everything it had measured — which matters in an
 * ephemeral container, where three restarts in one evening destroyed two long blocks
 * that had reported nothing. `--chunk N` sizes the chunk, `--checkpoint <path>` moves
 * the file, and `--restart` discards it. A mutation run is never checkpointed, because
 * it measures the harness rather than the engine.
 *
 * Resuming aggregates cases measured at different times, so it carries the same refusal
 * the campaign merge does: a checkpoint written against a different engine is rejected
 * whole rather than filtered, because a block with two engines in its denominator is not
 * a measurement of either.
 *
 * Sizing has a mode rather than invariants in the main sweep because it costs sixteen
 * model runs a case: folding it in would put a 3.2M campaign out of reach, and it would
 * put two denominators into one rate. It gets its own record and its own bound, and the
 * bound is a weak one by construction — a few thousand cases is what a function costing
 * sixteen runs each can be asked for, and the run says so rather than implying better.
 *
 * **This is a detection run, not a bound.** It exists to find a broken accounting
 * identity, and the measurement of 2026-10-22 is that it finds one almost
 * immediately or not at all: across six deliberate engine defects, every one the
 * invariants caught failed on 82% to 100% of scored cases — 1,485 to 1,817 out of
 * 1,817. Detection saturates by about the fiftieth case. The default was 100,000,
 * which spent 144 seconds and four cores to learn the same thing as 2,000 spends
 * 19 seconds learning, and reset on every change to src/engine.
 *
 * The campaign that chased one in a million is retired, and `docs/sdlc/05-deploy.md`
 * records why. It never reached its target: every run ever recorded bounds the rate
 * near 1 in 30,000, three earlier campaigns closed at 86,000, 8,000 and zero scored
 * cases, and the bound was never a number anybody acted on. Zero failures in n
 * scored cases bounds the rate below 3/n at 95%, so the bound is still printed —
 * it is honest and it costs nothing — but it is no longer a target to be chased
 * and the gate is that no case failed.
 *
 * The same measurement found the invariants' real limit: of those six defects, the
 * engine suite caught 6 and the invariants 4, a strict subset. Two — a capex total
 * missing its fee, and a month that does not sum to its year — were caught only by
 * the unit tests. The invariants are a cheap second opinion on the identities, not
 * the thing standing between a defect and a reader.
 *
 * Seeds are contiguous integers rather than random draws, so a campaign is
 * reproducible in full and an interrupted one can be resumed at an offset.
 * SplitMix64 decorrelates adjacent seeds, which is why numbering them 1..N does
 * not produce correlated cases.
 */
/**
 * The smallest denominator a run may report a clean sweep over.
 *
 * Not a target rate. `rate < 1e-6` used to be the pass test and it was satisfied by
 * ten clean cases as well as by ten million, because with no failures the rate is
 * exactly zero; the campaign that was meant to earn the 1e-6 claim is retired
 * (see the header and docs/sdlc/05-deploy.md). What replaces it is the only thing
 * a sweep can honestly gate on: no case failed, and enough cases were actually
 * scored for that to mean something.
 *
 * Basis: `derived`. 1,000 scored cases is half the default run's own yield, so a
 * population that falls below it has been gutted by the generator or the advice
 * filter rather than merely trimmed — which is the failure this exists to catch.
 * `npm run fuzz` once reported six-nines accuracy over ZERO scored cases.
 */
const MIN_SCORED = 1_000;

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { cpus } from 'node:os';
import { appendFileSync, existsSync, readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname } from 'node:path';
import { execFileSync } from 'node:child_process';
import { tsxArgv } from './run-ts.mjs';

const run = promisify(execFile);

/** One block, as its own `tsx` process. Returns what it found. */
async function block(from, to, mutate, sizing) {
  const args = tsxArgv('scripts/fuzz-worker.ts', '--from', String(from), '--to', String(to));
  if (mutate) args.push('--mutate');
  if (sizing) args.push('--sizing');
  const { stdout } = await run(process.execPath, args, { maxBuffer: 256 * 1024 * 1024 });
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
  const N = Number(arg('n', sizing ? '3000' : '2000'));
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
  const started = Date.now();

  /**
   * The engine the workers will load, for the checkpoint to key on.
   *
   * The last commit touching `src` or `scripts`, not HEAD, for the same reason the
   * campaign merge uses it: a record committed between blocks moves HEAD without
   * changing anything being measured.
   */
  const engineCommit = (() => {
    try {
      return execFileSync('git', ['log', '-1', '--format=%H', '--', 'src', 'scripts'], {
        encoding: 'utf8',
      }).trim();
    } catch {
      return null;
    }
  })();

  /**
   * What the measurement actually depends on, hashed — not the last commit that touched a
   * directory.
   *
   * The checkpoint used to be keyed on `git log -1 -- src scripts`, which is wrong in both
   * directions.
   *
   * It is too broad. A campaign takes days, and in that time there is other work to do on
   * the application: a stylesheet, a component, a doc. None of it can change what a fuzz
   * case yields — the worker imports `src/engine/**` and nothing else — but every one of
   * them moved that commit and invalidated every chunk in flight. The choice it forced was
   * between never touching the repository for days and throwing the campaign away, which
   * is not a choice a guard should impose to do a job it can do precisely.
   *
   * And it is too narrow, which is the serious half. It reads the git history and never
   * looks at the working tree, so an *uncommitted* edit to `src/engine/model.ts` was
   * invisible: the engine could change under a running campaign and the resume would
   * cheerfully aggregate cases from before and after it. The guard existed to make exactly
   * that impossible and did not.
   *
   * A content hash of the files the worker loads fixes both. It ignores what cannot matter,
   * it catches what can whether committed or not, and it is checkable — two runs of the
   * same code produce the same fingerprint. Tests are excluded because they are not loaded
   * by the worker and adding one must not invalidate a campaign. The git commit is still
   * recorded, for a reviewer who wants to find the code, but it is not what is gated on.
   *
   * DO NOT TEACH THIS TO IGNORE COMMENTS. It hashes raw bytes, so editing a comment in
   * src/engine/** invalidates a campaign that is in fact still valid, and the paragraph above
   * says this hash "ignores what cannot matter" - so the obvious next step is to strip comments
   * before hashing. That was considered on 29 Dec 2026 and deliberately rejected.
   *
   * This guard has exactly one job: never aggregate two different engines into one denominator.
   * Its failure modes are not symmetric. Over-sensitive costs a re-run - 2,000 cases in about
   * sixteen seconds. Under-sensitive silently reports a clean rate for code that was never
   * measured, which is the defect the guard exists to prevent. A comment stripper has to be
   * right about `//` inside a string, about block comments inside regex literals and template
   * literals, and about every future syntax; get any of it wrong and two genuinely different
   * engines hash the same. Trading a sixteen-second annoyance for that risk is a bad trade, and
   * the TypeScript compiler API would be correct but puts a parser inside the integrity check.
   *
   * If the re-runs ever become the reason someone skips re-measuring, fix that by making the
   * re-run cheaper or automatic, not by making the hash cleverer.
   */
  const engineFingerprint = (() => {
    const files = [];
    const walk = (dir) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        if (e.isDirectory()) {
          if (e.name !== '__tests__') walk(`${dir}/${e.name}`);
        } else if (/\.(ts|mjs|js)$/.test(e.name) && !e.name.endsWith('.test.ts')) {
          files.push(`${dir}/${e.name}`);
        }
      }
    };
    walk('src/engine');
    files.push('scripts/fuzz-worker.ts');
    const h = createHash('sha256');
    for (const f of files.sort()) {
      h.update(f);
      /*
       * LINE ENDINGS NORMALISED, AND ONLY LINE ENDINGS.
       *
       * This hashed raw bytes, so on a Windows checkout it keyed on CRLF as much as on the engine.
       * Measured on 30 Dec: recomputing the fingerprint from git's own blobs gives 7546e2346ddf5d54
       * at both the #134 merge and ten commits later, with no file under src/engine changed between
       * them - while fuzz-latest.json had recorded dd048ac2134948da since #134. The recorded hash
       * never matched the committed engine, because it was measured over working-tree bytes that
       * differed from what git stores by nothing but \r. The guard's one job is to never aggregate
       * two different engines into one denominator, and it was refusing resumes over the platform.
       *
       * THIS IS NOT THE OPTIMISATION THIS FILE WARNS AGAINST. The note above is about teaching the
       * hash to ignore COMMENTS, which needs a parser inside an integrity check and is wrong about
       * `//` in strings, block comments in regex literals, and every future syntax. Normalising
       * \r\n is total, needs no parser, cannot be wrong about a token, and removes a difference
       * that is not a difference in the engine. It still changes on any change to the code.
       */
      h.update(readFileSync(f, 'utf8').replace(/\r\n/g, '\n'));
    }
    return h.digest('hex').slice(0, 16);
  })();

  /**
   * Small chunks with a checkpoint, so a killed run keeps what it measured.
   *
   * A run used to hand each worker a quarter of the range and print one line at the
   * end. That makes a run all-or-nothing: an ephemeral container reclaimed this
   * session three times in one evening, and a 400,000-seed block and then a
   * 200,000-seed block each died having printed nothing but their header. Hours of
   * measurement, gone, twice — and the second time after the block had already been
   * halved in response to the first.
   *
   * Shrinking the block is the wrong lever, because it trades the bound for
   * survivability and there is no size that is both worth running and certain to
   * finish. So the range is cut into chunks that each take minutes, every finished
   * chunk is appended to a checkpoint file, and re-running the same command skips the
   * chunks already recorded. What a restart costs is now the chunks in flight rather
   * than everything since the run started.
   *
   * The chunk is sized so one is a few minutes of one worker: sizing measures about
   * seven cases a second per worker, the main sweep a few hundred.
   */
  const CHUNK = Number(arg('chunk', sizing ? '2000' : '25000'));
  const checkpointPath = arg(
    'checkpoint',
    `.fuzz-checkpoints/${sizing ? 'sizing' : 'engine'}-${OFFSET}-${N}.jsonl`,
  );

  /** Chunk boundaries, derived from the range alone so a resumed run cuts it identically. */
  const chunks = [];
  for (let f = OFFSET; f < OFFSET + N; f += CHUNK) {
    chunks.push([f, Math.min(OFFSET + N, f + CHUNK)]);
  }
  const key = (f, t) => `${f}-${t}`;

  /**
   * What the checkpoint already holds — and the two reasons to refuse all of it.
   *
   * Resuming is a way to aggregate cases measured at different times, which is exactly
   * what the campaign merge refuses when the generator or the engine has moved. The
   * same discipline has to apply here or resumability becomes a quiet way to merge two
   * populations, or two engines, inside a single block. So a checkpoint whose records
   * disagree with the current generator or engine is refused whole rather than filtered:
   * a partially-valid checkpoint is not a thing worth having.
   *
   * An unparseable line is tolerated and counted. The last line can be torn by a kill
   * mid-append, and the cost of ignoring it is re-running one chunk, because records are
   * keyed by range and a re-run replaces rather than adds.
   */
  const done = new Map();
  let torn = 0;
  const stale = [];
  if (!mutate && existsSync(checkpointPath)) {
    for (const line of readFileSync(checkpointPath, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      let rec;
      try {
        rec = JSON.parse(line);
      } catch {
        torn += 1;
        continue;
      }
      if (rec.engine !== engineFingerprint) stale.push(`engine ${String(rec.engine).slice(0, 12)}`);
      else done.set(key(rec.from, rec.to), rec);
    }
  }
  const restart = process.argv.includes('--restart');
  if (stale.length > 0 && !restart) {
    console.error(
      `\nrefusing to resume: ${checkpointPath} holds ${stale.length} chunk(s) measured against a ` +
        `different engine (${[...new Set(stale)].join(', ')}), and this run would measure ` +
        `${engineFingerprint}. Aggregating them would put two engines in one ` +
        `denominator.\n\nRe-run with --restart to discard the checkpoint and measure the range ` +
        `again, which is the honest option and costs only time.\n`,
    );
    process.exit(2);
  }
  /*
   * `--restart` discards the whole checkpoint, which is what it says it does.
   *
   * It first only skipped the refusal, so the records whose commit happened to match were
   * still resumed — a partial resume wearing the word restart, and the one case where the
   * flag is reached is the case where mixing engines is already the concern. Whatever is
   * left is re-measured from nothing.
   */
  if (restart && done.size + stale.length > 0) {
    console.log(`--restart: discarding ${done.size + stale.length} recorded chunk(s) in ${checkpointPath}`);
    done.clear();
    if (existsSync(checkpointPath)) writeFileSync(checkpointPath, '');
  }

  /*
   * Records are keyed by seed range, so a resume at a different --chunk matches none of
   * them and re-measures the range. That is correct rather than harmful — nothing is
   * double counted, because the aggregate reads only the current granularity — but it
   * silently throws away work, so it says so.
   *
   * They are then dropped from the map. Left in, they counted towards "already done" and
   * towards the progress percentage while in fact being about to be re-run, so both
   * counters described a state that was not the one the run was in. The file keeps them,
   * so a later resume at the original chunk size still uses them.
   */
  const onGrid = new Set(chunks.map(([f, t]) => key(f, t)));
  const offGrid = [...done.keys()].filter((k) => !onGrid.has(k));
  for (const k of offGrid) done.delete(k);

  const todo = chunks.filter(([f, t]) => !done.has(key(f, t)));
  console.log(
    `\n${sizing ? 'sizing ' : 'fuzzing '}${N.toLocaleString()} cases across ${workers} workers, ` +
      `seeds ${OFFSET}..${OFFSET + N - 1}${mutate ? '  [MUTATE: corrupting 1 in 1000]' : ''}`,
  );
  console.log(
    `${chunks.length} chunks of ${CHUNK.toLocaleString()}` +
      (mutate
        ? '  [not checkpointed: a mutation run measures the harness]'
        : `, ${done.size} already done${torn > 0 ? `, ${torn} torn line(s) ignored` : ''}` +
          `\ncheckpoint  ${checkpointPath}`),
  );
  if (offGrid.length > 0) {
    console.log(
      `note: ${offGrid.length} recorded chunk(s) are at a different chunk size, so this run ` +
        'does not use them. Resume with the same --chunk to.',
    );
  }
  if (todo.length === 0 && done.size > 0) console.log('nothing left to run — reporting the checkpoint');
  console.log('');

  if (!mutate) mkdirSync(dirname(checkpointPath), { recursive: true });

  /*
   * A pool rather than one worker per quarter: chunks are handed out as workers free up,
   * so a slow chunk does not leave three cores idle at the end of the run.
   */
  let next = 0;
  let finished = 0;
  const takeChunk = async () => {
    while (next < todo.length) {
      const [f, t] = todo[next];
      next += 1;
      const at = Date.now();
      /*
       * One chunk's crash must not take the block down.
       *
       * A rejected `block()` used to propagate through `Promise.all` and kill the parent
       * before the completeness check below, so a single worker dying — out of memory, a
       * failure to spawn — discarded whatever the other three had in flight and the
       * "chunks did not complete" path was unreachable. An exception *inside* a case is
       * already a finding, reported as THROW by the worker; this is the worker process
       * itself failing, which is not a measurement and must not be recorded as one. The
       * chunk simply stays unrecorded, so it is missing at the end and a resume re-runs it.
       */
      let r;
      try {
        r = await block(f, t, mutate, sizing);
      } catch (error) {
        console.error(
          `  chunk seeds ${f.toLocaleString()}..${(t - 1).toLocaleString()} FAILED TO RUN: ` +
            `${String(error?.message ?? error).slice(0, 200)}`,
        );
        continue;
      }
      const rec = {
        from: f,
        to: t,
        ran: r.ran,
        skipped: r.skipped ?? 0,
        found: r.found,
        generator: r.generator,
        // What is gated on: a hash of src/engine/** and the worker, so an irrelevant
        // change does not invalidate the chunk and a relevant one cannot hide.
        engine: engineFingerprint,
        // Provenance only, so a reviewer can find the code. Not compared.
        commit: engineCommit,
        seconds: (Date.now() - at) / 1000,
      };
      if (!mutate) appendFileSync(checkpointPath, `${JSON.stringify(rec)}\n`);
      done.set(key(f, t), rec);
      finished += 1;
      // Progress on stdout, so a run that is killed still shows in its log how far it got.
      const pct = ((done.size / chunks.length) * 100).toFixed(1);
      console.log(
        `  chunk ${String(finished).padStart(4)}/${todo.length}  seeds ${f.toLocaleString()}..${(t - 1).toLocaleString()}  ` +
          `${rec.found.length > 0 ? `${rec.found.length} violation(s)` : 'clean'}  ${rec.seconds.toFixed(0)}s  [${pct}% of block]`,
      );
    }
  };
  await Promise.all(Array.from({ length: workers }, takeChunk));

  const missing = chunks.filter(([f, t]) => !done.has(key(f, t)));
  if (missing.length > 0) {
    /*
     * Exit 3 means "incomplete, resume me", and it is its own code deliberately.
     *
     * A block that finished and found a violating case also exits non-zero, so a
     * supervisor looping on any failure would re-run a complete block for ever: every
     * retry would find all chunks done, report the same finding, and fail again. The two
     * outcomes need different codes because the correct response to them is opposite —
     * one is run it again, the other is stop and read what it found.
     */
    console.error(`\n${missing.length} chunk(s) did not complete — re-run the same command to finish them\n`);
    process.exit(3);
  }
  const results = chunks.map(([f, t]) => done.get(key(f, t)));

  const ran = results.reduce((a, r) => a + r.ran, 0);
  const skipped = results.reduce((a, r) => a + (r.skipped ?? 0), 0);
  const scored = ran - skipped;
  const found = results.flatMap((r) => r.found);
  /**
   * How long the block took, not how long this invocation took.
   *
   * A resumed run's wall clock covers only the chunks it happened to pick up, so
   * reporting it would understate a block that took three attempts to finish — and the
   * campaign sums these to state its own hours. Summing the chunks' own measured time and
   * dividing by the worker count reconstructs the wall time the block would have taken in
   * one sitting, which is the figure that means something. `wallSeconds` is this
   * invocation, kept separate so neither has to stand in for the other.
   */
  const workerSeconds = results.reduce((a, r) => a + (r.seconds ?? 0), 0);
  const seconds = workerSeconds / workers;
  const wallSeconds = (Date.now() - started) / 1000;

  // A case can break several invariants at once; the rate is over failing cases,
  // not over violations, or one bad case would look like several.
  const failingSeeds = new Set(found.map((f) => f.seed));
  const rate = scored > 0 ? failingSeeds.size / scored : 0;

  const byId = new Map();
  for (const f of found) {
    if (!byId.has(f.id)) byId.set(f.id, []);
    byId.get(f.id).push(f);
  }

  console.log(
    `ran        ${ran.toLocaleString()} cases in ${seconds.toFixed(1)}s  (${Math.round(ran / seconds).toLocaleString()}/s)` +
      (Math.abs(wallSeconds - seconds) > 60
        ? `  [this invocation ${wallSeconds.toFixed(0)}s; the block was resumed]`
        : ''),
  );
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

  console.log(`rate       ${rate.toExponential(3)}`);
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
   * Read before any worker starts, never where the record is written.
   *
   * It used to be read at write time, which is wrong for any run long enough to matter:
   * block 1 of a sizing campaign took four hours, four commits landed while it ran, and
   * the record named the last of them though the workers had loaded their modules from
   * the first. A record that misattributes what it measured is worse than one with no
   * commit at all, because it looks checkable.
   *
   * It is the last commit touching `src` or `scripts` rather than HEAD, because a block
   * can now span several invocations and HEAD moves between them when a record is
   * committed. Every chunk in the checkpoint was verified to carry this same value before
   * being aggregated, so it describes the whole block rather than one attempt at it.
   * `head` is kept alongside for the checkout the last attempt ran from.
   */
  const commit = engineCommit;

  mkdirSync('docs/sdlc', { recursive: true });
  writeFileSync(
    /*
     * Each mode writes its own file.
     *
     * Writing a 3k sizing run over the 3.2M campaign's record would replace a strong
     * bound with a weak one and lose which was which. A mutation run is worse, and it
     * happened: `--mutate` reports a ~95% failure rate by design, and writing that over
     * the record left `fuzz-latest.json` — the artifact 05-deploy.md cites as the
     * recorded clean run — saying 4 failing in 4,498 scored. It was committed in that
     * state. The run itself was sound; what was wrong was that a deliberate corruption
     * and a measurement of the real engine shared one filename.
     */
    sizing
      ? 'docs/sdlc/fuzz-sizing-latest.json'
      : mutate
        ? 'docs/sdlc/fuzz-mutate-latest.json'
        : 'docs/sdlc/fuzz-latest.json',
    JSON.stringify(
      {
        ran, skipped, scored, failing: failingSeeds.size, rate, seconds,
        // The block ran as this many chunks, over however many invocations it took to
        // finish them. Both are recorded so a resumed block says that it was one.
        chunks: chunks.length, chunkSize: CHUNK, wallSeconds,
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
        // The fingerprint every chunk carried, which the campaign merge compares.
        engine: engineFingerprint,
        commit,
        head: startedAt,
        at: new Date().toISOString(),
        byInvariant: Object.fromEntries([...byId].map(([id, l]) => [id, { cases: new Set(l.map((f) => f.seed)).size, example: l[0] }])),
      },
      null, 2,
    ),
  );

  // Clean means no failing case was found, which is the gate for merging. It is
  // not the same as having demonstrated the target, and the message says which
  // of the two this run did.
  const enough = scored >= MIN_SCORED;
  const clean = !mutate && failingSeeds.size === 0 && enough;
  const verdict = mutate
    ? (found.length
        ? 'MUTATE: the checker saw the corruption. The harness can fail.'
        : 'MUTATE: NOTHING SEEN — the harness is blind and its zeros mean nothing.')
    : !enough
      ? `TOO FEW SCORED — ${scored.toLocaleString()} of ${ran.toLocaleString()} cases were scored, under the floor of ` +
        `${MIN_SCORED.toLocaleString()}. A sweep over this few measures almost nothing, and a clean sweep over none ` +
        'reads exactly like a clean engine. Fix the generator or the advice filter before reading the zeros above.'
      : clean
        ? `CLEAN — no failing case in ${scored.toLocaleString()} scored, which bounds the rate at ` +
          `1 in ${Math.floor(1 / bound95).toLocaleString()}. That bound is a by-product, not the point: this run's ` +
          'job is to catch a broken identity, and a broken identity fails most cases rather than one in a million.'
        : `not yet — ${failingSeeds.size} failing cases to account for`;
  console.log(verdict);
  process.exit(mutate ? (found.length ? 0 : 1) : (clean ? 0 : 1));
