import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/*
 * THE AUDIT'S OWN ARITHMETIC, CHECKED.
 *
 * `AGENT_AUDIT.md` is the agent-build method's coverage grid: 85 items, each marked P, F, A or S,
 * with per-section headers, a totals row and a verdict that turns on whether any item in the three
 * gating areas is A.
 *
 * On 30 Dec 2026 a re-run found all three out of step with the tables: the totals row said
 * 49 P / 8 F / 7 A where the rows held 51 / 7 / 6, two section headers disagreed with the rows
 * beneath them, and the verdict still read "not done" naming a blocker whose own entry said CLOSED
 * - for a day after it closed. Nothing was wrong with the work; the record of the work had drifted.
 *
 * So the recount is a test rather than a discipline. The same reasoning as every other gate here:
 * a measure nobody recomputes is a measure that silently stops measuring. It parses the committed
 * document, which is the point - a helper that generated both the tables and the totals would agree
 * with itself by construction and prove nothing.
 */

const GATING = ['Task Framing', 'Evals & Testing', 'Guardrails'] as const;
const MARKS = ['P', 'F', 'A', 'S'] as const;
type Mark = (typeof MARKS)[number];

interface Section {
  readonly name: string;
  readonly header: string;
  readonly counts: Record<Mark, number>;
}

function readAudit(): { sections: Section[]; totals: Record<Mark, number>; claimed: Record<Mark, number> | null; verdict: string } {
  const text = readFileSync(join(__dirname, '..', '..', '..', 'AGENT_AUDIT.md'), 'utf8').replace(/\r\n/g, '\n');
  const sections: Section[] = [];
  const totals: Record<Mark, number> = { P: 0, F: 0, A: 0, S: 0 };
  let claimed: Record<Mark, number> | null = null;
  let verdict = '';
  let current: Section | null = null;

  for (const line of text.split('\n')) {
    if (line.startsWith('## Verdict')) verdict = line;
    /* The totals row, e.g. "| **85 items** | **53** | **5** | **6** | **21** | 85 |". */
    const t = /^\|\s*\*\*\d+ items\*\*\s*\|\s*\*\*(\d+)\*\*\s*\|\s*\*\*(\d+)\*\*\s*\|\s*\*\*(\d+)\*\*\s*\|\s*\*\*(\d+)\*\*/.exec(line);
    if (t) claimed = { P: Number(t[1]), F: Number(t[2]), A: Number(t[3]), S: Number(t[4]) };

    const h = /^## (?:\d+\.\s*)?(.+?)\s*—\s*(.+)$/.exec(line);
    if (h) {
      current = { name: h[1]!.trim(), header: h[2]!.trim(), counts: { P: 0, F: 0, A: 0, S: 0 } };
      sections.push(current);
      continue;
    }
    if (line.startsWith('## ')) current = null;

    if (current && line.startsWith('|') && !line.startsWith('|---') && !line.includes('| Item |')) {
      const cells = line.split('|').map((c) => c.trim());
      const mark = cells[2]?.replace(/\*/g, '').trim();
      if (mark !== undefined && (MARKS as readonly string[]).includes(mark)) current.counts[mark as Mark] += 1;
    }
  }
  for (const s of sections) for (const m of MARKS) totals[m] += s.counts[m];
  return { sections, totals, claimed, verdict };
}

/** The header's own phrasing, e.g. "4 P, 1 F, 1 A, 1 S" — zeros omitted, as written by hand. */
function asHeader(counts: Record<Mark, number>): string {
  return MARKS.filter((m) => counts[m] > 0).map((m) => `${counts[m]} ${m}`).join(', ');
}

describe('the coverage audit adds up', () => {
  it('has a row for every one of the 85 items', () => {
    const { totals } = readAudit();
    expect(MARKS.reduce((n, m) => n + totals[m], 0)).toBe(85);
  });

  it('agrees with its own totals row', () => {
    const { totals, claimed } = readAudit();
    expect(claimed, 'AGENT_AUDIT.md has no totals row').not.toBeNull();
    expect(claimed).toEqual(totals);
  });

  it('has a section header matching the rows beneath each one', () => {
    const { sections } = readAudit();
    const wrong = sections
      .filter((s) => s.header !== asHeader(s.counts))
      .map((s) => `${s.name}: header "${s.header}", rows "${asHeader(s.counts)}"`);
    expect(wrong, 'recount the rows and fix the header').toEqual([]);
  });

  /*
   * THE STOPPING RULE ITSELF. The method says an agent is not done while any item in Task Framing,
   * Evals or Guardrails is A. The verdict is prose, so this asserts the prose against the rows
   * rather than letting a human sentence outlive the thing it describes.
   */
  it('says done only when no gating area holds an A', () => {
    const { sections, verdict } = readAudit();
    const gating = sections.filter((s) => GATING.some((g) => s.name.includes(g)));
    expect(gating.map((s) => s.name).length, 'all three gating sections found').toBe(GATING.length);
    const blocked = gating.filter((s) => s.counts.A > 0).map((s) => s.name);
    const saysNotDone = /not done/i.test(verdict);
    if (blocked.length > 0) {
      expect(saysNotDone, `${blocked.join(', ')} hold an A, so the verdict cannot read done`).toBe(true);
    } else {
      expect(saysNotDone, 'no gating area holds an A, so the verdict should no longer read "not done"').toBe(false);
    }
  });
});
