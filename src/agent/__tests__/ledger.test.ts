import { describe, expect, it } from 'vitest';
import type { Store } from '../../autosave.js';
import { LEDGER_CAP, LEDGER_KEY, RETENTION_DAYS, forget, readLedger, summary, toJsonl, type LedgerRun, writeRun } from '../ledger.js';

/**
 * A store whose quota can be made to fail, which a real localStorage cannot.
 *
 * `failOn` names the write attempts that throw, counting from 1, so "the first write fails and
 * the retry on a smaller payload succeeds" is expressible. A simple `failAfter` threshold is
 * not: every quota path here is about a RETRY succeeding where the first attempt did not.
 */
function fakeStore(options: { failOn?: readonly number[] } = {}): Store & { data: Map<string, string> } {
  const data = new Map<string, string>();
  let writes = 0;
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => {
      writes += 1;
      if (options.failOn?.includes(writes)) throw new Error('QuotaExceededError');
      data.set(k, v);
    },
    removeItem: (k) => void data.delete(k),
  };
}

const run = (id: string, over: Partial<LedgerRun> = {}): LedgerRun => ({
  id,
  at: '2026-12-29T07:00:00.000Z',
  region: 'dubai',
  owedAtOpen: 10,
  owedAtClose: 7,
  asked: ['technical.dlcLoadKw'],
  events: [{ at: 0, kind: 'open', runs: 200, ms: 30 }],
  ...over,
});

describe('the run ledger', () => {
  it('keeps a conversation across a closed tab', () => {
    const store = fakeStore();
    expect(writeRun(store, run('a'))).toBe(true);
    expect(readLedger(store).map((r) => r.id)).toEqual(['a']);
  });

  it('rewrites a run in place rather than stacking its turns up as separate runs', () => {
    const store = fakeStore();
    writeRun(store, run('a', { owedAtClose: 9 }));
    writeRun(store, run('a', { owedAtClose: 7 }));
    const kept = readLedger(store);
    expect(kept).toHaveLength(1);
    expect(kept[0]?.owedAtClose).toBe(7);
  });

  it('drops the oldest, never the newest, at the cap', () => {
    const store = fakeStore();
    for (let i = 0; i < LEDGER_CAP + 5; i += 1) writeRun(store, run(`r${i}`));
    const kept = readLedger(store);
    expect(kept).toHaveLength(LEDGER_CAP);
    expect(kept.at(-1)?.id).toBe(`r${LEDGER_CAP + 4}`);
    expect(kept.some((r) => r.id === 'r0')).toBe(false);
  });

  it('halves the ledger and keeps recording when the quota is full', () => {
    const seed = fakeStore();
    for (let i = 0; i < 10; i += 1) writeRun(seed, run(`r${i}`));

    /* The first attempt throws; the retry on a halved ledger is let through. */
    const retrying = fakeStore({ failOn: [1] });
    retrying.data.set(LEDGER_KEY, seed.getItem(LEDGER_KEY)!);
    expect(writeRun(retrying, run('new'))).toBe(true);

    const kept = readLedger(retrying);
    expect(kept.at(-1)?.id).toBe('new');
    expect(kept.length).toBeLessThan(11);
    /* Halved from the oldest end, so the newest conversations are the ones that survive. */
    expect(kept.some((r) => r.id === 'r0')).toBe(false);
    expect(kept.some((r) => r.id === 'r9')).toBe(true);
  });

  it('reports a failure instead of taking the conversation down with it', () => {
    expect(writeRun(fakeStore({ failOn: [1, 2] }), run('a'))).toBe(false);
    expect(writeRun(null, run('a'))).toBe(false);
    expect(readLedger(null)).toEqual([]);
  });

  it('starts again on a ledger it cannot parse rather than refusing every future run', () => {
    const store = fakeStore();
    store.data.set(LEDGER_KEY, '{ not json');
    expect(readLedger(store)).toEqual([]);
    expect(writeRun(store, run('a'))).toBe(true);
  });

  /*
   * The APEX lesson, as an assertion. "Nothing was asked" and "everything asked was
   * understood" both produce zero misses, and a summary that cannot tell them apart is how a
   * live agent goes three months without anyone noticing it is rejecting everything.
   */
  it('tells silence apart from success', () => {
    expect(summary([])).toMatchObject({ runs: 0, turns: 0, misses: 0 });
    const clean = summary([run('a', { events: [{ at: 0, kind: 'write', runs: 1, ms: 1 }] })]);
    expect(clean).toMatchObject({ runs: 1, turns: 1, misses: 0 });
  });

  it('keeps the phrases it could not read, which are the ones worth teaching it', () => {
    const got = summary([
      run('a', {
        events: [
          { at: 0, kind: 'miss', said: 'as high as the bank will go', runs: 0, ms: 0 },
          { at: 1, kind: 'miss', said: 'ask the EPC', runs: 0, ms: 0 },
          { at: 2, kind: 'miss', said: 'ask the EPC', runs: 0, ms: 0 },
          { at: 3, kind: 'write', path: 'technical.dlcLoadKw', runs: 1, ms: 1 },
        ],
      }),
    ]);
    expect(got.misses).toBe(3);
    /* De-duplicated, most recent first, so the list reads as a to-do. */
    expect(got.missed).toEqual(['ask the EPC', 'as high as the bank will go']);
  });

  it('writes one JSON object per line, and nothing at all for an empty ledger', () => {
    expect(toJsonl([])).toBe('');
    const lines = toJsonl([run('a'), run('b')]).trimEnd().split('\n');
    expect(lines).toHaveLength(2);
    expect(JSON.parse(lines[0]!).id).toBe('a');
  });
});

