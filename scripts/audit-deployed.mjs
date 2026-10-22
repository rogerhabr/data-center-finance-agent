import { readFileSync } from 'node:fs';

/**
 * What the deployed site actually sends, measured against the deployment config.
 *
 * Every other audit here measures the repository. This one measures the thing in front of
 * the reviewer, because the two are not the same claim: a header can be right in
 * vercel.json and absent in production, and a route can pass every test in the suite and
 * fail to load in the serverless runtime. Both have happened to this project.
 *
 * It signs in to nothing. Everything it asks for is a request any passer-by can make, and
 * the only assertion it makes about an authenticated route is the one that matters to an
 * outsider: that it refuses, in words, rather than crashing. A 500 on an unauthenticated
 * request is not a security hole by itself, but it means the route did not reach its own
 * auth check, so nothing can be concluded about what the check does.
 *
 *   npm run audit:deployed                  # the production URL below
 *   DEPLOYED_URL=https://… npm run audit:deployed
 */

const BASE = (process.env.DEPLOYED_URL ?? 'https://data-center-finance-agent.vercel.app').replace(/\/$/, '');
const SELFTEST = process.env.SELFTEST === '1';

const vercel = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
const declared = new Map(
  (vercel.headers.find((h) => h.source === '/(.*)')?.headers ?? []).map((h) => [h.key.toLowerCase(), h.value]),
);

const findings = [];
const checked = { pages: 0, routes: 0, headers: 0 };
/*
 * Which commit is actually out there.
 *
 * Every other line in this file measures what the deployment DOES. This one measures which
 * deployment it is, and it is here because its absence cost a day: a change to `api/` alone
 * leaves the client bundle byte-identical, so the hashed asset name — the only signal there
 * was — cannot move whether the deploy landed or not. A merged change, an unmoved symptom,
 * and no way to tell "the change is wrong" from "the change is not deployed".
 *
 * `dist/build.json` is written at build time by a vite plugin and served as a static asset,
 * so it answers even while every function on the deployment is failing — which is exactly
 * when the question gets asked.
 */
const note = (where, what) => findings.push(`${where}: ${what}`);

async function get(path) {
  const res = await fetch(`${BASE}${path}`, { redirect: 'manual' });
  const headers = new Map([...res.headers].map(([k, v]) => [k.toLowerCase(), v]));
  return { status: res.status, headers, body: (await res.text()).slice(0, 400) };
}

/*
 * The page, and the headers the config promises. Compared against vercel.json rather than
 * against a copy written here: two statements of one policy would diverge, and the one in
 * the test would be the one nobody deploys.
 */
const page = await get('/');
checked.pages += 1;
if (page.status !== 200) note('/', `expected 200, got ${page.status}`);
for (const [key, value] of declared) {
  checked.headers += 1;
  const sent = page.headers.get(key);
  if (sent === undefined) note('/', `does not send ${key}, which vercel.json declares`);
  else if (sent !== value) note('/', `${key} differs from vercel.json\n      config: ${value}\n      sent:   ${sent}`);
}
if (SELFTEST) {
  // Prove the comparison can fail: a directive the config does not contain must be
  // reported missing. An audit that cannot fail reports a clean site and a broken one
  // alike, which is how this repository has been fooled before.
  checked.headers += 1;
  if (page.headers.get('x-selftest-absent-header') === undefined) {
    note('/', 'does not send x-selftest-absent-header, which vercel.json declares');
  }
}

/*
 * Every serverless route, unauthenticated.
 *
 * The expectation is 401 with a reason, or 404 for a route whose action is unknown. What is
 * not acceptable is 5xx: an external review of this deployment reported a 500 here and read
 * it as a missing auth check. It was not that, but it could not be ruled out from outside,
 * which is the cost of a route that crashes instead of refusing.
 */
