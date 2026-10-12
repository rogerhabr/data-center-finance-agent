import { useState } from 'react';
import { RodgeMark } from './RodgeMark';
import type { Conversation } from './useConversation';
import { METRICS, SETTABLE } from './voice';

/**
 * Talking to Rodge, on screen.
 *
 * The mark is the centrepiece rather than an ornament in the corner: it is red while the
 * microphone is live and green while Rodge is speaking, its petals modulating by a fifth
 * either way, and it keeps morphing throughout,
 * so there is never a moment where somebody has to wonder whether they are being listened
 * to. That is a privacy affordance as much as a visual one.
 *
 * Everything said is also written. A spoken figure cannot be checked — no hover, no
 * provenance badge, nothing to click — so the transcript is not a convenience, it is the
 * audit trail for the conversation. Every number in it came through `renderStatement`
 * against a real engine result, which is what makes it checkable after the fact.
 */

interface Props {
  conversation: Conversation;
  /** Whether the agent behind a handoff is actually configured. */
  agentConfigured: boolean;
}

export function VoiceConsole({ conversation, agentConfigured }: Props) {
  const { voice, session, submit, confirmPending, dropPending, clear } = conversation;
  const [typed, setTyped] = useState('');
  const [showGrammar, setShowGrammar] = useState(false);

  const listening = voice.state === 'listening';

  return (
    <section className="voiceConsole" aria-label="Talk to Rodge">
      <div className="voiceStage">
        {/* Large, and driven by the voice state rather than by any run. */}
        <RodgeMark size="hero" voice={voice.state} />
      </div>

      <div className="voiceControls">
        <button
          type="button"
          className={listening ? 'voiceTalk is-live' : 'voiceTalk'}
          onClick={() => (listening ? voice.stopListening() : voice.listen())}
          disabled={!voice.support.canListen}
          aria-pressed={listening}
        >
          {listening ? 'Listening — press to stop' : 'Talk to Rodge'}
        </button>
        {voice.state === 'speaking' ? (
          <button type="button" className="outlineButton" onClick={voice.hush}>
            Stop speaking
          </button>
        ) : null}
        {session.turns.length ? (
          <button type="button" className="outlineButton" onClick={clear}>
            Clear
          </button>
        ) : null}
      </div>

      {/*
        Said before the microphone is ever opened, not buried in a help page.

        Chrome does not transcribe on the device: it streams the audio to Google to do it.
        On a tool holding a priced bill and a lender's covenants, that is a fact somebody
        is entitled to know before they press the button, and it is the sort of thing that
        gets discovered at the wrong moment if it is not stated plainly.
      */}
      <p className="voicePrivacy">
        <b>Where your voice goes.</b> Speech recognition is the browser&rsquo;s, not
        ours, and it is not local — Chrome sends the audio to Google&rsquo;s servers to
        transcribe it. Nothing is sent by us and nothing is stored. Rodge speaking back is
        local and sends nothing. If that is not acceptable for the case you are working on,
        type instead; the conversation is identical.
      </p>

      {voice.support.note ? <p className="voiceNote">{voice.support.note}</p> : null}
      {voice.problem ? <p className="voiceProblem">{voice.problem}</p> : null}

      {/* What is being heard, before it is final. Shown, never acted on. */}
      {voice.interim ? (
        <p className="voiceInterim" aria-live="polite">
          <i>hearing</i> {voice.interim}…
        </p>
      ) : null}

      {/*
        A change heard but not applied.

        The safeguard, on screen as well as in the ear. Recognisers confuse "forty" with
        "fourteen" and "sixty" with "sixteen" routinely, so an instruction is read back
        with its units and written only on a confirmation — by voice or by this button.
      */}
      {session.pending ? (
        <div className="voicePending" role="alert">
          <b>Waiting on you</b>
          <span>
            Set <i>{session.pending.spoken}</i>?
          </span>
          <div>
            <button type="button" className="actionPrimary" onClick={confirmPending}>
              Apply it
            </button>
            <button type="button" className="outlineButton" onClick={dropPending}>
              Drop it
            </button>
          </div>
          <small>
            Say &ldquo;yes&rdquo; or &ldquo;no&rdquo; instead if you prefer. Nothing is
            written until you do — a misheard number must not be able to reprice a case.
          </small>
        </div>
      ) : null}

      {/* The transcript. Every figure in it is an engine value, by construction. */}
      <ol className="voiceTurns" aria-live="polite" aria-label="Transcript">
        {session.turns.length === 0 ? (
          <li className="voiceEmpty">
            Nothing said yet. Ask it something about this case — &ldquo;what is the minimum
            DSCR&rdquo; — or tell it what to populate: &ldquo;set the gearing to sixty five
            percent&rdquo;.
          </li>
        ) : (
          session.turns.map((turn, i) => (
            <li key={`${turn.at}-${i}`} className={`voiceTurn is-${turn.who}`}>
              <b>{turn.who === 'you' ? 'You' : 'Rodge'}</b>
              <span>{turn.text}</span>
            </li>
          ))
        )}
      </ol>

      {/* The typed route. Not a fallback so much as the same door: Firefox cannot listen
          at all, and a demo needs something that works when a room is noisy. */}
      <form
        className="voiceType"
        onSubmit={(event) => {
          event.preventDefault();
          const said = typed.trim();
          if (!said) return;
          setTyped('');
          submit(said);
        }}
      >
        <input
          type="text"
          value={typed}
          placeholder="…or type it"
          aria-label="Type to Rodge"
          onChange={(event) => setTyped(event.target.value)}
        />
        <button type="submit" className="outlineButton">
          Send
        </button>
      </form>

      {!agentConfigured ? (
        <p className="voiceNote">
          Anything outside what Rodge can read off the engine needs the model behind it,
          which is not configured on this deployment. Questions about the figures below
          work regardless, because they are answered from the engine rather than by a
          model — and that is also why they cannot be wrong.
        </p>
      ) : null}

      <details
        className="voiceGrammar"
        open={showGrammar}
        onToggle={(event) => setShowGrammar((event.target as HTMLDetailsElement).open)}
      >
        <summary>What it understands without the model behind it</summary>
        <div>
          <p>
            <b>Questions.</b> Answered from the engine, so every figure is one it computed
            on this case, and an unknown is said as &ldquo;unknown&rdquo; rather than read
            out as a zero.
          </p>
          <ul>
            {METRICS.map((metric) => (
              <li key={metric.key}>{metric.phrases[0]}</li>
            ))}
          </ul>
          <p>
            <b>Populating.</b> Each is read back with its units and applied only once you
            confirm.
          </p>
          <ul>
            {SETTABLE.map((field) => (
              <li key={`${field.section}.${field.key}`}>set {field.phrases[0]} to …</li>
            ))}
            <li>set the region to …</li>
          </ul>
          <p>
            Also: &ldquo;what is unknown&rdquo;, and &ldquo;yes&rdquo; or &ldquo;no&rdquo;
            to a pending change.
          </p>
        </div>
      </details>
    </section>
  );
}
