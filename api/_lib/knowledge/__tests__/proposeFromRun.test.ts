import { newDb } from 'pg-mem';
import type { Pool } from 'pg';
import { beforeEach, describe, expect, it } from 'vitest';
import type { KnowledgeDraft } from '../../../../src/knowledge/types.js';
import { SCHEMA } from '../../db.js';
import { proposeFromRun } from '../run.js';
import { approvedFor, list } from '../store.js';

/**
 * What the agent's proposal becomes once it reaches the database.
 *
 * Against the real DDL, because the thing worth proving is that an entry a model wrote is
 * indistinguishable in handling from one a person wrote — `submitted`, used by nothing —
 * and distinguishable in attribution, so the approver can see which it is.
 */

const NOW = new Date('2026-10-21T12:00:00Z');

let pool: Pool;
beforeEach(async () => {
  pool = new (newDb().adapters.createPg().Pool)() as Pool;
  await pool.query(SCHEMA);
});

const run = { runId: 'run-9', ownerEmail: 'roger@gdh', modelId: 'case-7' };

const draft = (over: Partial<KnowledgeDraft> = {}): KnowledgeDraft => ({
  kind: 'figure',
  title: 'MEW tariff, large consumers',
  // What the tool builds; `submit` forces both from the case regardless.
  scope: { kind: 'client', client: 'ABC Holdings' },
  origin: { kind: 'case', modelId: 'case-7' },
  region: 'kuwait-city',
  path: 'energy.tariffUsdPerKwh',
  value: 0.0165,
  unit: 'USD per kWh',
  basis: 'estimated',
  source: {
    from: 'MEW, via the owner',
    description: 'Quoted in the run goal',
    format: 'note',
    receivedAt: '2026-10-21',
    quote: 'MEW have quoted us 0.0165 USD per kWh for the large-load tariff',
  },
  validUntil: '2028-01-01',
  ...over,
});

const everything = () => list(pool, { client: null, isApprover: true });

describe('a proposal the agent filed', () => {
  it('waits for a person, like anyone else\'s submission', async () => {
    const filed = await proposeFromRun(pool, run, 'ABC Holdings', NOW)(draft());
    expect(filed).toMatchObject({ ok: true, status: 'submitted' });

    const entries = await everything();
    expect(entries).toHaveLength(1);
    expect(entries[0].status).toBe('submitted');
    // The control on "used by nothing": a submitted entry is not in what a case loads.
    expect(await approvedFor(pool, 'ABC Holdings')).toEqual([]);
  });

  it('says a model wrote it, and which run', async () => {
    await proposeFromRun(pool, run, 'ABC Holdings', NOW)(draft());
    const [entry] = await everything();
    expect(entry.submittedBy).toMatch(/agent/);
    expect(entry.submittedBy).toContain('run-9');
    // Not filed as though the owner had written it, which is what makes the queue honest.
    expect(entry.submittedBy).not.toBe('roger@gdh');
  });

  it('lands under the case\'s client however the draft was addressed', async () => {
    await proposeFromRun(pool, run, 'ABC Holdings', NOW)(draft({ scope: { kind: 'shared' }, origin: { kind: 'direct' } }));
    const [entry] = await everything();
    expect(entry.scope).toEqual({ kind: 'client', client: 'abc holdings' });
    expect(entry.origin).toEqual({ kind: 'case', modelId: 'case-7' });
  });

  it('is refused, not filed, when the case has no client', async () => {
    const filed = await proposeFromRun(pool, run, null, NOW)(draft());
    expect(filed.ok).toBe(false);
    if (!filed.ok) expect(filed.problems.join(' ')).toMatch(/Name the client on this case/);
    expect(await everything()).toHaveLength(0);
  });

  it('is refused, not filed, when the run is on no case at all', async () => {
    const filed = await proposeFromRun(pool, { ...run, modelId: null }, 'ABC Holdings', NOW)(draft());
    expect(filed.ok).toBe(false);
    expect(await everything()).toHaveLength(0);
  });

  /*
   * The knowledge base's own rules still apply to an agent's proposal, unchanged. A model
   * that proposed a figure for a field the engine derives is told why by the same code that
   * tells a person, rather than by a second copy of the rule written for the agent.
   */
  it('is held to the same admissibility rules as a person\'s', async () => {
    const file = proposeFromRun(pool, run, 'ABC Holdings', NOW);
    const lapsed = await file(draft({ validUntil: '2026-01-01' }));
    expect(lapsed.ok).toBe(false);
    if (!lapsed.ok) expect(lapsed.problems.join(' ')).toMatch(/already passed/);

    const wrongUnit = await file(draft({ unit: 'fils per kWh' }));
    expect(wrongUnit.ok).toBe(false);
    if (!wrongUnit.ok) expect(wrongUnit.problems.join(' ')).toMatch(/held in USD per kWh/);

    expect(await everything()).toHaveLength(0);
  });
});
