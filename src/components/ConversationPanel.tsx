import { useCallback, useRef, useState } from 'react';
import { ExtractUnavailable, httpClient, type AgentRunView, type RunClient, type RunEntryView } from '../agent/client.js';
import { queuedButWaiting, turnFor } from '../agent/conversation.js';
import { metricText, narrate, type Line } from '../agent/narrate.js';
import { hydrate } from '../state.js';
import type { ModelInputs } from '../engine/types.js';

/**
 * The front door.
 *
 * Everything behind this panel already existed and had no caller: a durable run that plans,
 * sets inputs on a real scenario, calls the engine, reads the delivered workbook, and ends
 * with a conclusion whose every figure is a reference into a result the engine produced. What
 * was missing was a way to ask it for something in words and watch it answer.
 *
 * **Why it is a conversation and not a prompt box.** A run cannot be a request: the platform
 * kills a function at sixty seconds and a real question takes minutes, so the run is advanced
 * a turn at a time by whoever is watching. That constraint turns out to be the feature — the
 * work is legible while it happens rather than only once it is over, and the gate where the
 * agent stops to ask permission becomes a turn in the conversation instead of a dialog.
 *
 * **What it will not do.** It does not touch the case on screen. The run carries its own copy
 * of the scenario, starting from this one, and changes it freely; adopting that back is a
 * button the reader presses. A conversation that silently rewrote the model underneath
 * somebody would be the one way this surface could do real damage, and it is the one thing
 * it is built not to do.
 */

/** How long to keep advancing one question before handing the turn back. */
const MAX_STEPS_PER_TURN = 24;

interface Props {
  /** The case on screen. The run starts from a copy of it and never writes back. */
  inputs: ModelInputs;
  /** Called when the reader adopts the run's case as their own. */
  onAdopt?: (scenario: ModelInputs) => void;
  client?: Pick<RunClient, 'createRun' | 'stepRun' | 'steerRun' | 'decideRun'>;
  onClose?: () => void;
}

type Said = Line & { id: string };

/** A line the panel itself says: never a figure, only what it did or could not do. */
let saidCount = 0;
const aside = (text: string, from: Line['from'] = 'engine'): Said => ({
  id: `aside-${(saidCount += 1)}`,
  seq: -1,
  from,
  text,
});

/** What a step that did not happen means, in words rather than a reason code. */
const WHY_NOT: Record<string, string> = {
  busy: 'Something else is advancing this run; it will carry on.',
  terminal: 'That run has finished. Say what you want next and I will start a new one from this case.',
  budget_exhausted: 'This run used up its turns before finishing. Say it again, more narrowly, and I will start fresh.',
  not_found: 'That run is gone.',
};

