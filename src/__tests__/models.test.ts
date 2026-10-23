import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SavedModel } from '../state.js';

const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
  clear: () => store.clear(),
});

const remote = { models: [] as SavedModel[], fail: null as string | null, deleted: [] as string[] };
vi.mock('../remote', () => ({
  remoteEnabled: true,
  listRemoteModels: async () =>
    remote.fail ? { ok: false, error: remote.fail } : { ok: true, data: remote.models },
  deleteRemoteModel: async (id: string) => {
    remote.deleted.push(id);
    return { ok: true };
  },
}));

const { listAllModels, deleteEverywhere } = await import('../models.js');
const { saveModel, listSavedModels } = await import('../state.js');
const { defaultInputs } = await import('../engine/defaults.js');

const model = (id: string, name: string, savedAt: string): SavedModel => ({
  id,
  name,
  savedAt,
  inputs: defaultInputs('dammam'),
});

beforeEach(() => {
  store.clear();
  remote.models = [];
  remote.fail = null;
  remote.deleted = [];
});
afterEach(() => vi.clearAllMocks());

describe('local and account models are reconciled', () => {
  it('shows a model held only in the account — the whole point of the listing', async () => {
    remote.models = [model('r1', 'From the office', '2026-08-01T00:00:00.000Z')];
    const { models } = await listAllModels();
    expect(models).toHaveLength(1);
    expect(models[0].origin).toBe('account');
  });

  it('marks a model held on both sides once, not twice', async () => {
    saveModel('Shared', defaultInputs('dammam'));
    const local = listSavedModels()[0];
    remote.models = [model(local.id, 'Shared', local.savedAt)];
    const { models } = await listAllModels();
    expect(models).toHaveLength(1);
    expect(models[0].origin).toBe('both');
  });

  it('marks a device-only model so nobody expects it elsewhere', async () => {
    saveModel('Local only', defaultInputs('dammam'));
    const { models } = await listAllModels();
    expect(models[0].origin).toBe('device');
  });

  it('prefers the local copy when both hold the same id', async () => {
    saveModel('Case', defaultInputs('dammam'));
    const local = listSavedModels()[0];
    const stale = model(local.id, 'Case', local.savedAt);
    stale.inputs.technical.dlcLoadKw = 1;
    remote.models = [stale];
    const { models } = await listAllModels();
    // A sync that failed quietly must not replace what the user last had open
    // with an older server copy.
    expect(models[0].inputs.technical.dlcLoadKw).toBe(
      local.inputs.technical.dlcLoadKw,
    );
  });

  it('falls back to the device list and says why when the account is unreachable', async () => {
    saveModel('Case', defaultInputs('dammam'));
    remote.fail = 'Token rejected.';
    const { models, remoteError } = await listAllModels();
    expect(models).toHaveLength(1);
    expect(models[0].origin).toBe('device');
    expect(remoteError).toBe('Token rejected.');
  });

  it('deletes from both sides, and locally even for an account-only model', async () => {
    saveModel('Case', defaultInputs('dammam'));
    const local = listSavedModels()[0];
    remote.models = [model(local.id, 'Case', local.savedAt)];
    const [merged] = (await listAllModels()).models;
    await deleteEverywhere(merged);
    expect(listSavedModels()).toHaveLength(0);
    expect(remote.deleted).toEqual([local.id]);
  });

  it('does not call the account for a model it never held', async () => {
    saveModel('Local only', defaultInputs('dammam'));
    const [merged] = (await listAllModels()).models;
    await deleteEverywhere(merged);
    expect(remote.deleted).toEqual([]);
  });
});
