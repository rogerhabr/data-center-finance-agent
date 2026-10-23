import { deleteRemoteModel, listRemoteModels, remoteEnabled } from './remote.js';
import { deleteModel, hydrate, listSavedModels, type SavedModel } from './state.js';

/**
 * Where a saved model can be read from.
 *
 * A model saved on this machine lives in `localStorage`; one saved while signed
 * in also lives against the account. They are the same model, and the landing
 * page has to show it once — but the distinction matters when it is missing from
 * one side, because that is what tells you whether opening it on another machine
 * will work.
 */
export type ModelOrigin = 'device' | 'account' | 'both';

export interface MergedModel extends SavedModel {
  origin: ModelOrigin;
}

export interface ModelList {
  models: MergedModel[];
  /** Set when the account could not be reached; the local list still stands. */
  remoteError?: string;
}

/**
 * Local and account models, reconciled by id.
 *
 * Local wins on content when both hold the same id: it is what the user last had
 * in front of them, and a sync that failed silently should not quietly replace
 * their work with an older server copy. The origin still records that both sides
 * hold it.
 */
export async function listAllModels(): Promise<ModelList> {
  const local = listSavedModels();
  if (!remoteEnabled) {
    return { models: local.map((m) => ({ ...m, origin: 'device' as const })) };
  }

  const remote = await listRemoteModels();
  if (!remote.ok) {
    return {
      models: local.map((m) => ({ ...m, origin: 'device' as const })),
      remoteError: remote.error,
    };
  }

  const byId = new Map<string, MergedModel>();
  // Hydrated on the way in, exactly as the local ones are. An account model is
  // whatever JSON was written the day it was saved, and a case saved before a
  // section existed comes back missing that section's whole key — which the
  // engine then reads straight through and throws on, blanking the page.
  for (const m of remote.data ?? []) {
    byId.set(m.id, { ...m, inputs: hydrate(m.inputs), origin: 'account' });
  }
  for (const m of local) {
    const existing = byId.get(m.id);
    byId.set(m.id, { ...m, origin: existing ? 'both' : 'device' });
  }

  return {
    models: [...byId.values()].sort((a, b) => b.savedAt.localeCompare(a.savedAt)),
  };
}

/**
 * Removes a model from wherever it is held. The local delete is unconditional so
 * a failed network call cannot leave a model the user has just deleted sitting
 * on their own machine.
 */
export async function deleteEverywhere(model: MergedModel): Promise<{ error?: string }> {
  deleteModel(model.id);
  if (!remoteEnabled || model.origin === 'device') return {};
  const result = await deleteRemoteModel(model.id);
  return result.ok ? {} : { error: result.error };
}
