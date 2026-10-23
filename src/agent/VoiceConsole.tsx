import { useState } from 'react';
import { RodgeMark } from './RodgeMark.js';
import { forReading } from './speech.js';
import type { Conversation } from './useConversation.js';
import { METRICS, SETTABLE } from './voice.js';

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
  const { voice, session, model, submit, confirmPending, dropPending, clear } = conversation;
  const [typed, setTyped] = useState('');
  const [showGrammar, setShowGrammar] = useState(false);

  const open = voice.phase !== 'off';


  return (
    <section className="voiceConsole" aria-label="Talk to Rodge">
      <div className="voiceStage">
        {/* Large, and driven by the voice state rather than by any run. */}
        <RodgeMark
          size="hero"
          voice={voice.state}
          conversation={{
            pending: session.pending !== null,
            interviewing: session.interview.active,
          }}
        />
      </div>

      <div className="voiceControls">
        {/*
          One button for the session, not for a single sentence.
          Pressing it opens the microphone and engages immediately, because somebody who
          pressed it is plainly addressing him. Pressing it again closes the microphone.
        */}
        <button
          type="button"
          className={open ? 'voiceTalk is-live' : 'voiceTalk'}
          onClick={() => (open ? voice.stopListening() : voice.listen())}
          disabled={!voice.support.canListen}
          aria-pressed={open}
        >
          {open ? 'Microphone open — press to close' : 'Talk to Rodge'}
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
        <b>Where your voice goes.</b> Speech recognition is the browser&rsquo;s, not ours,
        and it is not local — Chrome sends the audio to Google&rsquo;s servers to
        transcribe it. <b>While the microphone is open it does that continuously</b>, not
        only while you are addressing Rodge, because hearing his name requires hearing
        everything. What this product does with the result is the part we control: unless
        you addressed him, it is discarded the instant it arrives and never shown, stored
        or sent on. Rodge speaking back is local and sends nothing. The microphone closes
        on &ldquo;stop listening&rdquo;, on the button, and by itself after 30 seconds. If
        that is not acceptable for the case you are working on, type instead; the
        conversation is identical.
      </p>

      {/*
        What the session is doing, in words, beside the mark that shows it in colour.
        The armed line is the one that matters: it is the only moment in this product
        where a microphone is open and the user is not actively being transcribed into
        the transcript, and saying so is the whole bargain of holding it open.
      */}
      {open ? (
        <p className={voice.phase === 'armed' ? 'voiceSession is-armed' : 'voiceSession'}>
          {voice.phase === 'armed' ? (
            <>
              <b>Open, waiting for your call.</b> Say <b>&ldquo;Rodge&rdquo;</b> and then
              your question. Anything not addressed to him is discarded as it is heard —
              not shown, not stored, not sent on. Say <b>&ldquo;stop listening&rdquo;</b>{' '}
              to close the microphone; it also closes itself after 30 seconds.
            </>
          ) : (
            <>
              <b>In conversation.</b> Speak normally — you do not need his name again until
              he has answered.
            </>
          )}
        </p>
      ) : null}

      {voice.support.note ? <p className="voiceNote">{voice.support.note}</p> : null}
      {/*
        Said once out loud and kept on screen: a Rodge with no model behind him reads like
        a rule engine, and the person deserves to know that is what they have rather than
        wonder. The remedy is named: the key the server reads.
      */}
      {model === 'absent' ? (
        <p className="voiceNote voiceNoModel">
          No language model is configured on this deployment, so Rodge takes plain figures, the
          questions he knows by name and the terms in the help, and nothing he cannot read.
          Set <code>ANTHROPIC_API_KEY</code> on the server to give him one.
        </p>
      ) : null}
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
              <span>{turn.who === 'rodge' ? forReading(turn.text) : turn.text}</span>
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
              <li key={`${field.section}.${field.key}`}>
                {/*
                 * A field whose value is one of a fixed set names them, because "…" is
                 * no help at all when the answer has to be "2N+1" rather than a number
                 * you can guess the units of.
                 */}
                set {field.phrases[0]} to{' '}
                {field.options ? Object.keys(field.options).join(', ') : '…'}
              </li>
            ))}
            <li>set the region to …</li>
          </ul>
          <p>
            <b>Going back.</b> While he is building a case, or after: &ldquo;go back to the
            total&rdquo;, &ldquo;the region is wrong&rdquo;, &ldquo;change the gearing&rdquo;,
            or just &ldquo;go back&rdquo; for the last question. He asks it again and carries
            on from where he was; a new total re-asks the two shares. After the case is built, a
            corrected answer is read back and waits for a yes.
          </p>
          <p>
            <b>Finishing.</b> &ldquo;I&rsquo;m done&rdquo; or &ldquo;that&rsquo;s all&rdquo;: he
            asks which stage to open, opens it, and closes this panel and the microphone.
          </p>
          <p>
            Also: &ldquo;what is unknown&rdquo;, and &ldquo;yes&rdquo; or &ldquo;no&rdquo;
            to a pending change.
          </p>
        </div>
      </details>
    </section>
  );
}
