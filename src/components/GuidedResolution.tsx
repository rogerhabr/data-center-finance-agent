import { useState } from 'react';
import { ResolutionBalloon } from './ResolutionBalloon.js';
import { resolveIssue, type Issue } from '../help/resolutions.js';
import type { SensitivityAxis } from '../engine/sensitivity.js';
import type { ModelInputs, ModelResults } from '../engine/types.js';

/**
 * The trigger and the balloon, together, for any failed value on any stage.
 *
 * Extracted because three surfaces need it — the covenant table, the panel's findings and
 * the review checks — and three copies of "open a balloon beside the row" would drift. The
 * Financing table keeps its own wiring because its balloon opens in a spanning table row
 * rather than inline, which is a layout difference rather than a behavioural one.
 *
 * Renders nothing at all unless the value failed. A passing value has nothing to resolve,
 * and a trigger on one is furniture that teaches the reader to ignore triggers.
 */
interface Props {
  issue: Issue;
  failed: boolean;
  inputs: ModelInputs;
  results: ModelResults;
  /** Absent where the surface cannot change inputs; steps then read as advice only. */
  onApplyAxis?: (axis: SensitivityAxis, value: number) => void;
}

export function GuidedResolution({ issue, failed, inputs, results, onApplyAxis }: Props) {
  const [open, setOpen] = useState(false);
  if (!failed) return null;

  const resolution = resolveIssue(issue, inputs, results);
  /*
   * On a surface that cannot edit the case, a step's figure is kept and its button is not.
   *
   * Found by opening the panel in a browser: two buttons rendered on a page with no apply
   * handler, so clicking them did nothing at all. That is the same defect as a button that
   * leaves the value failing, and worse in one way — it is silent. The figure is still
   * worth reading, so the step becomes advice and names the stage to change it on.
   */
  const steps = onApplyAxis
    ? resolution.steps
    : resolution.steps.map((step) =>
        step.apply === null
          ? step
          : {
              ...step,
              apply: null,
              why: `${step.why} Change it on ${step.stage}; this page reads the case rather than editing it.`,
            },
      );

  return (
    <>
      <button
        type="button"
        className="resolutionTrigger"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {open ? 'Hide the steps' : 'How to resolve this'}
      </button>
      {open ? (
        <ResolutionBalloon
          label={issue.label}
          resolution={{ ...resolution, steps }}
          onApply={(step) => {
            if (!step.apply || !onApplyAxis) return;
            onApplyAxis(step.apply.axis, step.apply.value);
            setOpen(false);
          }}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}
