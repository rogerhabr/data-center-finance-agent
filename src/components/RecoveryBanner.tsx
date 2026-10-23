import { agoInWords, sectionsTouched, type Recovery } from '../autosave.js';

const SECTION_LABELS: Record<string, string> = {
  technical: 'architecture',
  cost: 'cost basis',
  boq: 'bill of quantities',
  commercial: 'revenue',
  energy: 'energy',
  opex: 'operating cost',
  finance: 'financing',
  criteria: 'criteria',
  procurement: 'procurement',
  programme: 'programme',
};

interface RecoveryBannerProps {
  recovery: Recovery;
  onRestore: () => void;
  onDiscard: () => void;
  /** Injected so the age does not change between a render and a test. */
  now?: Date;
}

/**
 * The offer to pick work back up, made once, on arrival.
 *
 * It states three things and decides none of them: how old the work is, what it is
 * attached to, and what restoring would change. The last is why `changedFields`
 * returns fields rather than a boolean — "17 assumptions differ from the saved copy,
 * across financing and energy" is something a reader can judge. "You have unsaved
 * changes" is something they learn to click past.
 *
 * Discard is as prominent as restore and is never the default. The draft is the only
 * copy of work that was never saved, and a banner that quietly expired it would lose
 * exactly the session this feature exists for.
 */
export function RecoveryBanner({ recovery, onRestore, onDiscard, now = new Date() }: RecoveryBannerProps) {
  const { draft, against, changed, stale } = recovery;
  const sections = sectionsTouched(changed).map((s) => SECTION_LABELS[s] ?? s);

  return (
    <section className="recoveryBanner" role="region" aria-label="Unsaved work">
      <div className="recoveryHead">
        <b>Unsaved work from {agoInWords(draft.savedAt, now)}</b>
        <span>
          {against ? (
            <>
              {changed.length} assumption{changed.length === 1 ? '' : 's'} differ from the saved
              copy of <i>{against.name}</i>
              {sections.length ? <> — in {sections.join(', ')}</> : null}.
            </>
          ) : draft.modelId ? (
            <>
              This was being edited as <i>{draft.name || 'an unnamed case'}</i>, and the model it
              belonged to is no longer here. The draft is the only copy.
            </>
          ) : (
            <>
              <i>{draft.name || 'An unnamed case'}</i> was never saved, so this draft is the only
              copy of it.
            </>
          )}
        </span>
        {stale ? (
          /*
           * The one case where restoring is not simply "carry on".
           *
           * The saved model has been saved again since this draft was taken — from
           * another machine, through the account — so restoring re-opens a state that
           * predates somebody's save. Said, not prevented: it is the reader's work and
           * their call, and the alternative is an app that silently discards one of the
           * two.
           */
          <strong className="recoveryStale">
            The saved copy has been saved again since this draft was taken. Restoring returns to
            the older state; it does not merge the two.
          </strong>
        ) : null}
      </div>
      <div className="recoveryActions">
        <button type="button" className="actionPrimary" onClick={onRestore}>
          Pick it back up
        </button>
        <button type="button" className="outlineButton" onClick={onDiscard}>
          Discard the draft
        </button>
      </div>
    </section>
  );
}
