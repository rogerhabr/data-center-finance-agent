import { hydrate, type SavedModel, type Stage } from './state.js';
import type { ModelInputs } from './engine/types.js';

/**
 * Work in progress, kept without being asked.
 *
 * The problem this solves is narrow and real: until now the only thing that wrote a
 * model to disk was the Save button, so a tab closed on an hour of entered
 * assumptions lost the hour. Nothing in the app even knew the work had existed.
 *
 * Three separate mechanisms, deliberately not one:
 *
 *  - The DRAFT is the single piece of work in front of you, rewritten as you type.
 *    It is not a save. It never touches `dcfa.savedModels.v1`, so an autosave can
 *    never alter a model somebody has already shown to a lender — which is the
 *    failure mode that makes most autosave implementations unusable on a document
 *    with external readers.
 *
 *  - RECOVERY is the offer made on the next visit, and only when there is something
 *    to offer: a draft that differs from the saved model it came from. A draft that
 *    matches its save is not recoverable work, it is noise, and prompting about it
 *    teaches people to dismiss the prompt.
 *
 *  - HISTORY is the series of past states of a model, so "what did this look like
 *    before I re-geared it" has an answer. Capped, because localStorage is small
 *    and silently losing the newest version to keep the oldest would be the wrong
 *    way round.
 *
 * Every function here takes its store and its clock, so the behaviour is testable
 * without a browser and the quota path is testable at all.
 */

export const DRAFT_KEY = 'dcfa.draft.v1';
export const HISTORY_KEY = 'dcfa.versions.v1';

/**
 * The subset of `Storage` used here.
 *
 * Injected rather than reached for, because the interesting behaviour is what
 * happens when `setItem` throws, and a real `localStorage` cannot be made to throw
 * on demand.
 */
export interface Store {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** The browser's store, or nothing when the document has none. */
export function browserStore(): Store | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    return localStorage;
  } catch {
    // Accessing localStorage itself throws when site data is blocked.
    return null;
  }
}

export interface Draft {
  /** The saved model this work came from, or null when it has never been saved. */
  modelId: string | null;
  /** The name in the save box, which may not be the saved model's name yet. */
  name: string;
  /** Where the reader was standing, so recovery returns them to it. */
  stage: Stage;
  /** When this draft was written. */
  savedAt: string;
  /**
   * The `savedAt` of the model this draft was opened from.
   *
   * Carried so recovery can tell the difference between "you have unsaved work" and
   * "you have unsaved work and the saved copy has moved since" — the second happens
   * when the same model was saved from another machine through the account, and
   * silently restoring over it would discard a colleague's save.
   */
  baseSavedAt: string | null;
  inputs: ModelInputs;
}

export type VersionReason = 'autosave' | 'save' | 'restore';

export interface Version {
  /** Identifies this version. Not the model's id; one model has many. */
  vid: string;
  modelId: string | null;
  name: string;
  savedAt: string;
  reason: VersionReason;
  inputs: ModelInputs;
}

/**
 * How long to wait after the last keystroke before writing the draft.
 *
 * `estimated`. It is a judgement about typing, not a measurement of anything: long
 * enough that a burst of digits in a number field is one write rather than six,
 * short enough that a tab closed mid-thought loses less than a sentence of work.
 * The cost being traded against is a `JSON.stringify` of the model — measured at
 * 2,984 characters for the reference case and 12,252 with a fully priced bill, so
 * the write itself is not what sets this number.
 */
export const DRAFT_DEBOUNCE_MS = 900;

/**
 * The soft budget for the whole version history, in characters of JSON.
 *
 * `estimated` as a figure, `derived` as a consequence: a model with a fully priced
 * 47-line bill measures 12,252 characters, so this budget holds at least twenty
 * such versions, and many more of a case whose bill is not yet priced.
 *
 * It is a soft cap and not the real protection. The real protection is that
 * `pushVersion` prunes in response to the store actually refusing the write, which
 * is a measurement rather than an assumption about a quota this code cannot see.
 * The budget exists so that reads stay cheap and so the history does not crowd out
 * the saved models it sits beside in the same origin.
 */
