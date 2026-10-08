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

const PORT = Number(process.env.PORT ?? 4299);
const SKIP_BUILD = process.argv.includes('--no-build');

/** Run a command to completion, inheriting stdio, and return its exit code. */
const run = async (command, args, env = {}) => {
  const child = spawn(command, args, {
    stdio: 'inherit',
    env: { ...process.env, ...env },
  });
  const [code] = await once(child, 'close');
  return code ?? 1;
};

if (!SKIP_BUILD) {
  console.log('\n=== build ===\n');
  const built = await run('npm', ['run', 'build']);
  if (built !== 0) {
    console.error('\naudit:browser failed — the build did not succeed, so there is nothing to audit.\n');
    process.exit(built);
  }
}

console.log(`\n=== serving the build on ${PORT} ===\n`);
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], {
  stdio: ['ignore', 'pipe', 'pipe'],
  env: process.env,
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

const stopServer = () => {
  if (!server.killed) server.kill('SIGTERM');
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
];

const results = [];
for (const [name, script] of audits) {
  console.log(`\n=== ${name} ===\n`);
  const code = await run('node', [script], { PORT: String(PORT) });
  results.push({ name, code });
}

stopServer();

console.log('\n=== browser audits ===\n');
for (const { name, code } of results) {
  console.log(`  ${code === 0 ? 'pass' : `FAIL (exit ${code})`}  ${name}`);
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
