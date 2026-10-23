import { useEffect, useRef, useState } from 'react';
import { runPanel } from './agents/panel.js';
import type { PanelReport } from './agents/types.js';
import type { ModelInputs, ModelResults } from './engine/types.js';

/**
 * The panel, computed off the render path.
 *
 * `runPanel` costs about 170 ms on a four-phase case, and the bulk of it is the
 * private-equity downside: twenty-one full re-runs of the model to bisect the rate
 * at which the covenant, the equity value and the preferred return each break.
 * That is real work and it is worth doing — it is the stress test a credit
 * committee asks for — but it was being done synchronously inside a `useMemo` on
 * every keystroke.
 *
 * Two things were wrong with that, and they are different problems:
 *
 * **The typing was janky.** A 170 ms block between a keypress and the character
 * appearing is felt, and holding a key down queued one pass per repeat.
 *
 * **The bars lied for a fifth of a second.** They showed the *previous*
 * specialist's answer while the specialists were busy computing the next one, with
 * nothing to say so. A progress bar that displays a stale number confidently is
 * worse than one that admits it is recomputing.
 *
 * So the pass is debounced off the keystroke and its state is exposed. While it is
 * in flight the strip shows the agents working — which they are — and when it lands
 * the bars travel to their new values. Nothing here fakes a delay to look busy: the
 * working state is on for exactly as long as the computation actually runs.
 */

/**
 * How long to wait after the last change before starting a pass.
 *
 * Long enough that typing a three-digit number is one pass rather than three, short
 * enough not to feel like lag on a deliberate edit. It is not a throttle — every
 * change restarts it — so a held key produces exactly one pass, after the key is
 * released.
 */
const DEBOUNCE_MS = 140;

export interface PanelState {
  /** The most recently completed panel. Never null: the first one is synchronous. */
  report: PanelReport;
  /**
   * A pass is running now, and `report` is the previous answer.
   *
   * The strip reads this to show the specialists at work instead of presenting an
   * out-of-date number as current.
   */
  working: boolean;
  /** Milliseconds the last completed pass took, for the strip's own honesty. */
  lastPassMs: number;
}

export function usePanel(inputs: ModelInputs, results: ModelResults): PanelState {
  /**
   * The first pass is synchronous, on purpose.
   *
   * An empty strip that fills a moment after the page arrives would be the right
   * behaviour if the panel could not be computed yet — but it can, and showing
   * nothing while it is computed makes the first paint a lie in the other
   * direction. One 170 ms pass at startup is paid once; the debounce covers every
   * pass after it.
   */
  const [state, setState] = useState<PanelState>(() => {
    const t0 = performance.now();
    const report = runPanel(inputs, results);
    return { report, working: false, lastPassMs: performance.now() - t0 };
  });

  /** The pass that is current. Anything older has its result discarded. */
  const generation = useRef(0);
  const first = useRef(true);

  useEffect(() => {
    // The synchronous pass above already answered for the initial inputs.
    if (first.current) {
      first.current = false;
      return;
    }

    const mine = generation.current + 1;
    generation.current = mine;
    setState((current) => ({ ...current, working: true }));

    const timer = window.setTimeout(() => {
      /**
       * Yielded to the browser before the work starts, so the working state
       * actually paints.
       *
       * Without the second hop the timeout callback runs in the same frame as the
       * state update that set `working`, React batches them, and the strip goes
       * straight from one settled answer to the next — which is what it did
       * before. The bar has to be seen to be recomputing for the recomputation to
       * be worth telling anyone about.
       */
      requestAnimationFrame(() => {
        // Superseded while we waited: drop it rather than paint a stale answer.
        if (generation.current !== mine) return;
        const t0 = performance.now();
        const report = runPanel(inputs, results);
        if (generation.current !== mine) return;
        setState({ report, working: false, lastPassMs: performance.now() - t0 });
      });
    }, DEBOUNCE_MS);

    return () => window.clearTimeout(timer);
  }, [inputs, results]);

  return state;
}