const ROUTES = [
  ['/api/me', 'authenticated'],
  ['/api/models', 'authenticated'],
  ['/api/narrative', 'authenticated'],
  ['/api/admin/corpus', 'authenticated'],
  ['/api/agent/runs', 'authenticated'],
  ['/api/connectors/ember', 'authenticated'],
  ['/api/cron/audits', 'authenticated'],
  /*
   * The one route that answers anybody, deliberately. Its GET serves the cached benchmark
   * values — published figures with their citations, no user data — and its contract is
   * that it never fails the caller, so the browser can merge whatever arrives over the
   * tables compiled into the build. Named here rather than exempted by a rule, so adding a
   * public route is a decision somebody writes down.
   */
  ['/api/benchmarks', 'public'],
];

for (const [path, expectation] of ROUTES) {
  const res = await get(path);
  checked.routes += 1;
  if (res.status >= 500) {
    const why = res.headers.get('x-vercel-error') ?? res.body.split('\n')[0];
    note(path, `${res.status} on an unauthenticated request — the route did not reach its own auth check (${why})`);
  } else if (expectation === 'authenticated' && res.status === 200) {
    note(path, 'answers an unauthenticated request with 200, and is not on the public list in this script');
  } else if (expectation === 'public' && res.status !== 200) {
    note(path, `is meant to answer anybody and returned ${res.status}`);
  }
  // The CORS question the review asked. The absence of the header is the control that
  // stops another origin's page reading a signed-in response, so it is asserted, not assumed.
  for (const [key] of res.headers) {
    if (key.startsWith('access-control-')) note(path, `sends ${key}, which an API route must not`);
  }
}

/** What the deployment says it is, compared with the checkout this is run from. */
async function deployed() {
  const res = await fetch(`${BASE}/build.json`).catch(() => null);
  if (!res || !res.ok) {
    note('/build.json', `not served (${res ? res.status : 'unreachable'}) — so which commit is deployed cannot be read from outside`);
    return null;
  }
  /*
   * The SPA fallback answers for anything it has no file for, so a missing stamp comes back
   * as the index page with a 200 on it. Saying "names no commit" for that would send the
   * next reader looking for a bug in the plugin; what it means is that this deployment was
   * built before the stamp existed, or was not built at all.
   */
  const type = res.headers.get('content-type') ?? '';
  if (!type.includes('json')) {
    note('/build.json', 'the page answered instead of the file — this deployment has no build stamp, so it predates one or never built');
    return null;
  }
  const stamp = await res.json().catch(() => null);
  if (!stamp?.commit) {
    note('/build.json', 'served as JSON but names no commit');
    return null;
  }
  return stamp;
}

const label = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const stamp = await deployed();
let local = null;
try {
  const { execFileSync } = await import('node:child_process');
  local = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
} catch {
  // Run from somewhere without git. The deployed commit is still worth printing.
}

console.log(`\n${BASE}`);
if (stamp) {
  const same = local && stamp.commit === local;
  console.log(
    `deployed ${String(stamp.commit).slice(0, 8)} (${stamp.on}, built ${String(stamp.builtAt).slice(0, 19)}Z)` +
      (local ? ` · this checkout ${local.slice(0, 8)}${same ? ' — the same' : ' — DIFFERENT, so what is live is not what is here'}` : ''),
  );
}
console.log(
  `checked ${label(checked.pages, 'page', 'pages')}, ${label(checked.headers, 'declared header', 'declared headers')}, ${label(checked.routes, 'API route', 'API routes')}`,
);
console.log(`\nfindings: ${findings.length}`);
for (const f of findings) console.log(`  - ${f}`);

if (SELFTEST) {
  const fired = findings.some((f) => f.includes('x-selftest-absent-header'));
  console.log(`\nSELFTEST: the header comparison ${fired ? 'fired' : 'DID NOT FIRE — the audit cannot fail'}`);
  process.exit(fired ? 0 : 1);
}

if (findings.length) {
  console.log('\naudit:deployed FAILED — the deployed site differs from what this repository says it sends.');
  process.exit(1);
}
console.log('\naudit:deployed passed — every declared header is sent, no API route crashes or answers an unauthenticated request, and none sends CORS.');
