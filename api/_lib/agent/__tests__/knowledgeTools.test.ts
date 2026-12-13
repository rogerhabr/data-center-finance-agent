import { describe, expect, it } from 'vitest';
import { defaultInputs } from '../../../../src/engine/defaults.js';
import type { RecordedCall } from '../../../../src/agent/valueRef.js';
import type { KnowledgeEntry } from '../../../../src/knowledge/types.js';
import type { AgentRun } from '../runStore.js';
import { makeStepper, type ModelBlock, type ModelCall, type ModelMessage } from '../stepper.js';
import { applyTool, type RunKnowledge } from '../tools.js';

/**
 * The agent reading the knowledge base: get_reference returns what applies to the region and
 * the run's client, with citations, and a conclusion can cite a knowledge figure by ref
 * through the same finish gate as any engine figure.
 */

const NOW = new Date('2026-10-16T12:00:00Z');
let nextId = 1;
const entry = (over: Partial<KnowledgeEntry>): KnowledgeEntry => ({
  id: nextId++,
  kind: 'figure',
  title: 'MEW large-load tariff',
  scope: { kind: 'shared' },
  origin: { kind: 'direct' },
  region: 'kuwait-city',
  path: 'energy.tariffUsdPerKwh',
  value: 0.0165,
  unit: 'USD per kWh',
  basis: 'estimated',
  source: { from: 'MEW account manager', description: 'Call', format: 'call', receivedAt: '2026-10-10' },
  validUntil: '2027-10-01',
  status: 'approved',
  submittedBy: 'a',
  submittedAt: '2026-10-11T00:00:00Z',
  decidedBy: 'roger',
  decidedAt: '2026-10-12T00:00:00Z',
  decisionNote: null,
  supersededBy: null,
  ...over,
});

const knowledge = (client: string | null, entries: KnowledgeEntry[]): RunKnowledge => ({ entries, client, at: NOW });
const reference = (k: RunKnowledge | undefined, region = 'kuwait-city') =>
  applyTool({ scenario: defaultInputs(), knowledge: k }, 'get_reference', { region }).result as Record<string, unknown> & {
    knowledge?: { figures: Array<{ value: number; citation: string; basis: string }>; statements: Array<{ statement: string }> };
  };

describe('get_reference carries the knowledge a run may use', () => {
  const shared = entry({ value: 0.0165 });
  const abc = entry({ value: 0.012, scope: { kind: 'client', client: 'abc' } });
  const xyz = entry({ value: 0.03, scope: { kind: 'client', client: 'xyz' } });
  const note = entry({ kind: 'statement', path: undefined, value: undefined, unit: undefined, statement: 'Local banks resist gearing above seventy percent.', title: 'Gearing appetite' });

  it('answers as it always has when the run carries no knowledge', () => {
    expect(reference(undefined).knowledge).toBeUndefined();
    expect(reference(undefined).label).toBe('Kuwait City');
  });

  it('gives the client\'s own figure, cited, and the judgements on record', () => {
    const r = reference(knowledge('ABC', [shared, abc, xyz, note]));
    expect(r.knowledge!.figures.map((f) => f.value)).toEqual([0.012]);
    expect(r.knowledge!.figures[0].citation).toMatch(new RegExp(`^knowledge:${abc.id} — MEW large-load tariff`));
    expect(r.knowledge!.figures[0].basis).toBe('estimated');
    expect(r.knowledge!.statements.map((s) => s.statement)).toEqual(['Local banks resist gearing above seventy percent.']);
  });

  it('never shows another client\'s figure, even as the only one', () => {
    expect(reference(knowledge('ABC', [xyz])).knowledge!.figures).toEqual([]);
    expect(reference(knowledge(null, [shared, xyz])).knowledge!.figures.map((f) => f.value)).toEqual([0.0165]);
  });

  it('leaves out judgements that have lapsed or belong to another region', () => {
    const current = entry({ kind: 'statement', path: undefined, value: undefined, unit: undefined, statement: 'Current.', title: 'a' });
    const lapsed = entry({ kind: 'statement', path: undefined, value: undefined, unit: undefined, statement: 'Lapsed.', title: 'b', validUntil: '2026-10-01' });
    const elsewhere = entry({ kind: 'statement', path: undefined, value: undefined, unit: undefined, statement: 'Riyadh only.', title: 'c', region: 'riyadh' });
    const everywhere = entry({ kind: 'statement', path: undefined, value: undefined, unit: undefined, statement: 'Every region.', title: 'd', region: null });
    expect(reference(knowledge(null, [current, lapsed, elsewhere, everywhere])).knowledge!.statements.map((x) => x.statement)).toEqual(['Current.', 'Every region.']);
  });

  it('leaves out what has lapsed and what is for another region', () => {
    const lapsed = entry({ validUntil: '2026-10-01' });
    const riyadh = entry({ region: 'riyadh', value: 0.05 });
    const r = reference(knowledge(null, [lapsed, riyadh]));
    expect(r.knowledge!.figures).toEqual([]);
    expect(reference(knowledge(null, [riyadh]), 'riyadh').knowledge!.figures.map((f) => f.value)).toEqual([0.05]);
  });
});

describe('a conclusion can cite a knowledge figure through the finish gate', () => {
  const run: AgentRun = {
    runId: 'r', ownerOid: 'o', ownerEmail: 'e', modelId: 'm', goal: 'What tariff should the Kuwait case use?', mode: 'autonomous',
    status: 'running', stepCount: 0, stepBudget: 40, engineRev: null, scenario: null, failure: null, steerCursor: 0,
    createdAt: NOW.toISOString(), updatedAt: NOW.toISOString(),
  };
  const use = (id: string, name: string, input: Record<string, unknown> = {}): ModelBlock => ({ type: 'tool_use', id, name, input });

  it('resolves a ref into the recorded get_reference result', async () => {
    const replies = [
      [use('g', 'get_reference', { region: 'kuwait-city' })],
      [use('f', 'finish', { fragments: [{ text: 'The tariff on record is ' }, { ref: { call: 'g', path: 'knowledge.figures.0.value', format: 'usdPerUnit' } }] })],
    ];
    let i = 0;
    const call: ModelCall = async () => ({ content: replies[Math.min(i++, replies.length - 1)] });
    const deps = { call, scenario: defaultInputs(), recorded: [] as RecordedCall[], messages: [] as ModelMessage[], knowledge: knowledge(null, [entry({ value: 0.0165 })]) };
    const stepper = makeStepper(deps);
    expect((await stepper({ run, steers: [] })).kind).toBe('progress');
    const done = await stepper({ run, steers: [] });
    expect(done.kind).toBe('done');
    const conclusion = done.entries.find((e) => (e.payload as { conclusion?: string }).conclusion)?.payload as { conclusion: string };
    expect(conclusion.conclusion).toBe('The tariff on record is $0.0165');
  });
});
