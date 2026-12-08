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
 * either way, and it keeps morphing throughout, so there is never a moment where somebody
 * has to wonder whether they are being listened to. That is a privacy affordance as much
 * as a visual one.
 *
 * Everything said is also written. A spoken figure cannot be checked — no hover, no
 * provenance badge, nothing to click — so the transcript is not a convenience, it is the
 * audit trail for the conversation. Every number in it came through `renderStatement`
 * against a real engine result, which is what makes it checkable after the fact.
 *
 * WHAT CHANGED HERE, AND WHY IT HAD TO. This screen ran a wake word. The microphone opened
 * on a press into an `armed` phase, everything heard was weighed for whether it began with
 * his name, anything that did not was discarded, and the microphone closed itself after
 * thirty seconds of quiet. Meanwhile the intake conversation was rebuilt on a continuous
 * microphone that reopens after each of his answers and takes everything heard as an
 * answer — and this screen was left behind on the old one, so the Rodge reached from the
 * corner mark on every page was unchanged through four rounds of fixing "the microphone".
 *
 * So: one press starts an exchange and one press ends it. No name to say, no timer, and
 * a pause to think is a pause, not the end of a session. What is still here is the part
 * that was right — the transcript, the written privacy disclosure, and the read-back
 * before any figure is written.
 */

interface Props {
  conversation: Conversation;
  /** Whether the agent behind a handoff is actually configured. */
  agentConfigured: boolean;
}

export function VoiceConsole({ conversation, agentConfigured }: Props) {
  const { voice, mark, session, model, submit, confirmPending, dropPending, clear } = conversation;
  const [typed, setTyped] = useState('');
  const [showGrammar, setShowGrammar] = useState(false);

  /* A live exchange, whether or not the microphone is open at this instant — it is shut
     while he talks, and that is a turn being taken rather than a session being over. */
  const open = voice.flowing;

  return (
    <section className="voiceConsole" aria-label="Talk to Rodge">
      <div className="voiceStage">
        {/* Large, and driven by the voice state rather than by any run. */}
        <RodgeMark
          size="hero"
          voice={mark}
          conversation={{
            pending: session.pending !== null,
            interviewing: session.interview.active,
          }}
        />
      </div>

      <div className="voiceControls">
        {/*
          One button for the exchange, not for a single sentence.

          Pressing it opens the microphone and he is addressed from that moment, because
          somebody who pressed it is plainly talking to him. Pressing it again ends the
          exchange — a person reaching for the button mid-conversation is stopping, not
          pausing, and between turns the microphone is already shut on its own.
        */}
        <button
          type="button"
          className={open ? 'voiceTalk is-live' : 'voiceTalk'}
          onClick={voice.toggleListening}
          disabled={voice.mic === 'unavailable'}
          aria-pressed={open}
        >
          {voice.mic === 'listening'
            ? 'Listening — press to stop'
            : open
              ? 'In conversation — press to stop'
              : 'Talk to Rodge'}
        </button>
        {voice.talking ? (
          <button type="button" className="outlineButton" onClick={voice.hush}>
            Stop speaking
          </button>
        ) : null}
        <button
          type="button"
          className="outlineButton"
          onClick={voice.toggleSpeaking}
          aria-pressed={voice.speaks}
          title={voice.speaks ? 'Rodge reads his answers out loud' : 'Rodge answers in writing'}
        >
          {voice.speaks ? 'Voice on' : 'Voice off'}
        </button>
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

        The wording changed with the wake word. It used to promise that anything not
        addressed to him was discarded as it arrived, which was true of a microphone held
        open listening for a name. This one is opened by a press and everything it hears
        inside the exchange is an answer, so that promise would now be false — and a stale
        privacy notice is worse than none.
      */}
      <p className="voicePrivacy">
        <b>Where your voice goes.</b> Speech recognition is the browser&rsquo;s, not ours,
        and it is not local — Chrome sends the audio to Google&rsquo;s servers to
        transcribe it. The microphone opens only when you press the button, and from then
        until you press it again <b>everything it hears is treated as something you are
        saying to Rodge</b> and appears in the transcript below. It shuts by itself while
        he is answering — otherwise he would transcribe himself — and reopens when he has
        finished. It is never opened by a page load, a preference or a timer. Rodge
        speaking back is local and sends nothing. If that is not acceptable for the case
        you are working on, type instead; the conversation is identical.
      </p>

      {/*
        What the exchange is doing, in words, beside the mark that shows it in colour. The
        gap between his finishing and the microphone reopening is the one worth naming: it
        is a live exchange in which you are not being transcribed.
      */}
      {open ? (
        <p className={voice.mic === 'listening' ? 'voiceSession' : 'voiceSession is-armed'}>
          {voice.mic === 'listening' ? (
            <>
              <b>Listening.</b> Speak normally, and take as long as you like — a pause is a
              pause, not the end of the conversation. He answers, and the microphone comes
              back on its own.
            </>
          ) : (
            <>
              <b>His turn.</b> The microphone is shut while he answers and reopens when he
              is done.
            </>
          )}
        </p>
      ) : null}

      {/* What this browser cannot do, true all session, and what just went wrong, which is
          cleared by the next press. Two different things, so both are shown. */}
      {voice.note ? <p className="voiceNote">{voice.note}</p> : null}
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
      {voice.fault ? <p className="voiceProblem">{voice.fault}</p> : null}

      {/*
        A change heard but not applied.

        The safeguard, on screen as well as in the ear. Recognisers confuse "forty" with
        "fourteen" and "sixty" with "sixteen" routinely, so an instruction is read back
        with its units and written only on a confirmation. Saying "yes" now genuinely
        works: the microphone reopens after he reads the figure back, so the answer to his
        question can be spoken instead of reached for.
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
          // Typing is an interruption: somebody reaching for the keyboard while he is
          // talking has heard enough. And the microphone is shut for the turn, or he
          // transcribes his own reply to what was just typed.
          voice.hush();
          voice.pause();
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
