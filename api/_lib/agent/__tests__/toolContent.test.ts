import { describe, expect, it } from 'vitest';
import { defaultInputs } from '../../../../src/engine/defaults.js';
import { runModel } from '../../../../src/engine/model.js';
import { TOOL_CONTENT_CAP, toolContent } from '../toolContent.js';

/*
 * The model reads a shaped copy of a tool result; the refs resolve against the whole one.
 * What the shaping must never do is drop the headline figures, which is what a fixed cut
 * did on the first live run.
 */
describe('what the model is shown of a tool result', () => {
  const result = runModel(defaultInputs('kuwait-city')) as unknown as Record<string, unknown>;

  it('is the whole result when it fits', () => {
    const small = { a: 1, b: { c: [1, 2, 3] } };
    expect(toolContent(small)).toBe(JSON.stringify(small));
  });

  it('is shorter than the cap for a real engine result, which does not fit', () => {
    expect(JSON.stringify(result).length).toBeGreaterThan(TOOL_CONTENT_CAP);
    expect(toolContent(result).length).toBeLessThanOrEqual(TOOL_CONTENT_CAP);
  });

  it('keeps every top-level number, the headline figures included, exactly', () => {
    const shown = JSON.parse(toolContent(result)) as Record<string, unknown>;
    for (const [key, value] of Object.entries(result)) {
      if (typeof value === 'number' || typeof value === 'boolean' || value === null) {
        expect(shown[key], key).toBe(value);
      }
    }
    expect(shown.equityIrrWithTvPct).toBe(result.equityIrrWithTvPct);
    expect(shown.minDscr).toBe(result.minDscr);
  });

  it('keeps the per-year periods and names what it left out, rather than cutting mid-value', () => {
    const shown = JSON.parse(toolContent(result)) as Record<string, unknown>;
    expect(Array.isArray(shown.periods)).toBe(true);
    expect(typeof shown.monthly).toBe('string');
    expect(shown.monthly).toMatch(/omitted/);
    expect(shown.monthly).toMatch(/citable by path/);
  });

  it('spends the budget on the smallest nested members first', () => {
    const big = { z: 'x'.repeat(50), m: 'y'.repeat(30), s: 'q'.repeat(10), n: 7 };
    const shown = JSON.parse(toolContent(big, 90)) as Record<string, unknown>;
    expect(shown.n).toBe(7);
    // Primitives are never nested here, so test with objects.
    const nested = { big: { v: 'x'.repeat(60) }, small: { v: 'y'.repeat(5) }, n: 7 };
    const got = JSON.parse(toolContent(nested, 80)) as Record<string, unknown>;
    expect(got.n).toBe(7);
    expect(got.small).toEqual({ v: 'yyyyy' });
    expect(got.big).toMatch(/omitted/);
  });

  it('still cuts a bare array or string result, which has no keys to rank', () => {
    expect(toolContent('x'.repeat(100), 20)).toHaveLength(20);
    expect(toolContent(Array.from({ length: 100 }, (_, i) => i), 20)).toHaveLength(20);
  });
});
