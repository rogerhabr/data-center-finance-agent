import { useEffect, useRef, useState } from 'react';
import {
  DRAFT_DEBOUNCE_MS,
  HISTORY_PER_MODEL,
  browserStore,
  pushVersion,
  versionId,
  writeDraft,
  type Draft,
  type Store,
  type VersionReason,
} from './autosave.js';
import type { ModelInputs } from './engine/types.js';
import type { Stage } from './state.js';

/**
 * How long the version history should reach back over a continuous session.
 *
 * `estimated`: a working afternoon on one case. It is here as a span rather than as
 * an interval because the span is the thing anyone has an opinion about — "can I get
 * back to what this looked like before lunch" — and the interval follows from it.
 */
export const HISTORY_SPAN_MS = 150 * 60 * 1000;

/**
 * The shortest gap between two versions of the same model.
 *
 * `derived`: the span above divided by the number of versions kept, so a session of
 * unbroken editing fills the history exactly once rather than overwriting it four
 * times over. With 21 versions that is a little over seven minutes.
 *
 * An explicit save ignores this. A save is a statement that this state matters, and
 * suppressing it because a timer has not elapsed would lose the one version the
 * reader deliberately asked for.
 */
export const HISTORY_MIN_GAP_MS = Math.round(HISTORY_SPAN_MS / HISTORY_PER_MODEL);

export type AutosaveState = 'clean' | 'pending' | 'kept' | 'blocked';

export interface AutosaveStatus {
  state: AutosaveState;
  /** When the draft was last written. */
  at: string | null;
  /** Why nothing is being kept, when that is the case. */
  note: string | null;
}

export interface AutosaveSubject {
  inputs: ModelInputs;
  name: string;
  stage: Stage;
  modelId: string | null;
  /** The `savedAt` of the saved model this work came from, when there is one. */
  baseSavedAt: string | null;
  /**
   * Whether there is anything worth keeping.
   *
   * The landing page is not a subject, and neither is an empty case: writing a draft
   * of a blank model would mean every visit ends with a recoverable draft of nothing,
   * and the recovery prompt would be worth less than the attention it costs.
   */
  enabled: boolean;
}

/**
 * Keep the work in front of the reader without being asked.
 *
 * Deliberately not a save. This writes the draft key and the version history; the
 * saved models are only ever written by the Save button. The distinction is what
 * makes it safe to run continuously on a document other people read.
 *
 * Returns what to show: the three ordinary states, and `blocked` when the browser
 * is refusing to store anything — which has to be said out loud rather than shown as
 * a reassuring tick, because a reader who believes their work is being kept and is
 * wrong is worse off than one who knows it is not.
 */
export function useAutosave(subject: AutosaveSubject, store: Store | null = browserStore()): AutosaveStatus {
  const [status, setStatus] = useState<AutosaveStatus>({ state: 'clean', at: null, note: null });

  // The latest subject, readable from a timer and from the unload handler without
  // either of them being re-registered on every keystroke.
  const latest = useRef(subject);
  latest.current = subject;

  const lastVersionAt = useRef(0);
  /** The payload last written, so an unchanged subject does not rewrite the draft. */
  const lastWritten = useRef<string | null>(null);

  useEffect(() => {
    if (!subject.enabled) return;

    const payload = JSON.stringify({
      inputs: subject.inputs,
      name: subject.name,
      stage: subject.stage,
      modelId: subject.modelId,
    });
    if (payload === lastWritten.current) return;

    setStatus((prev) => ({ ...prev, state: prev.state === 'blocked' ? 'blocked' : 'pending' }));

    const timer = setTimeout(() => {
      const outcome = keep(store, latest.current, lastVersionAt, 'autosave');
      lastWritten.current = payload;
      setStatus(outcome);
    }, DRAFT_DEBOUNCE_MS);

    return () => clearTimeout(timer);
  }, [subject.inputs, subject.name, subject.stage, subject.modelId, subject.enabled, store]);

  /*
   * A closing tab does not wait for a debounce.
   *
   * `pagehide` rather than `beforeunload`: it fires on the mobile and back-forward
   * cache paths that `beforeunload` misses, which are exactly the ways a phone
   * leaves a page. Synchronous, because anything asynchronous here is not run.
   */
  useEffect(() => {
    const flush = () => {
      if (!latest.current.enabled) return;
      keep(store, latest.current, lastVersionAt, 'autosave');
    };
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      // And on unmount, which is how closing a model leaves the workspace.
      flush();
    };
  }, [store]);

  return status;
}

/**
 * Write the draft, and a version when enough time has passed.
 *
 * Exported for the explicit-save path, which passes `'save'` and bypasses the gap.
 */
export function keep(
  store: Store | null,
  subject: AutosaveSubject,
  lastVersionAt: { current: number },
  reason: VersionReason,
  now: Date = new Date(),
): AutosaveStatus {
  const draft: Draft = {
    modelId: subject.modelId,
    name: subject.name,
    stage: subject.stage,
    savedAt: now.toISOString(),
    baseSavedAt: subject.baseSavedAt,
    inputs: subject.inputs,
  };

  const wroteDraft = writeDraft(store, draft);

  const dueForVersion = reason !== 'autosave' || now.getTime() - lastVersionAt.current >= HISTORY_MIN_GAP_MS;
  let versionNote: string | null = null;
  if (dueForVersion) {
    const outcome = pushVersion(store, {
      vid: versionId(now),
      modelId: subject.modelId,
      name: subject.name,
      savedAt: now.toISOString(),
      reason,
      inputs: subject.inputs,
    });
    if (outcome.ok) lastVersionAt.current = now.getTime();
    else versionNote = outcome.error ?? null;
  }

  if (!wroteDraft) {
    return {
      state: 'blocked',
      at: null,
      note: 'This browser is not storing anything locally, so nothing here is being kept. Save the model to your account, or export the workbook, before you close the tab.',
    };
  }
  return { state: 'kept', at: draft.savedAt, note: versionNote };
}
