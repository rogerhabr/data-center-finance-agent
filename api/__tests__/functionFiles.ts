import { readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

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
      else if (/\.ts$/.test(name) && !/\.d\.ts$|\.test\.ts$/.test(name)) out.push(relative(root, path));
    }
  };
  walk(join(root, 'api'));
  return out.sort();
}
