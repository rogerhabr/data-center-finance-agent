import { readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

/**
 * Vercel's Hobby plan deploys at most twelve serverless functions, and this project sits
 * on that ceiling. A thirteenth does not fail the build or a single test — it fails the
 * deployment, after the push, which is how `api/knowledge/[action].ts` was found. So the
 * count is held here, before the push.
 *
 * Counted the way Vercel counts: every `.ts` file under `api/`, except a path with a
 * segment starting with `_` (shared code, never deployed) and the tests.
 */
export const FUNCTION_CEILING = 12;

export function functionFiles(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      if (name.startsWith('_') || name === '__tests__' || name === 'node_modules') continue;
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      // Reported with forward slashes whatever the host filesystem uses. These are the
      // paths Vercel will deploy, and it counts them in POSIX; on Windows `relative` hands
      // back `api\agent\[action].ts`, which matched neither the assertion that the walk is
      // not vacuous nor the `/_lib/` exclusion the next test makes.
      else if (/\.ts$/.test(name) && !/\.d\.ts$|\.test\.ts$/.test(name)) {
        out.push(relative(root, path).split(sep).join('/'));
      }
    }
  };
  walk(join(root, 'api'));
  return out.sort();
}
