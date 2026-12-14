import { describe, expect, it } from 'vitest';
import { POSITION_MODEL, takePositions, type KnownFact } from '../position.js';
import type { Requirement } from '../requirements.js';
import type { ModelBlock, ModelCall, ModelRequest } from '../stepper.js';

/*
 * The position layer against a scripted model. What is tested is the one rule that makes
 * this safe to leave alone with an employer's document: a stance that asserts something
 * about the world keeps that stance only while it cites a fact that was actually supplied.
 * Everything else becomes a question, and a requirement the model skipped is unanswered
 * rather than met.
 */
const text = (t: string): ModelBlock => ({ type: 'text', text: t });
function says(...blocks: ModelBlock[]): ModelCall & { seen: ModelRequest[] } {
  const seen: ModelRequest[] = [];
  const call = (async (req: ModelRequest) => {
    seen.push(req);
    return { content: blocks };
  }) as ModelCall & { seen: ModelRequest[] };
  call.seen = seen;
  return call;
}
const json = (positions: unknown[]) => text(JSON.stringify({ positions }));

const R1: Requirement = { ref: 'R-01', quote: 'All halls shall be in the UAE.', demand: 'Site every hall inside the UAE.', obligation: 'mandatory', topic: 'site', page: null };
const R6: Requirement = { ref: 'R-06', quote: 'The provider shall hold Tier III certification.', demand: 'Hold Uptime Tier III certification at the ready date.', obligation: 'mandatory', topic: 'compliance', page: null };
const FACT: KnownFact = { id: 'f1', statement: 'The Dubai South plot WK-1 is leased and in the UAE.', source: 'project tracker' };

describe('takePositions', () => {
  it('keeps a stance that cites a fact, and asks the right model', async () => {
    const call = says(json([{ ref: 'R-01', stance: 'comply', because: 'The site is in Dubai South.', cites: ['f1'], question: null }]));
    const out = await takePositions({ call }, { requirements: [R1], facts: [FACT] });
    if (out.kind !== 'positions') throw new Error('expected positions');
    expect(out.positions).toEqual([{ ref: 'R-01', stance: 'comply', because: 'The site is in Dubai South.', cites: ['f1'], question: null }]);
    expect(call.seen[0].model).toBe(POSITION_MODEL);
  });

  it('downgrades a compliance claim that cites nothing, and turns it into a question', async () => {
    const call = says(json([{ ref: 'R-06', stance: 'comply', because: 'GDH operates Tier III data centres.', cites: [], question: null }]));
    const out = await takePositions({ call }, { requirements: [R6], facts: [FACT] });
    if (out.kind !== 'positions') throw new Error('expected positions');
    const p = out.positions[0];
    expect(p.stance).toBe('unknown');
    expect(p.downgraded).toBe('comply was claimed with no fact behind it');
    expect(p.question).toContain('R-06');
    expect(p.question).toContain('evidence');
  });

  it('drops a citation to a fact nobody supplied, and downgrades what is left with none', async () => {
    const call = says(json([{ ref: 'R-06', stance: 'exception', because: 'Certified in part.', cites: ['f9', 'f1'], question: null }, { ref: 'R-01', stance: 'comply', because: 'In the UAE.', cites: ['f9'], question: null }]));
    const out = await takePositions({ call }, { requirements: [R6, R1], facts: [FACT] });
    if (out.kind !== 'positions') throw new Error('expected positions');
    const exception = out.positions.find((p) => p.ref === 'R-06');
    expect(exception?.stance).toBe('exception');
    expect(exception?.cites).toEqual(['f1']); // the invented id is gone, the real one remains
    const claim = out.positions.find((p) => p.ref === 'R-01');
    expect(claim?.stance).toBe('unknown');
    expect(claim?.downgraded).toContain('no fact behind it');
  });

  it('treats a requirement the model skipped as unanswered, never as met', async () => {
    const out = await takePositions({ call: says(json([])) }, { requirements: [R1, R6], facts: [FACT] });
    if (out.kind !== 'positions') throw new Error('expected positions');
    expect(out.positions).toHaveLength(2);
    for (const p of out.positions) {
      expect(p.stance).toBe('unknown');
      expect(p.downgraded).toBe('the requirement was not answered at all');
      expect(p.question).toBeTruthy();
    }
  });

  it('gives an unknown its question even when the model forgot to write one', async () => {
    const call = says(json([{ ref: 'R-06', stance: 'unknown', because: 'Nothing supplied says so.', cites: [], question: null }]));
    const out = await takePositions({ call }, { requirements: [R6], facts: [] });
    if (out.kind !== 'positions') throw new Error('expected positions');
    expect(out.positions[0].question).toBe('R-06: what evidence do we hold that we hold Uptime Tier III certification at the ready date.?');
  });

  it('answers each requirement once and ignores one it was not asked about', async () => {
    const call = says(json([
      { ref: 'R-01', stance: 'comply', because: 'a', cites: ['f1'], question: null },
      { ref: 'R-01', stance: 'no-comply', because: 'b', cites: ['f1'], question: null },
      { ref: 'R-42', stance: 'comply', because: 'c', cites: ['f1'], question: null },
    ]));
    const out = await takePositions({ call }, { requirements: [R1], facts: [FACT] });
    if (out.kind !== 'positions') throw new Error('expected positions');
    expect(out.positions).toHaveLength(1);
    expect(out.positions[0].because).toBe('a');
  });

  it('tells the model plainly when it has been given no facts at all', async () => {
    const call = says(json([{ ref: 'R-01', stance: 'unknown', because: 'nothing known', cites: [], question: 'Where is the site?' }]));
    await takePositions({ call }, { requirements: [R1], facts: [] });
    const sent = JSON.stringify(call.seen[0].messages);
    expect(sent).toContain('No facts about the provider have been supplied');
  });

  it('is unclear rather than empty on a reply that is not the agreed shape', async () => {
    expect((await takePositions({ call: says(text('nope')) }, { requirements: [R1], facts: [] })).kind).toBe('unclear');
    expect((await takePositions({ call: says(text('{}')) }, { requirements: [R1], facts: [] })).kind).toBe('unclear');
    expect((await takePositions({ call: says(json([])) }, { requirements: [], facts: [] })).kind).toBe('unclear');
  });
});
