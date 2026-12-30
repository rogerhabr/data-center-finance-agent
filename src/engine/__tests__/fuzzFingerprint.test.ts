import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/*
 * THE CAMPAIGN'S ENGINE FINGERPRINT MUST NAME THE ENGINE, NOT THE PLATFORM.
 *
 * scripts/fuzz.mjs refuses to merge a checkpoint measured against a different engine, keyed on a
 * sha256 over src/engine/** and the worker. It hashed raw bytes, so on a Windows checkout it keyed
 * on CRLF as much as on the code. Measured on 30 Dec 2026: the fingerprint computed from git's own
 * blobs was 7546e2346ddf5d54 at both the #134 merge and ten commits later, with no file under
 * src/engine changed between them, while fuzz-latest.json had recorded dd048ac2134948da since #134.
 * The recorded hash never matched the committed engine - it differed by nothing but \r - so the
 * guard was refusing resumes over the platform and a campaign measured here could not be checked
 * anywhere else.
 *
 * This keeps the property rather than the number: hashing the same content with either line ending
 * gives the same fingerprint, and a real content change still moves it. It reimplements the walk
 * deliberately - a test that imported the hash from fuzz.mjs would agree with it by construction
 * and prove nothing.
 */
describe('the engine fingerprint', () => {
  const norm = (b: Buffer | string) => b.toString().replace(/\r\n/g, '\n');

  const engineFiles = (): string[] => {
    const files: string[] = [];
    const walk = (dir: string): void => {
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
    return files.sort();
  };

  const fingerprint = (read: (f: string) => string): string => {
    const h = createHash('sha256');
    for (const f of engineFiles()) {
      h.update(f);
      h.update(norm(read(f)));
    }
    return h.digest('hex').slice(0, 16);
  };

  it('is the same whichever line ending the working tree holds', () => {
    const asIs = fingerprint((f) => readFileSync(f, 'utf8'));
    const asCrlf = fingerprint((f) => readFileSync(f, 'utf8').replace(/\n/g, '\r\n'));
    expect(asCrlf, 'a checkout with CRLF must agree with one without').toBe(asIs);
  });

  /* And it must agree with what git stores, or CI and this machine measure different engines. */
  it('matches the committed bytes, not just the working tree', () => {
    const onDisk = fingerprint((f) => readFileSync(f, 'utf8'));
    const inGit = fingerprint((f) =>
      execFileSync('git', ['cat-file', 'blob', `HEAD:${f}`], { maxBuffer: 1 << 28 }).toString('utf8'),
    );
    expect(inGit, 'an uncommitted edit under src/engine will also fail this, correctly').toBe(onDisk);
  });

  /* The guard still has to fire on a real change, or normalising has quietly disabled it. */
  it('still moves when the code moves', () => {
    const base = fingerprint((f) => readFileSync(f, 'utf8'));
    const files = engineFiles();
    const changed = fingerprint((f) =>
      f === files[0] ? `${readFileSync(f, 'utf8')}\nconst x = 1;\n` : readFileSync(f, 'utf8'),
    );
    expect(changed).not.toBe(base);
  });
});
