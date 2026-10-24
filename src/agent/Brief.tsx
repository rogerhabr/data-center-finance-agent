import { useCallback, useState } from 'react';
import type { ModelInputs } from '../engine/types.js';
import { applyFailure, applyTurn, labelFor, openBrief, requestFor, type BriefState } from './brief.js';
import { Conversation } from './Conversation.js';
import { httpClient, RodgeUnavailable, type RodgeClient } from './client.js';

/**
 * Taking the brief: the screen over the conversation.
 *
 * Thin on purpose. Every decision about what a turn does to the thread, the case and the
 * line lives in `brief.ts` and is tested there; this calls the server, hands the result to
 * those functions, and draws the result. The repository has no DOM test harness and this
 * is why it does not need one.
 *
 * The case is owned here and travels with each turn. The server applies the turn's writes
 * to the copy it was sent and sends it back; nothing of an unsaved case rests on it, which
 * is the same bargain `converse` and `extract` already make.
 *
 * WHEN THERE IS NO MODEL. It says so and offers the forms. There is deliberately no
 * deterministic fallback: degrading a conversation into a fixed list of questions would be
 * serving the thing this replaced while still calling it Rodge.
 */

export interface BriefProps {
  /** The case as it stands. Handed back through `onDone` with whatever was recorded on it. */
  inputs: ModelInputs;
  /** Taken when Rodge has enough, or when the person would rather fill the forms. */
  onDone: (inputs: ModelInputs) => void;
  /** Injectable so the screen can be driven without a server. */
  client?: RodgeClient;
}

export function Brief({ inputs, onDone, client = httpClient }: BriefProps) {
  const [state, setState] = useState<BriefState>(() => openBrief(inputs));
  const [busy, setBusy] = useState(false);

  const say = useCallback(
    async (said: string) => {
      setBusy(true);
      try {
        const out = await client.intake(requestFor(state, said));
        const next = applyTurn(state, said, out);
        setState(next);
        if (next.done) onDone(next.scenario);
      } catch (error) {
        setState(
          applyFailure(
            state,
            error instanceof RodgeUnavailable && error.unconfigured,
            error instanceof Error ? error.message : 'Something went wrong taking that down.',
          ),
        );
      } finally {
        setBusy(false);
      }
    },
    [client, onDone, state],
  );

  if (state.unavailable) {
    return (
      <section className="rodgeTalk" aria-label="Rodge is not available">
        <p className="rodgeSaid rodgeSaid--him">{state.unavailable}</p>
        <div className="rodgeStarters">
          <button type="button" className="outlineButton" onClick={() => onDone(state.scenario)}>
            Fill it in myself
          </button>
        </div>
      </section>
    );
  }

  return (
    <Conversation
      turns={state.past}
      current={state.line}
      hint={labelFor(state)}
      retry={state.retry}
      busy={busy}
      onSay={say}
    />
  );
}
