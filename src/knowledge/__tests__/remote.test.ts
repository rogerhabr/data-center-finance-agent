import { beforeEach, describe, expect, it, vi } from 'vitest';
import { functionFiles } from '../../../api/__tests__/functionFiles.js';

/**
 * Every URL the browser calls lands on a function that is actually deployed.
 *
 * The knowledge routes moved off a thirteenth function onto the agent's. A client left
 * calling the old path passes every other test in the repository and fails only in
 * production, as a 404 behind a panel that says "could not load". So the paths are read
 * off the real client functions and matched against the real function files.
 */
const calls: Array<{ path: string; method: string }> = [];
vi.mock('../../remote', () => ({
  call: (path: string, init: RequestInit = {}) => {
    calls.push({ path, method: init.method ?? 'GET' });
    return Promise.resolve({ ok: true, data: {} });
  },
}));
const remote = await import('../remote.js');

/** Whether a function file serves this path: literal segments match, `[x]` matches any. */
const served = (path: string, files: string[]) => {
  const want = path.split('?')[0].replace(/^\//, '').split('/');
  return files.some((f) => {
    const have = f.replace(/\.ts$/, '').replace(/\/index$/, '').split('/');
    return have.length === want.length && have.every((s, i) => /^\[.+\]$/.test(s) || s === want[i]);
  });
};

beforeEach(() => void (calls.length = 0));

describe('the knowledge client', () => {
  it('calls only paths a deployed function serves', async () => {
    await remote.listKnowledge('m-1', 'approved');
    await remote.knowledgeEntry(3, null);
    await remote.submitKnowledge({} as never, 'm-1');
    await remote.decideKnowledge(3, 'approve');
    await remote.setCaseClient('m-1', 'ABC');
    // Not vacuous: five calls were made and each is checked.
    expect(calls).toHaveLength(5);
    const files = functionFiles(process.cwd());
    for (const c of calls) expect(served(c.path, files), `${c.method} ${c.path}`).toBe(true);
  });

  it('refuses a path no function serves, so the check above can fail', () => {
    expect(served('/api/knowledge/entries', functionFiles(process.cwd()))).toBe(false);
  });
});