export const HISTORY_BUDGET_CHARS = 262_144;

/**
 * How many versions of one model to keep, at most.
 *
 * `derived`: the budget above divided by the measured size of a fully priced model
 * is about twenty-one, and a limit higher than the budget can hold would only be
 * reached by pruning, which loses history in a less predictable order than a stated
 * count does.
 */
export const HISTORY_PER_MODEL = Math.floor(HISTORY_BUDGET_CHARS / 12_252);

/* ------------------------------------------------------------------ the draft */

/** Writes the draft. Returns false when the store refused it. */
export function writeDraft(store: Store | null, draft: Draft): boolean {
  if (!store) return false;
  try {
    store.setItem(DRAFT_KEY, JSON.stringify(draft));
    return true;
  } catch {
    return false;
  }
}

/** The stored draft, or null when there is none or it cannot be read. */
export function readDraft(store: Store | null): Draft | null {
  if (!store) return null;
  let parsed: unknown;
  try {
    const raw = store.getItem(DRAFT_KEY);
    if (!raw) return null;
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  const draft = parsed as Partial<Draft> | null;
  if (!draft || typeof draft !== 'object' || !draft.inputs || typeof draft.savedAt !== 'string') {
    return null;
  }
  return {
    modelId: typeof draft.modelId === 'string' ? draft.modelId : null,
    name: typeof draft.name === 'string' ? draft.name : '',
    stage: (typeof draft.stage === 'string' ? draft.stage : 'architecture') as Stage,
    savedAt: draft.savedAt,
    baseSavedAt: typeof draft.baseSavedAt === 'string' ? draft.baseSavedAt : null,
    // Through `hydrate`, because a draft written by an older build is exactly as
    // partial as a saved model written by one, and the same reasoning applies: a
    // missing section must become its documented fallback, not `undefined`.
    inputs: hydrate(draft.inputs as Partial<ModelInputs>),
  };
}

export function clearDraft(store: Store | null): void {
  if (!store) return;
  try {
    store.removeItem(DRAFT_KEY);
  } catch {
    // Nothing to do and nothing to report: the draft is stale, not dangerous.
  }
}

/* ---------------------------------------------------------------- the diff */

export interface FieldChange {
  /** Dotted path, e.g. `finance.gearingPct`. */
  path: string;
  from: unknown;
  to: unknown;
}

/**
 * Which fields differ between two sets of inputs.
 *
 * Used for two things that look similar and are not: deciding whether a draft is
 * worth offering, and telling the reader what restoring it would change. The second
 * is why this returns the fields rather than a boolean — "17 assumptions differ" is
 * a prompt somebody can act on, "you have unsaved changes" is one they dismiss.
 *
 * Collections — the bill's entries, the procurement packages, an imported programme
 * — are compared whole and reported as one path. Diffing inside them would produce
 * a hundred paths for one pasted tender return, which is less informative than one.
 */
export function changedFields(a: ModelInputs, b: ModelInputs): FieldChange[] {
  const changes: FieldChange[] = [];
  const sections = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof ModelInputs>;
  for (const section of [...sections].sort()) {
    // The ledger records who wrote each field and from what. It changes with every
    // write, so listing it would double every change with a second line saying the
    // first was recorded.
    if (section === 'ledger') continue;
    const left = a[section] as unknown;
    const right = b[section] as unknown;
    if (left === right) continue;
    // A section that is not a plain object — `programme` is a snapshot or null — is
    // one quantity as far as this is concerned.
    if (!isPlainObject(left) || !isPlainObject(right)) {
      if (!same(left, right)) changes.push({ path: section, from: left, to: right });
      continue;
    }
    const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
    for (const key of [...keys].sort()) {
      const from = left[key];
      const to = right[key];
      if (!same(from, to)) changes.push({ path: `${section}.${key}`, from, to });
    }
  }
  return changes;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Equality for a stored field.
 *
 * Deliberately `JSON.stringify` for collections rather than a deep walk: these are
 * values read out of a store that were put there by `JSON.stringify` in the first
 * place, so stringify round-trips them exactly and anything it drops was already
 * lost in the store.
 *
 * There is no separate arm for `undefined`. There was, and a mutation deleting it
 * survived the whole suite, which was the correct report: a key absent from one side
 * and `undefined` on the other is caught by `===`, and a key `undefined` against any
 * defined value falls through to `false` either way. The only input the arm changed
 * was `undefined` against `null`, and `hydrate` runs on every payload before it
 * reaches here, so no field arriving at this function is ever `undefined` against a
 * value at all. It was a branch that could not be reached and could not be tested.
 */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a === 'object' || typeof b === 'object') {
    return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  }
  return false;
}

