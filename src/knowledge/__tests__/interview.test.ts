import { describe, expect, it } from 'vitest';
import { NOW as KUWAIT } from '../../agent/__tests__/kuwaitSession.fixture';
import { idleInterview } from '../../agent/interview.js';
import { interpret, respond, type Reply, type Session } from '../../agent/voice.js';
import { blankInputs, withDerivedInputs } from '../../engine/defaults.js';
import { entryFor, writeField } from '../../engine/ledger.js';
import { runModel } from '../../engine/model.js';
import type { ModelInputs } from '../../engine/types.js';
import type { ConversationKnowledge } from '../apply.js';
import type { KnowledgeEntry } from '../types.js';

/**
 * The interview drawing on the knowledge base: Roger's Kuwait City session, replayed with
 * an approved tariff on record. Where the populator fills the case, the knowledge figure
 * goes in instead, cited, and Rodge says so.
 */

const AT = new Date('2026-10-16T12:00:00Z');

function replay(lines: readonly string[], knowledge?: ConversationKnowledge) {
  let inputs: ModelInputs = withDerivedInputs(blankInputs());
  let session: Session = { pending: null, turns: [], interview: idleInterview() };
  const replies: Reply[] = [];
  for (const line of lines) {
    const reply = respond(session, interpret(line), runModel(inputs), AT, inputs, knowledge);
    session = reply.session;
    for (const c of reply.apply ?? []) inputs = writeField(inputs, c.section as never, c.key as never, c.value as never, c.origin);
    replies.push(reply);
  }
  return { inputs, replies };
}

const tariff = (over: Partial<KnowledgeEntry> = {}): KnowledgeEntry => ({
  id: 7,
  kind: 'figure',
  title: 'MEW large-load tariff',
  scope: { kind: 'shared' },
  origin: { kind: 'direct' },
  region: 'kuwait-city',
  path: 'energy.tariffUsdPerKwh',
  value: 0.0165,
  unit: 'USD per kWh',
  basis: 'estimated',
  source: { from: 'MEW account manager', description: 'Call on large-load tariff', format: 'call', receivedAt: '2026-10-10' },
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

/** Through the split and its confirmation: the point where the populator fills the case. */
const TO_FILL = KUWAIT.slice(0, 7);

describe('the interview fills from the knowledge base where it has a figure', () => {
  it('writes the approved tariff, cited, instead of the reference estimate', () => {
    const without = replay(TO_FILL);
    const withIt = replay(TO_FILL, { entries: [tariff()], client: null });
    expect(without.inputs.energy.tariffUsdPerKwh).not.toBe(0.0165);
    expect(withIt.inputs.energy.tariffUsdPerKwh).toBe(0.0165);
    expect(entryFor(withIt.inputs, 'energy.tariffUsdPerKwh')?.source).toMatch(/^knowledge:7 — MEW large-load tariff\./);
  });

  it('says how many figures came from the knowledge base', () => {
    const say = replay(TO_FILL, { entries: [tariff()], client: null }).replies.at(-1)!.say ?? '';
    expect(say).toMatch(/One of them came from your knowledge base instead, each cited to the entry it came from\./);
    expect(replay(TO_FILL).replies.at(-1)!.say).not.toMatch(/knowledge base/);
  });

  it('offers the knowledge figure at the tariff question, keeps it on "keep", and a stated tariff replaces it', () => {
    const k = { entries: [tariff()], client: null };
    const asked = replay(KUWAIT.slice(0, 14), k).replies.at(-1)!.say ?? '';
    expect(asked).toMatch(/Power in Kuwait City — I will use 1\.65 cents a kilowatt hour\. That is from your knowledge base, an estimate,/);
    const kept = replay(KUWAIT.slice(0, 15), k);
    expect(kept.replies.at(-1)!.say).toMatch(/^Keeping the power tariff at 1\.65 cents, from your knowledge base, an estimate\./);
    expect(kept.inputs.energy.tariffUsdPerKwh).toBe(0.0165);
    // Without knowledge the words are exactly as before.
    expect(replay(KUWAIT.slice(0, 15)).replies.at(-1)!.say).toMatch(/^Keeping the power tariff at 5\.5 cents, our estimate rather than a published rate\./);
    const stated = replay([...KUWAIT.slice(0, 14), '0.02 dollars'], { entries: [tariff()], client: null });
    expect(stated.inputs.energy.tariffUsdPerKwh).toBe(0.02);
  });

  it('never uses another client\'s figure, and ignores a lapsed one', () => {
    const theirs = replay(TO_FILL, { entries: [tariff({ scope: { kind: 'client', client: 'xyz' } })], client: 'abc' });
    expect(theirs.inputs.energy.tariffUsdPerKwh).not.toBe(0.0165);
    const lapsed = replay(TO_FILL, { entries: [tariff({ validUntil: '2026-10-01' })], client: null });
    expect(lapsed.inputs.energy.tariffUsdPerKwh).not.toBe(0.0165);
  });
});
