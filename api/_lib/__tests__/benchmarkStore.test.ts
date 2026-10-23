import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The store's SQL against a recording pool. There is no Postgres in CI, so this
 * pins the one thing production proved the hard way: a refresh that sends the
 * value as an untyped placeholder fails on every row ("column value is of type
 * double precision but expression is of type text") and the cache never fills.
 */

const query = vi.fn(async (_sql: string, _params?: unknown[]) => ({ rows: [] }));

vi.mock('../db.js', () => ({
  db: () => ({ query }),
  ensureSchema: async () => {},
}));

const values = [
  { metric: 'gridCarbon', scope: 'country', scopeId: 'ARE', value: 401.2, unit: 'gCO2/kWh', asOf: '2025', source: 'Ember', sourceUrl: 'https://ember.example' },
  { metric: 'gridCarbon', scope: 'country', scopeId: 'SAU', value: 512.9, unit: 'gCO2/kWh', asOf: '2025', source: 'Ember', sourceUrl: 'https://ember.example' },
];

vi.mock('../sources/registry.js', () => {
  const source = {
    id: 'fake',
    publisher: 'Fake',
    metrics: ['gridCarbon'],
    requires: [],
    describe: 'test source',
    fetch: async () => ({ ok: true, values }),
  };
  return {
    SOURCES: [source],
    sourceById: (id: string) => (id === 'fake' ? source : undefined),
    isConfigured: () => true,
    missingConfig: () => [],
  };
});

const { refreshAll } = await import('../benchmarkStore.js');

describe('benchmark refresh SQL', () => {
  beforeEach(() => query.mockClear());

  it('stores every value and reports success', async () => {
    const [outcome] = await refreshAll();
    expect(outcome).toMatchObject({ sourceId: 'fake', ok: true, stored: 2 });
  });

  it('casts each value placeholder to double precision', async () => {
    await refreshAll();
    const insert = query.mock.calls.find(([sql]) => /INSERT INTO benchmark_values/.test(sql));
    expect(insert).toBeDefined();
    const [sql, params] = insert!;
    // Value is the 4th of 8 placeholders per row: $4, $12, ...
    for (let row = 0; row < values.length; row += 1) {
      expect(sql).toContain(`$${row * 8 + 4}::double precision`);
      expect(params![row * 8 + 3]).toBe(values[row].value);
    }
  });
});
