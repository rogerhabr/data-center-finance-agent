import { describe, expect, it } from 'vitest';
import { SECTION_CHARS, SECTION_OVERLAP, splitIntoSections } from '../sections.js';

/*
 * The splitter has one job that matters: never hand the reader half a sentence.
 *
 * Every requirement is quoted verbatim and the quote is checked against the text the
 * model was shown, so a boundary through the middle of an obligation does not produce a
 * bad quote — it loses that obligation entirely. The overlap is what stops that.
 */
const para = (n: number, body: string) => `R-${String(n).padStart(2, '0')}\t${body}`;

describe('splitIntoSections', () => {
  it('leaves a document that already fits as one section', () => {
    const out = splitIntoSections('All halls shall be in the UAE.');
    expect(out).toEqual([{ index: 1, text: 'All halls shall be in the UAE.' }]);
  });

  it('has nothing to split when there is nothing there', () => {
    expect(splitIntoSections('   \n\n  ')).toEqual([]);
  });

  it('splits a long document on paragraph boundaries, never mid-sentence', () => {
    const paras = Array.from({ length: 60 }, (_, i) => para(i + 1, 'x'.repeat(300) + '.'));
    const out = splitIntoSections(paras.join('\n\n'));
    expect(out.length).toBeGreaterThan(1);
    for (const s of out) {
      // A section never begins or ends part-way through one of the paragraphs.
      expect(s.text.trimEnd().endsWith('.')).toBe(true);
    }
  });

  it('numbers sections from one, in order', () => {
    const out = splitIntoSections(Array.from({ length: 40 }, (_, i) => para(i + 1, 'y'.repeat(400))).join('\n\n'));
    expect(out.map((s) => s.index)).toEqual(out.map((_, i) => i + 1));
  });

  it('repeats the tail of the previous section so nothing falls between two', () => {
    const paras = Array.from({ length: 40 }, (_, i) => para(i + 1, 'z'.repeat(400)));
    const out = splitIntoSections(paras.join('\n\n'));
    for (let i = 1; i < out.length; i += 1) {
      const tail = out[i - 1].text.slice(-SECTION_OVERLAP);
      expect(out[i].text.startsWith(tail)).toBe(true);
    }
  });

  it('loses no paragraph anywhere in the document', () => {
    const paras = Array.from({ length: 50 }, (_, i) => para(i + 1, 'w'.repeat(350)));
    const joined = splitIntoSections(paras.join('\n\n'))
      .map((s) => s.text)
      .join('\n\n');
    for (const p of paras) expect(joined).toContain(p);
  });

  it('keeps a single line longer than a section whole rather than cutting a sentence', () => {
    const monster = 'A'.repeat(SECTION_CHARS * 2) + '.';
    const out = splitIntoSections(`short para\n\n${monster}`);
    expect(out.some((s) => s.text.includes(monster))).toBe(true);
  });

  it('keeps every section inside the ceiling, overlap aside', () => {
    const paras = Array.from({ length: 80 }, (_, i) => para(i + 1, 'q'.repeat(200)));
    for (const s of splitIntoSections(paras.join('\n\n'))) {
      expect(s.text.length).toBeLessThanOrEqual(SECTION_CHARS + SECTION_OVERLAP + 200);
    }
  });
});
