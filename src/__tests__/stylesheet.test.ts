import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The stylesheet's braces balance.
 *
 * One stray `}` costs exactly one rule, silently, and it is the rule that follows it. On
 * 2026-11-30 the matrix grid opened as a static block five thousand pixels down the page
 * instead of as a full-screen overlay, because `.matrixOverlay` was the rule after an extra
 * brace left behind when the opening screen's styles were replaced. The file still built,
 * the browser still loaded it, 1,253 rules still applied, and the one that was dropped was
 * dropped without a warning anywhere — the CSS parser's error recovery discards the next
 * construct and carries on.
 *
 * Nothing in the build says so. Vite minified the broken file happily and the rule is
 * present in the output as text; it is the browser that refuses it. So the check is here,
 * where it is cheap, rather than left to somebody noticing a panel in the wrong place.
 */

const CSS = resolve(__dirname, '../styles.css');
const source = readFileSync(CSS, 'utf8');

/** Comments and quoted strings hold braces that are not structure. */
function structural(text: string): string {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/"(?:[^"\\]|\\.)*"/g, '""')
    .replace(/'(?:[^'\\]|\\.)*'/g, "''");
}

describe('src/styles.css', () => {
  it('has balanced braces, so no rule is silently discarded', () => {
    const text = structural(source);
    let depth = 0;
    let line = 1;
    let firstNegative: number | null = null;
    for (const ch of text) {
      if (ch === '\n') line += 1;
      else if (ch === '{') depth += 1;
      else if (ch === '}') {
        depth -= 1;
        if (depth < 0 && firstNegative === null) firstNegative = line;
      }
    }
    expect(firstNegative, firstNegative ? `an unmatched closing brace at or before line ${firstNegative}` : '').toBeNull();
    expect(depth, depth > 0 ? `${depth} block(s) left open` : '').toBe(0);
  });

  /*
   * The canary. A balanced file can still lose a rule to some other malformation, and the
   * failure mode is always the same — a selector that is in the file and not in the browser
   * — so the last few rules are the ones worth naming. These are checked as text because a
   * stylesheet has no parser here; the browser audits cover whether they render.
   */
  it.each(['.matrixOverlay', '.matrixCell', '.matrixCiteValue', '.matrixCiteWhy'])('still defines %s', (selector) => {
    expect(source).toContain(`${selector} {`);
  });

  /* The denominator: if the file stops being read, every assertion above passes over air. */
  it('read a stylesheet worth checking', () => {
    expect(source.length).toBeGreaterThan(50_000);
    expect(structural(source).split('{').length - 1).toBeGreaterThan(500);
  });
});