/* ------------------------------------------------------------ the recovery */

export interface Recovery {
  draft: Draft;
  /** The saved model the draft came from, when it is still here. */
  against: SavedModel | null;
  /** What restoring would change, relative to `against`. Empty when there is no save. */
  changed: FieldChange[];
  /**
   * True when the saved model has been saved again since this draft was taken.
   *
   * Restoring is then not merely "continue where I left off": it would re-open work
   * that predates somebody's save. The prompt says so rather than deciding.
   */
  stale: boolean;
}

/**
 * Is there unsaved work to offer, and what would restoring it do?
 *
 * Returns null when there is nothing worth asking about. Three ways that happens,
 * and all three matter:
 *
 *  - no draft at all;
 *  - a draft of a model that is byte-for-byte its saved copy, which is what a draft
 *    looks like immediately after a save;
 *  - a draft that carries no entered work, so there is nothing in it to lose. Judged
 *    by `isEmpty`, injected, because what counts as an empty case is the engine's
 *    opinion and not this module's.
 */
export function recoveryOf(
  draft: Draft | null,
  savedModels: readonly SavedModel[],
  isEmpty: (inputs: ModelInputs) => boolean,
): Recovery | null {
  if (!draft) return null;
  if (isEmpty(draft.inputs)) return null;

  const against = draft.modelId ? (savedModels.find((m) => m.id === draft.modelId) ?? null) : null;
  if (!against) {
    // Never saved, or saved and then deleted. Either way the draft is the only copy,
    // so there is nothing to compare it against and everything to lose.
    return { draft, against: null, changed: [], stale: false };
  }

  const changed = changedFields(against.inputs, draft.inputs);
  if (changed.length === 0) return null;

  return {
    draft,
    against,
    changed,
    stale: draft.baseSavedAt !== null && against.savedAt > draft.baseSavedAt,
  };
}

/* -------------------------------------------------------------- the history */

export interface PushOutcome {
  ok: boolean;
  /** Versions dropped to make room, oldest first. Empty when nothing was pruned. */
  pruned: Version[];
  /** Why it failed, when it did. */
  error?: string;
}

