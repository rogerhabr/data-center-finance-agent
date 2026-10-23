import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Every relative import carries its extension.
 *
 * Node's ESM resolver does not infer one. This repository typechecks under
 * `moduleResolution: "bundler"`, which does, so an extensionless specifier is legal in the
 * editor, legal in Vite, legal in Vitest — and unresolvable the moment a file is handed to
 * Node as it stands rather than bundled first.
 *
 * That is not hypothetical. `/api/agent/*` answered FUNCTION_INVOCATION_FAILED for two days
 * because the serverless runtime emitted the `src/` tree file by file and
 * `src/engine/checks.js` asked it for `/var/task/src/engine/model`, which does not exist.
 * The function died at module evaluation, before any handler existed to report it, so every
 * request got a 500 with nothing behind it. Ten deployments of bisecting read it as a bad
 * module, because every module whose graph touched `src/` failed and every one that did not
 * passed — a perfect correlation with the wrong cause behind it. What found it was making
 * the route catch its own import errors and print them.
 *
 * The other routes were never safe either; they survived only because that build happened
 * to bundle them, which resolves extensions at build time. One repository-wide rule is
 * cheaper than depending on which functions a build decides to bundle.
 *
 * Checked by reading the source rather than by resolving imports, so a specifier that is
 * wrong is caught whether or not anything imports the file it is in.
 */

const ROOT = resolve(__dirname, '../..');
const TREES = ['src', 'api', 'scripts'];

/** Extensions that are not module specifiers Node has to resolve. */
const NOT_A_MODULE = ['.css', '.fixture', '.json', '.svg', '.png'];

function sources(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'dist') continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...sources(path));
    else if (/\.tsx?$/.test(name)) out.push(path);
  }
  return out;
}

/*
 * A static from-clause and a dynamic import call alike. The dynamic form matters most: a
 * lazy import is exactly where this defect hid, because it fails at the request that needs
 * it rather than when the file loads.
 *
 * Written without a quoted example in the prose, so this file does not report its own
 * comments. Exempting the file instead would leave the one place nobody would look.
 */
const SPECIFIER = /(?:from|import)\s*\(?\s*['"](\.[^'"]*)['"]/g;

const findings: string[] = [];
let counted = 0;

for (const tree of TREES) {
  for (const file of sources(join(ROOT, tree))) {
    const text = readFileSync(file, 'utf8');
    for (const match of text.matchAll(SPECIFIER)) {
      const spec = match[1];
      // A template literal is a specifier built at runtime, not one to resolve here.
      if (spec.includes('${')) continue;
      counted += 1;
      if (NOT_A_MODULE.some((e) => spec.endsWith(e))) continue;
      if (!spec.endsWith('.js')) findings.push(`${file.replace(`${ROOT}/`, '')}: ${spec}`);
    }
  }
}

describe('relative imports under Node ESM', () => {
  /*
   * The denominator is asserted as well as the rate. A rule that reports no findings over
   * no specifiers reads exactly like a clean tree, and this file would then pass for ever
   * on a regex that had stopped matching.
   */
  it('reads a specifier count that could not come from an empty sweep', () => {
    expect(counted).toBeGreaterThan(1_400);
  });

  it('gives every relative specifier an extension Node can resolve', () => {
    expect(findings, findings.length ? `extensionless:\n  ${findings.join('\n  ')}` : '').toEqual([]);
  });
});
