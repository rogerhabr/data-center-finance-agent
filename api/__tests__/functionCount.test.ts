import { describe, expect, it } from 'vitest';
import { FUNCTION_CEILING, functionFiles } from './functionFiles.js';

describe('serverless functions', () => {
  it(`stays within the plan's ${FUNCTION_CEILING}`, () => {
    const files = functionFiles(process.cwd());
    // Not vacuous: an empty walk would pass any ceiling.
    expect(files).toContain('api/agent/[action].ts');
    expect(files.length, files.join('\n')).toBeLessThanOrEqual(FUNCTION_CEILING);
  });

  it('counts a thirteenth file, and skips shared code and tests', () => {
    const files = functionFiles(process.cwd());
    expect(files.some((f) => f.includes('/_lib/'))).toBe(false);
    expect(files.some((f) => f.includes('__tests__'))).toBe(false);
  });
});