describe('what is kept, and for how long', () => {
  const runAt = (id: string, at: string): LedgerRun => ({
    id,
    at,
    region: 'dubai',
    owedAtOpen: 4,
    owedAtClose: 2,
    asked: [],
    events: [{ kind: 'miss', said: 'as high as the bank will go' } as never],
  });

  it('hides a conversation older than the retention period', () => {
    const now = Date.parse('2027-03-01T00:00:00.000Z');
    const old = new Date(now - (RETENTION_DAYS + 1) * 86_400_000).toISOString();
    const recent = new Date(now - 2 * 86_400_000).toISOString();
    const store = fakeStore();
    store.setItem(LEDGER_KEY, JSON.stringify([runAt('old', old), runAt('recent', recent)]));
    expect(readLedger(store, now).map((r) => r.id)).toEqual(['recent']);
  });

  /* The boundary belongs to the reader, so it is stated and not approximate. */
  it('keeps one exactly at the boundary and drops one past it', () => {
    const now = Date.parse('2027-03-01T00:00:00.000Z');
    const store = fakeStore();
    store.setItem(LEDGER_KEY, JSON.stringify([
      runAt('on', new Date(now - RETENTION_DAYS * 86_400_000).toISOString()),
      runAt('past', new Date(now - RETENTION_DAYS * 86_400_000 - 1).toISOString()),
    ]));
    expect(readLedger(store, now).map((r) => r.id)).toEqual(['on']);
  });

  /* Deleting somebody's record because a field is malformed is worse than keeping it. */
  it('keeps a run whose date will not parse, rather than silently deleting it', () => {
    const store = fakeStore();
    store.setItem(LEDGER_KEY, JSON.stringify([runAt('odd', 'not a date')]));
    expect(readLedger(store, Date.now()).map((r) => r.id)).toEqual(['odd']);
  });

  /* Reading is not a side effect: a page that only reads must not rewrite the reader's storage. */
  it('does not rewrite storage just because something expired', () => {
    const now = Date.parse('2027-03-01T00:00:00.000Z');
    const store = fakeStore();
    const raw = JSON.stringify([runAt('old', new Date(now - 90 * 86_400_000).toISOString())]);
    store.setItem(LEDGER_KEY, raw);
    readLedger(store, now);
    expect(store.getItem(LEDGER_KEY)).toBe(raw);
  });

  it('drops what expired on the next write', () => {
    const now = Date.now();
    const store = fakeStore();
    store.setItem(LEDGER_KEY, JSON.stringify([runAt('old', new Date(now - 90 * 86_400_000).toISOString())]));
    writeRun(store, runAt('new', new Date(now).toISOString()));
    expect(readLedger(store, now).map((r) => r.id)).toEqual(['new']);
  });
});

describe('forgetting it', () => {
  it('removes every conversation', () => {
    const store = fakeStore();
    writeRun(store, {
      id: 'a', at: new Date().toISOString(), region: 'dubai',
      owedAtOpen: 1, owedAtClose: 1, asked: [], events: [],
    });
    expect(readLedger(store).length).toBe(1);
    expect(forget(store)).toBe(true);
    expect(readLedger(store).length).toBe(0);
  });

  /* A browser that refuses the removal must not be reported as success. */
  it('says so when the browser will not remove it', () => {
    const stubborn = {
      getItem: () => '[]',
      setItem: () => undefined,
      removeItem: () => undefined,
    };
    expect(forget(stubborn)).toBe(false);
    expect(forget(null)).toBe(false);
  });
});
