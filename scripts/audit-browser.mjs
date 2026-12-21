/**
 * Every browser audit, against a real build, in one command.
 *
 *   npm run audit:browser
 *
 * It builds, serves the build, runs each audit against it, and stops the server however
 * it ends. One command because the alternative is what this repository had: four things
 * to remember in order — build, start a preview, remember which port, run three scripts
 * — none of which was in CI, so for months nothing on screen was verified by anything
 * except somebody choosing to check. The audits were good; the orchestration was absent.
 *
 * The exit code is the worst of the audits: any gating finding fails the run.
 *
 * Each audit's own selftest, where it has one, stays a separate command. A detector that
 * has stopped matching reports zero findings exactly like a clean page, so `SELFTEST=1`
 * on the layout audit proves the detectors fire and is run deliberately rather than on
 * every build.
 */
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { binOf, npmArgv } from './run-ts.mjs';

/** Vite's own command line, run under this node so no shell or .cmd is involved. */
const VITE_CLI = binOf('vite');

const PORT = Number(process.env.PORT ?? 4299);
const SKIP_BUILD = process.argv.includes('--no-build');

/**
 * Run a command to completion, inheriting stdio, and return its exit code.
 *
 * Bounded, because an audit that hangs must say so itself. The first CI run of this
 * suite was cancelled by the job's own timeout-minutes after twenty minutes inside this
 * step, which tells you nothing: no audit is named, no step is marked failed, and the
 * logs are served from a host the sandbox cannot reach. A per-audit deadline turns the
 * same hang into a named failure with a time against it.
 */
const run = async (command, args, env = {}, timeoutMs = 360_000) => {
  const child = spawn(command, args, {
    stdio: 'inherit',
    env: { ...process.env, ...env },
  });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    child.kill('SIGKILL');
  }, timeoutMs);
  const [code] = await once(child, 'close');
  clearTimeout(timer);
  if (timedOut) {
    console.error(`\n  !! killed after ${Math.round(timeoutMs / 1000)}s — this audit hung\n`);
    return 124;
  }
  return code ?? 1;
};

if (!SKIP_BUILD) {
  console.log('\n=== build ===\n');
  const built = await run(process.execPath, npmArgv('run', 'build'));
  if (built !== 0) {
    console.error('\naudit:browser failed — the build did not succeed, so there is nothing to audit.\n');
    process.exit(built);
  }
}

console.log(`\n=== serving the build on ${PORT} ===\n`);
/*
 * stdio ignored, not piped.
 *
 * It was ['ignore', 'pipe', 'pipe'] and nothing ever read those pipes. A pipe nobody
 * drains fills, and a writer whose pipe is full blocks — so a server that logged enough
 * would wedge, and the open handles would keep this process alive after the audits had
 * finished. Locally vite preview says almost nothing and it never showed; the first CI
 * run sat in this step until the job timeout. Ignoring the output removes the failure
 * mode rather than making the buffer bigger.
 */
const server = spawn(process.execPath, [VITE_CLI, 'preview', '--port', String(PORT), '--strictPort'], {
  stdio: 'ignore',
  env: process.env,
  /*
   * Its own process group, so it can actually be killed.
   *
   * Vite is run as its own CLI under this node rather than through `npx`, which does not
   * resolve on Windows since Node stopped spawning .cmd files. That also removes the npx
   * wrapper this group once existed for — a SIGTERM to npx did not reach the
   * child it spawned: the audits would finish, this process would exit, and the server
   * would still be answering on the port. Locally that leaks a process and breaks the
   * next run's --strictPort. On a runner it is worse, because the step is not finished
   * until its whole process tree is, so a surviving server holds the step open — which
   * is the most likely reason the first CI run of this job sat here until the twenty
   * minute timeout and named nothing. Detaching gives the pair a group id, and killing
   * the negated pid takes both.
   */
  detached: true,
});

/*
 * Wait for the server to answer rather than sleeping a fixed time. A sleep that is
 * usually long enough produces an audit that usually runs, and a flake in CI is
 * indistinguishable from a finding.
 */
const ready = await (async () => {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    try {
      const response = await fetch(`http://localhost:${PORT}/`);
      if (response.ok) return true;
    } catch {
      /* not up yet */
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return false;
})();

let serverStopped = false;
const stopServer = () => {
  if (serverStopped) return;
  serverStopped = true;
  // The whole group: npx and the vite it wrapped. SIGKILL after a grace period, because
  // a server that ignores SIGTERM must not be able to outlive this run.
  try {
    process.kill(-server.pid, 'SIGTERM');
  } catch {
    /* already gone */
  }
  try {
    process.kill(-server.pid, 'SIGKILL');
  } catch {
    /* already gone, which is the point */
  }
};
process.on('exit', stopServer);
process.on('SIGINT', () => {
  stopServer();
  process.exit(130);
});

if (!ready) {
  console.error(`\naudit:browser failed — nothing answered on ${PORT} within 30s.\n`);
  stopServer();
  process.exit(1);
}

const audits = [
  ['layout', 'scripts/audit-layout.mjs'],
  ['landing', 'scripts/audit-landing.mjs'],
  ['sensitivity grid', 'scripts/verify-sensitivity.mjs'],
  ['cooling capacity', 'scripts/verify-cooling-capacity.mjs'],
  ['provenance grid', 'scripts/verify-provenance-grid.mjs'],
  ['cockpit', 'scripts/verify-cockpit.mjs'],
  // Last, because it is the slowest here: it drives seven separate cases through the
  // real app and two of them deliberately wait out the autosave debounce.
  ['autosave', 'scripts/audit-autosave.mjs'],
];

const results = [];
for (const [name, script] of audits) {
  console.log(`\n=== ${name} ===\n`);
  const started = Date.now();
  const code = await run('node', [script], { PORT: String(PORT) });
  results.push({ name, code, seconds: Math.round((Date.now() - started) / 1000) });
}

stopServer();

// Timings printed per audit, so the next slow run says which one rather than leaving it
// to be bisected by guesswork.
console.log('\n=== browser audits ===\n');
for (const { name, code, seconds } of results) {
  console.log(
    `  ${(code === 0 ? 'pass' : `FAIL (exit ${code})`).padEnd(16)} ${String(seconds).padStart(4)}s  ${name}`,
  );
}

const failed = results.filter((r) => r.code !== 0);
if (failed.length) {
  console.log(
    `\naudit:browser failed — ${failed.length} of ${results.length} browser audits reported a ` +
      'gating finding. Each printed its own detail above.\n',
  );
  process.exit(1);
}
console.log(`\naudit:browser passed — ${results.length} audits, no gating finding.\n`);
// Explicit, because anything still holding the event loop open would otherwise turn a
// finished run into a step that never returns — which is the shape of the failure this
// file was cancelled by.
process.exit(0);