/** Every stored version, newest first. */
export function listVersions(store: Store | null, modelId?: string | null): Version[] {
  if (!store) return [];
  let parsed: unknown;
  try {
    const raw = store.getItem(HISTORY_KEY);
    if (!raw) return [];
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const versions = (parsed as Partial<Version>[])
    .filter((v) => v && typeof v.vid === 'string' && typeof v.savedAt === 'string' && v.inputs)
    .map((v) => ({
      vid: v.vid as string,
      modelId: typeof v.modelId === 'string' ? v.modelId : null,
      name: typeof v.name === 'string' ? v.name : '',
      savedAt: v.savedAt as string,
      reason: (v.reason ?? 'autosave') as VersionReason,
      inputs: hydrate(v.inputs as Partial<ModelInputs>),
    }))
    .sort((x, y) => y.savedAt.localeCompare(x.savedAt));
  // `undefined` means every model; an explicit null means the versions of work that
  // has never been saved, which is a real and different question.
  return modelId === undefined ? versions : versions.filter((v) => v.modelId === modelId);
}

/**
 * Record a version, pruning until the store accepts it.
 *
 * The order of the three limits is the whole design:
 *
 *  1. Identical to the newest version of the same model? Do nothing. Otherwise an
 *     autosave timer turns the history into a hundred copies of one state and the
 *     interesting version falls off the end.
 *  2. More than `HISTORY_PER_MODEL` for this model, or over the character budget?
 *     Drop the oldest.
 *  3. Store still refuses it? Drop the oldest and try again, down to this version
 *     alone. The new version is never the one sacrificed — a history that keeps the
 *     oldest state and discards what just happened is worse than no history, because
 *     it looks like it is working.
 */
export function pushVersion(
  store: Store | null,
  version: Version,
  existing?: readonly Version[],
): PushOutcome {
  if (!store) return { ok: false, pruned: [], error: 'This browser is not storing anything locally.' };

  const all = existing ? [...existing] : listVersions(store);
  const newestOfModel = all
    .filter((v) => v.modelId === version.modelId)
    .sort((a, b) => b.savedAt.localeCompare(a.savedAt))[0];
  if (newestOfModel && changedFields(newestOfModel.inputs, version.inputs).length === 0) {
    return { ok: true, pruned: [] };
  }

  let keep = [version, ...all].sort((a, b) => b.savedAt.localeCompare(a.savedAt));
  const pruned: Version[] = [];

  const overCount = (list: Version[]): boolean =>
    list.filter((v) => v.modelId === version.modelId).length > HISTORY_PER_MODEL;

  // Count and budget first, so the common case never reaches the quota path.
  while (keep.length > 1 && (overCount(keep) || JSON.stringify(keep).length > HISTORY_BUDGET_CHARS)) {
    pruned.unshift(keep.pop() as Version);
  }

  for (;;) {
    try {
      store.setItem(HISTORY_KEY, JSON.stringify(keep));
      return { ok: true, pruned };
    } catch {
      if (keep.length <= 1) {
        return {
          ok: false,
          pruned,
          error: 'There is no room left in this browser to keep a version history.',
        };
      }
      pruned.unshift(keep.pop() as Version);
    }
  }
}

/** Builds a version id that sorts with, and is distinguishable within, its moment. */
export function versionId(at: Date, random: () => number = Math.random): string {
  return `v${at.getTime().toString(36)}${random().toString(36).slice(2, 7)}`;
}

/** Removes every version of one model. Used when the model itself is deleted. */
export function forgetVersions(store: Store | null, modelId: string): boolean {
  if (!store) return false;
  const keep = listVersions(store).filter((v) => v.modelId !== modelId);
  try {
    store.setItem(HISTORY_KEY, JSON.stringify(keep));
    return true;
  } catch {
    return false;
  }
}

/* ----------------------------------------------------------------- phrasing */

/**
 * How long ago, in words, without inventing precision.
 *
 * Under a minute is "moments ago" rather than a count of seconds, because the
 * timestamp was taken when the draft was written and the reader is being asked
 * whether to trust it — a seconds figure implies the draft is fresher than the
 * debounce can guarantee.
 *
 * A draft stamped in the future — a clock that moved, or a file carried between
 * machines — also reads as "moments ago", because every negative age is below the
 * first threshold. That is deliberate and it is why there is no clamp: a
 * `Math.max(0, …)` here changed no output for any input, so it was a reassuring line
 * that did nothing, and a mutation removing it survived the suite.
 */
export function agoInWords(then: string, now: Date): string {
  const at = new Date(then).getTime();
  if (Number.isNaN(at)) return 'at an unknown time';
  const seconds = Math.round((now.getTime() - at) / 1000);
  if (seconds < 60) return 'moments ago';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'} ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.round(hours / 24);
  return `${days} day${days === 1 ? '' : 's'} ago`;
}

/** The sections a change set touches, for a one-line summary of a restore. */
export function sectionsTouched(changes: readonly FieldChange[]): string[] {
  return [...new Set(changes.map((c) => c.path.split('.')[0]))].sort();
}