export function ConversationPanel({ inputs, onAdopt, client = httpClient, onClose }: Props) {
  const [said, setSaid] = useState<Said[]>([]);
  const [draft, setDraft] = useState('');
  const [run, setRun] = useState<AgentRunView | null>(null);
  const [busy, setBusy] = useState(false);
  const [thinking, setThinking] = useState<string | null>(null);
  /* The highest entry already shown, so each step asks only for what is new. */
  const cursor = useRef(0);

  const show = useCallback((entries: readonly RunEntryView[]) => {
    const lines = narrate(entries);
    if (lines.length === 0) return;
    setSaid((before) => [...before, ...lines.map((l) => ({ ...l, id: `${l.seq}` }))]);
  }, []);

  /**
   * Advance the run until it settles, stops to ask, or runs out of turns.
   *
   * Bounded because a step is a model turn and this loop is a person waiting: a run that has
   * not reached an answer in this many turns is one worth handing back rather than one worth
   * continuing to spend on silently.
   */
  const drive = useCallback(
    async (runId: string) => {
      for (let taken = 0; taken < MAX_STEPS_PER_TURN; taken += 1) {
        setThinking(taken === 0 ? 'Working…' : `Working — turn ${taken + 1}`);
        const reply = await client.stepRun(runId, cursor.current);
        for (const entry of reply.entries) cursor.current = Math.max(cursor.current, entry.seq);
        show(reply.entries);
        if (reply.run) setRun(reply.run);
        if (!reply.ok) {
          setSaid((before) => [...before, aside(WHY_NOT[reply.reason ?? ''] ?? 'That step did not happen.')]);
          return;
        }
        const status = reply.run?.status;
        if (status !== 'running' && status !== 'queued') return;
      }
      setSaid((before) => [
        ...before,
        aside('Still going after a good many turns — say "carry on" and I will keep at it, or narrow it down.'),
      ]);
    },
    [client, show],
  );

  const send = useCallback(
    async (utterance: string) => {
      const turn = turnFor(utterance, run?.status ?? null);
      if (turn.kind === 'nothing') return;
      setDraft('');
      setBusy(true);
      setSaid((before) => [...before, { ...aside(utterance, 'you') }]);
      try {
        if (turn.kind === 'start') {
          cursor.current = 0;
          const { run: started } = await client.createRun({ goal: turn.goal, mode: 'supervised', scenario: inputs });
          setRun(started);
          await drive(started.runId);
        } else if (!run) {
          return;
        } else if (turn.kind === 'steer') {
          await client.steerRun(run.runId, turn.text);
          if (queuedButWaiting(run.status)) {
            setSaid((before) => [
              ...before,
              aside('Noted — but I am still waiting on the decision above. Answer that and I will read this next.'),
            ]);
          } else {
            await drive(run.runId);
          }
        } else {
          await client.decideRun(run.runId, turn.approve);
          if (turn.then) await client.steerRun(run.runId, turn.then);
          await drive(run.runId);
        }
      } catch (error) {
        setSaid((before) => [
          ...before,
          aside(error instanceof ExtractUnavailable ? error.message : 'Something went wrong reaching the agent.'),
        ]);
      } finally {
        setBusy(false);
        setThinking(null);
      }
    },
    [client, drive, inputs, run],
  );

  const atAGate = run?.status === 'awaiting_approval';

  /*
   * Over the case, not under it.
   *
   * The scrim is the one the help and knowledge panels already use: this is a thing you open,
   * read and close, exactly as those are, and a second fixed-overlay rule saying the same
   * would be the copy that drifts. Without it the panel rendered at the foot of the document
   * and the button looked broken.
   */
  return (
    <div className="helpOverlay" role="dialog" aria-modal="true" aria-label="Ask the model">
    <section className="convPanel">
      <header className="convHead">
        <span className="convEyebrow">ASK THE MODEL</span>
        <h2>Say what you want from this case</h2>
        {onClose ? (
          <button type="button" className="linkButton" onClick={onClose}>
            Close
          </button>
        ) : null}
      </header>

      {said.length === 0 ? (
        <p className="convEmpty">
          Ask for an outcome, not a field — “size a 50 MW hall at 140 kW a rack and tell me whether it clears the
          covenant”, or “what price do I need to hold a twelve per cent equity return”. It works on a copy of this
          case, shows every change before it makes one it was not asked for, and ends with figures it can point at.
        </p>
      ) : null}

      <ol className="convThread">
        {said.map((line) => (
          <li key={line.id} className={`convLine convLine-${line.from}`}>
            {line.text ? <p className="convText">{line.text}</p> : null}
            {line.because ? <p className="convBecause">{line.because}</p> : null}
            {line.steps?.length ? (
              <ol className="convSteps">
                {line.steps.map((step, i) => (
                  <li key={`${line.id}-${i}`}>{step}</li>
                ))}
              </ol>
            ) : null}
            {line.diff ? (
              <div className="convDiff">
                {line.diff.error ? (
                  <p className="convDiffBroken">That change cannot be run: {line.diff.error}</p>
                ) : (
                  <ul className="convMetrics">
                    {line.diff.metrics.map((metric) => (
                      <li key={metric.key} className={`convMetric convMetric-${metric.direction}`}>
                        {metricText(metric)}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ) : null}
            {line.failingChecks?.length ? (
              <ul className="convChecks">
                {line.failingChecks.map((check) => (
                  <li key={check.id}>
                    <strong>{check.label ?? check.id}</strong>
                    {check.detail ? ` — ${check.detail}` : null}
                  </li>
                ))}
              </ul>
            ) : null}
          </li>
        ))}
      </ol>

      {thinking ? <p className="convThinking">{thinking}</p> : null}

      {atAGate ? (
        <div className="convGateActions">
          <button type="button" className="primaryButton" disabled={busy} onClick={() => void send('yes')}>
            Approve it
          </button>
          <button type="button" className="outlineButton" disabled={busy} onClick={() => void send('no')}>
            Decline
          </button>
        </div>
      ) : null}

      <form
        className="convAsk"
        onSubmit={(event) => {
          event.preventDefault();
          void send(draft);
        }}
      >
        <label htmlFor="conv-ask" className="visuallyHidden">
          What do you want from this case?
        </label>
        <input
          id="conv-ask"
          type="text"
          value={draft}
          disabled={busy}
          placeholder={atAGate ? 'Answer the question above, or say what to do instead' : 'Say what you want'}
          onChange={(event) => setDraft(event.target.value)}
        />
        <button type="submit" className="primaryButton" disabled={busy || !draft.trim()}>
          Ask
        </button>
      </form>

      {/*
        * Adopting is explicit, and only once the run has settled.
        *
        * The run works on a copy, so the case on screen is never changed underneath anybody.
        * Offering this mid-run would hand over a half-built case — the agent sets inputs one
        * call at a time and a scenario between two of them is not a case anybody meant. It
        * goes through `hydrate` because it arrived as unknown, like any stored case.
        */}
      {run?.status === 'done' && onAdopt && run.scenario ? (
        <p className="convAdopt">
          This ran on a copy of your case.{' '}
          <button
            type="button"
            className="linkButton"
            disabled={busy}
            onClick={() => onAdopt(hydrate(run.scenario as Partial<ModelInputs>))}
          >
            Use its case as mine
          </button>
        </p>
      ) : null}
    </section>
    </div>
  );
}
