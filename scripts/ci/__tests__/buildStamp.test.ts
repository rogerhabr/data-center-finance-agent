import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * The build stamp: which commit a deployment is.
 *
 * It exists because there was no way to tell, from outside, whether a deploy had happened.
 * A change to `api/` alone leaves the client bundle byte-identical, so the hashed asset
 * name — the only signal there was — cannot move whether the deploy landed or not. A change
 * was merged, the production symptom did not move, and "the change is wrong" could not be
 * told apart from "the change is not deployed".
 *
 * Tested against the built output rather than the plugin, because what matters is that the
 * file is IN the bundle: a plugin that runs and emits nothing would pass any test of the
 * plugin. Skipped when there is no build to look at, and says so — an audit that quietly
 * passes on a missing artefact is the thing this repository keeps catching.
 */

const BUILT = 'dist/build.json';

describe('the build stamp', () => {
  it('is emitted into the bundle', () => {
    if (!existsSync('dist/index.html')) {
      // Not a pass: there is nothing to check. `npm run build` first.
      expect.fail('dist/index.html is missing — run npm run build before this test can say anything');
    }
    expect(existsSync(BUILT), `${BUILT} was not emitted by the build`).toBe(true);
  });

  it('names a commit, when it was built from a checkout that has one', () => {
    if (!existsSync(BUILT)) return;
    const stamp = JSON.parse(readFileSync(BUILT, 'utf8')) as { commit: string | null; builtAt: string; on: string };
    expect(stamp.commit, 'a build from a git checkout must name its commit').toMatch(/^[0-9a-f]{40}$/);
    expect(Number.isNaN(Date.parse(stamp.builtAt))).toBe(false);
    // Where it was built, so a local build is never mistaken for a deployment.
    expect(['local', 'vercel']).toContain(stamp.on);
  });

  /*
   * The deployment serves it as a file, not through the SPA fallback. The rewrite in
   * vercel.json sends everything that is not `/api/` to index.html, and a static file only
   * wins because the filesystem is checked first — which is worth pinning, since changing
   * that rewrite would silently turn the stamp into the index page with a 200 on it.
   */
  it('is not excluded by the deployment rewrite', () => {
    const vercel = JSON.parse(readFileSync('vercel.json', 'utf8')) as { rewrites: Array<{ source: string }> };
    const spa = vercel.rewrites.find((r) => r.source.includes('api/'));
    expect(spa, 'the SPA rewrite is gone; check the stamp is still served as a file').toBeTruthy();
    expect(new RegExp(spa!.source).test('/build.json')).toBe(true);
  });
});
