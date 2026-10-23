import { useMemo, useState } from 'react';
import {
  agoInWords,
  browserStore,
  changedFields,
  listVersions,
  type FieldChange,
  type Store,
  type Version,
} from '../autosave.js';
import type { ModelInputs } from '../engine/types.js';

const REASON: Record<Version['reason'], { badge: string; title: string }> = {
  save: { badge: 'SAVED', title: 'Written when the model was saved' },
  autosave: { badge: 'KEPT', title: 'Kept automatically while the case was being worked on' },
  restore: { badge: 'RESTORED', title: 'Written when an earlier version was restored' },
};

interface VersionHistoryProps {
  /** The model whose history to show. Null is the history of work never saved. */
  modelId: string | null;
  /** The case as it stands, so each version can say what returning to it would change. */
  current: ModelInputs;
  onRestore: (version: Version) => void;
  onClose: () => void;
  store?: Store | null;
  now?: Date;
}

/**
 * What this case used to look like, and what going back would cost.
 *
 * Every row carries its own diff against the case in front of the reader, because the
 * question asked of a version list is never "what time was it" — it is "which of these
 * is the one before I re-geared it". A list of timestamps cannot answer that; a list of
 * timestamps each saying "financing, 3 assumptions" can.
 *
 * Restoring does not delete anything. The current state is written to the history as
 * its own version first, so a restore is reversible — which is the only thing that
 * makes a one-click restore safe to offer at all.
 */
export function VersionHistory({
  modelId,
  current,
  onRestore,
  onClose,
  store = browserStore(),
  now = new Date(),
}: VersionHistoryProps) {
  const [expanded, setExpanded] = useState<string | null>(null);

  const versions = useMemo(() => listVersions(store, modelId), [store, modelId]);
  const diffs = useMemo(() => {
    const map = new Map<string, FieldChange[]>();
    for (const v of versions) map.set(v.vid, changedFields(current, v.inputs));
    return map;
  }, [versions, current]);

  return (
    <aside className="sidePanel versionPanel" role="dialog" aria-label="Version history">
      <header>
        <div>
          <p className="eyebrow">VERSION HISTORY</p>
          <h2>{modelId ? 'This model' : 'Work not yet saved'}</h2>
        </div>
        <button type="button" className="panelClose" onClick={onClose} aria-label="Close version history">
          ×
        </button>
      </header>

      {versions.length === 0 ? (
        <p className="versionEmpty">
          Nothing kept yet. A version is written when you save, and automatically while a case is
          being worked on — but not more often than the history can hold, so there is a gap between
          them rather than one version per keystroke.
        </p>
      ) : (
        <ol className="versionList">
          {versions.map((version) => {
            const changes = diffs.get(version.vid) ?? [];
            const isOpen = expanded === version.vid;
            return (
              <li key={version.vid} className={isOpen ? 'versionRow is-open' : 'versionRow'}>
                <div className="versionMeta">
                  <b title={REASON[version.reason].title}>{REASON[version.reason].badge}</b>
                  <span>{agoInWords(version.savedAt, now)}</span>
                  <small>{new Date(version.savedAt).toLocaleString()}</small>
                </div>
                <p className="versionDiff">
                  {changes.length === 0 ? (
                    'Identical to the case in front of you.'
                  ) : (
                    <>
                      {changes.length} assumption{changes.length === 1 ? '' : 's'} differ.{' '}
                      <button type="button" onClick={() => setExpanded(isOpen ? null : version.vid)}>
                        {isOpen ? 'Hide' : 'Which'}
                      </button>
                    </>
                  )}
                </p>
                {isOpen ? (
                  <dl className="versionFields">
                    {changes.map((change) => (
                      <div key={change.path}>
                        <dt>{change.path}</dt>
                        {/* Both sides, because "gearingPct differs" is not a decision and
                            "65 → 71" is. Rendered as text rather than formatted: these are
                            stored values and inventing a unit for them here would be a
                            second opinion about what the field means. */}
                        <dd>
                          <s>{describe(change.from)}</s> → <b>{describe(change.to)}</b>
                        </dd>
                      </div>
                    ))}
                  </dl>
                ) : null}
                <button
                  type="button"
                  className="outlineButton versionRestore"
                  disabled={changes.length === 0}
                  onClick={() => onRestore(version)}
                >
                  {changes.length === 0 ? 'Already here' : 'Return to this'}
                </button>
              </li>
            );
          })}
        </ol>
      )}

      <p className="versionNote">
        Versions are kept in this browser only. They are not in your account and they will not
        follow you to another machine — export the workbook for anything that has to travel.
      </p>
    </aside>
  );
}

/**
 * A stored value, as a reader can check it.
 *
 * A collection prints its size rather than its contents: forty-seven priced bill lines
 * on one line of a diff is unreadable, and the count is the thing that distinguishes
 * "the bill was empty" from "the bill was priced".
 */
function describe(value: unknown): string {
  if (value === null || value === undefined) return 'none';
  if (Array.isArray(value)) return `${value.length} item${value.length === 1 ? '' : 's'}`;
  if (typeof value === 'object') return 'a record';
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  if (typeof value === 'number') return value.toLocaleString('en-US', { maximumFractionDigits: 4 });
  return String(value) || 'empty';
}
