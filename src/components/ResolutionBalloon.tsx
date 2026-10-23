import type { Resolution, ResolutionStep } from '../help/resolve.js';

/**
 * Step-by-step guided resolution, anchored to the value that failed.
 *
 * A balloon rather than a panel, and beside the row rather than at the top of the page,
 * because the question it answers is "what do I do about *this*" and a reader who has to
 * carry a row's identity to somewhere else has already lost it.
 *
 * It is not the same shape as `ActionBalloon`, which asks for a decision between two
 * remedies and disappears when either is taken. This is ordered instruction: the first
 * step is the one that resolves the value with the least violence to the rest of the
 * case, and the later ones are there because the first may not be a lever the reader
 * actually holds. Steps carrying a figure the model derived get a button; the rest name a
 * field and a direction and deliberately do not, because a plausible number in place of a
 * derived one is the thing this whole model is built not to do.
 */

interface Props {
  resolution: Resolution;
  /** The row it belongs to, for the label the reader sees. */
  label: string;
  /** Applies a step. Only ever called for a step carrying a derived target. */
  onApply: (step: ResolutionStep) => void;
  onClose: () => void;
}

export function ResolutionBalloon({ resolution, label, onApply, onClose }: Props) {
  const { gap, steps, blocked } = resolution;

  return (
    <aside className="resolutionBalloon" role="note" aria-label={`How to resolve ${label}`}>
      <div className="resolutionHead">
        <div>
          <span className="eyebrow">GUIDED RESOLUTION</span>
          <b>{gap}</b>
        </div>
        <button type="button" className="resolutionClose" onClick={onClose} aria-label="Close">
          ×
        </button>
      </div>

      {blocked ? (
        <p className="resolutionBlocked">{blocked}</p>
      ) : (
        <>
          <p className="resolutionLede">
            In order. The first step is the one that resolves it with the least change to
            the rest of the case; take a later one instead if the first is not a lever you
            hold.
          </p>
          <ol className="resolutionSteps">
            {steps.map((step, i) => (
              <li key={step.action}>
                <div className="resolutionStepHead">
                  <span className="resolutionStepIndex">{i + 1}</span>
                  <b>{step.action}</b>
                  <em>{step.stage}</em>
                </div>
                <small>{step.why}</small>
                {step.apply ? (
                  <button type="button" className="resolutionApply" onClick={() => onApply(step)}>
                    Apply this
                    <small>sets the field to the figure the model solved for</small>
                  </button>
                ) : (
                  /* No button, and the reason is stated rather than left as an absence. */
                  <span className="resolutionManual">
                    No figure to apply — the model can say which way this moves the value, not
                    by how much. That is your judgement on this deal.
                  </span>
                )}
              </li>
            ))}
          </ol>
        </>
      )}
    </aside>
  );
}
