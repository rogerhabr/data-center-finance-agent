import { useCallback, useEffect, useRef, useState } from 'react';
import { RodgeMark } from './RodgeMark.js';
import { useTalk } from './useTalk.js';
import { httpClient, RodgeUnavailable, type RodgeClient } from './client.js';
import {
  applyFailure,
  applyTurn,
  lineUnchanged,
  openIntake,
  rebenchmark,
  requestFor,
  stateProgress,
  toldSoFar,
  type IntakeState,
} from './intakeTurn.js';
import type { ModelInputs } from '../engine/types.js';

/**
 * Talking to Rodge, and nothing else on the screen.
 *
 * WHAT THIS REPLACES. A screen that drew a thread and a composer and then waited. It
 * opened on a hardcoded "What are you building?", four suggestion chips and an empty
 * box, and until somebody typed, no model had been asked anything at all. The person who
 * reported this had pressed the microphone, watched it close, and concluded — correctly,
 * on the evidence in front of them — that there was no conversation here.
 *
 * So the first thing this does on mount is take a turn. Rodge opens in his own words,
 * out loud if the voice is on, and the person answers rather than starting.
 *
 * WHAT IS ON SCREEN, and why each thing is there rather than the thing it replaced:
 *
 *  - **The thread.** Both sides, in order, still readable. Unchanged, and it was right.
 *  - **What he has taken down**, from the ledger of what was actually said — not from
 *    what the case holds. The case holds a hundred figures from the moment the region is
 *    known, and showing those as though the person had supplied them is the one dishonest
 *    thing this design could do.
 *  - **No chips.** They were four sentences in the person's voice offered before Rodge
 *    had said anything, which is a menu pretending to be a conversation. He asks; they
 *    answer.
 *  - **No step count, no progress bar.** The essentials are named when they are the only
 *    thing left, and otherwise the conversation simply runs.
 */

export interface IntakeScreenProps {
  /** The case to take the brief against. Benchmarked, not blank. */
  inputs: ModelInputs;
  /** Called with the case when the conversation is left, however it is left. */
  onDone: (taken: ModelInputs, told: readonly string[]) => void;
  /** Injectable so the screen can be driven without a server. */
  client?: RodgeClient;
}

export function IntakeScreen({ inputs, onDone, client = httpClient }: IntakeScreenProps) {
  const [state, setState] = useState<IntakeState>(() => openIntake(inputs));
  const [said, setSaid] = useState('');
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const foot = useRef<HTMLDivElement>(null);
  const live = useRef({ state, busy });
  live.current = { state, busy };
  const reopen = useRef<() => void>(() => undefined);

  /** One turn. `said` is empty for the opening one, which is how he speaks first. */
  const take = useCallback(async (text: string) => {
    const current = live.current.state;
    setBusy(true);
    setPending(text || null);
    try {
      const before = current.scenario.technical.region;
      const outcome = await client.intake(requestFor(current, text));
      const next = rebenchmark(applyTurn(current, text, outcome), before);
      setState(next);
      // A refused turn keeps his line, so nothing new is spoken, and it was speaking that
      // reopened the microphone: it stayed shut with the conversation still running. Every
      // turn that ends without a new line hands the microphone back here instead.
      if (!next.unavailable && lineUnchanged(current, next)) reopen.current();
    } catch (error) {
      const unavailable = error instanceof RodgeUnavailable;
      const next = applyFailure(
        current,
        unavailable && error.unconfigured,
        error instanceof Error ? error.message : 'Something went wrong taking that down.',
      );
      setState(next);
      // A turn that did not come back keeps the conversation: what they said goes back in
      // the field to send again, and the microphone is handed back because nothing new
      // will be spoken to reopen it.
      if (!next.unavailable) {
        if (text) setSaid(text);
        reopen.current();
      }
    } finally {
      setBusy(false);
      setPending(null);
    }
  }, [client]);

  /*
   * He opens. Once, on mount.
   *
   * The guard is a ref rather than an empty dependency list because React runs an
   * effect twice in development under strict mode, and two opening turns is two model
   * calls and two different greetings racing for the same line.
   */
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    void take('');
  }, [take]);

  useEffect(() => {
    if (!busy) field.current?.focus();
  }, [busy, state.line]);

  useEffect(() => {
    foot.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [state.past.length, state.line, busy]);

  const talk = useTalk(state.line ?? '', (text, andSend) => {
    const { busy: working } = live.current;
    const whole = said ? `${said} ${text}` : text;
    if (andSend && !working) {
      void send(whole);
      return;
    }
    setSaid(whole);
  });
  reopen.current = talk.settle;

  /*
   * The conversation is listening from the moment it opens.
   *
   * WHAT THIS REPLACES, AND WHY IT IS THE WHOLE COMPLAINT. The microphone used to start
   * shut. Rodge arrived, asked his opening question out loud, and then waited for a press
   * on a button labelled "Speak" — so somebody who answered him out loud, which is the
   * only thing this screen invites you to do, was not heard at all. That is what "it does
   * not leave the mic open to listen to the conversation" means, and it was reported four
   * times: the continuous microphone built in #84 was real, and nothing ever opened it.
   *
   * Pressing "Build it with Rodge" is the press. Asking for a second one, on a screen whose
   * only purpose is to be talked to, is a step with nothing behind it. The microphone still
   * does not open on a page load — this screen is reachable only through that button — and
   * it opens when his opening line ends rather than during it, so he does not transcribe
   * himself.
   *
   * Guarded by a ref, not an empty dependency list: `talk` is a new object every render,
   * and `begin` is idempotent but the effect would still run on each one.
   */
  const begun = useRef(false);
  useEffect(() => {
    if (begun.current || talk.mic === 'unavailable') return;
    begun.current = true;
    talk.begin();
  }, [talk]);

  const send = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || live.current.busy) return;
    talk.hush();
    talk.pause();
    setSaid('');
    await take(trimmed);
  };

  const taken = toldSoFar(state);
  const { essentialsAnswered, essentialsTotal } = stateProgress(state);

  if (state.unavailable) {
    return (
      <section className="rodgeTalk rodgeGone" aria-label="Rodge is unavailable">
        <RodgeMark size="inline" />
        <p>{state.unavailable}</p>
        <button type="button" className="outlineButton" onClick={() => onDone(state.scenario, state.told)}>
          Fill it in myself
        </button>
      </section>
    );
  }

  return (
    <section className="rodgeTalk" aria-label="Talking to Rodge">
      <header className="rodgeTalkHead">
        <RodgeMark size="inline" />
        <div>
          <b>Rodge</b>
          {/*
            The microphone's state in words, because it is open without anybody having
            pressed anything on this screen and that is not a thing to leave implied. A
            fault and a browser that cannot listen still come first: both are reasons
            nothing is being heard, and both have something the person can do about them.
          */}
          <small>
            {talk.fault ??
              talk.note ??
              (talk.mic === 'listening'
                ? 'Listening — just answer him. He takes it down as you talk.'
                : talk.flowing
                  ? 'His turn. The microphone opens again when he finishes.'
                  : 'Tell him about the project. He takes it down as you talk.')}
          </small>
        </div>
        <button
          type="button"
          className="rodgeSpeaker"
          onClick={talk.toggleSpeaking}
          aria-pressed={talk.speaks}
          title={talk.speaks ? 'Rodge reads his answers out loud' : 'Rodge answers in writing'}
        >
          {talk.speaks ? 'Voice on' : 'Voice off'}
        </button>
      </header>

      <div className="rodgeThread" role="log" aria-live="polite">
        {state.past.map((turn) => (
          <div key={turn.id} className="rodgeExchange">
            <p className="rodgeSaid rodgeSaid--him">{turn.line}</p>
            <p className="rodgeSaid rodgeSaid--you">{turn.said}</p>
          </div>
        ))}

        <div className="rodgeExchange">
          {state.line ? <p className="rodgeSaid rodgeSaid--him">{state.line}</p> : null}
          {pending === null ? null : <p className="rodgeSaid rodgeSaid--you">{pending}</p>}
        </div>

        {busy ? (
          <p className="rodgeSaid rodgeSaid--him rodgeTyping" aria-label="Rodge is writing">
            <i />
            <i />
            <i />
          </p>
        ) : null}

        {state.retry ? <p className="rodgeSaid rodgeSaid--him rodgeRetry">{state.retry}</p> : null}

        <div ref={foot} />
      </div>

      <div className="rodgeComposer">
        {talk.mic === 'unavailable' ? null : (
          <button
            type="button"
            className={
              talk.mic === 'listening'
                ? 'rodgeMic rodgeMic--live'
                : talk.flowing
                  ? 'rodgeMic rodgeMic--flowing'
                  : 'rodgeMic'
            }
            onClick={talk.toggleListening}
            aria-pressed={talk.flowing}
            aria-label={talk.flowing ? 'Stop the conversation' : 'Speak your answer'}
            title={
              talk.mic === 'listening'
                ? 'Listening. Press to stop.'
                : talk.flowing
                  ? 'In conversation — the microphone reopens when he finishes. Press to stop.'
                  : 'Speak instead of typing. He will keep listening between answers.'
            }
            disabled={busy && !talk.flowing}
          >
            {talk.mic === 'listening' ? 'Listening' : talk.flowing ? 'In conversation' : 'Speak'}
          </button>
        )}
        <input
          ref={field}
          className="rodgeInput"
          value={said}
          onChange={(e) => {
            if (talk.speaks) talk.hush();
            setSaid(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void send(said);
          }}
          placeholder={busy ? 'One moment…' : 'in your own words'}
          aria-label="Your answer"
          autoComplete="off"
          disabled={busy}
        />
        <button
          type="button"
          className="rodgeSend"
          onClick={() => void send(said)}
          disabled={busy || said.trim() === ''}
          aria-label="Send"
        >
          Send
        </button>
      </div>

      {/*
        No figure-held note, because nothing is held any more.

        A spoken answer carrying a number used to stop here for the person to read and
        press Send on, which broke the conversation on almost every turn — you cannot talk
        through a sentence while reaching for a key. The guard it provided now lives in the
        conversation: Rodge reads every figure back in the turn he records it, and a
        mishearing is caught by ear and corrected by speaking.
      */}
      {/*
        What he has from the person, and nothing else.

        Everything not listed here is the region's reference figure, which the footer
        says in as many words. A screen that showed the whole case would be showing a
        hundred benchmarks as though somebody had chosen them.
      */}
      <aside className="rodgeTaken" aria-label="What Rodge has taken down">
        {taken.length === 0 ? (
          <p className="rodgeTakenNone">Nothing taken down yet.</p>
        ) : (
          <ul>
            {taken.map((t) => (
              <li key={t.path}>
                <b>{t.label}</b>
                <span>{String(t.value)}</span>
              </li>
            ))}
          </ul>
        )}
        <p className="rodgeTakenNote">
          Everything else is this region&rsquo;s reference case until you say otherwise.
        </p>
      </aside>

      <div className="rodgeTalkFoot">
        {/*
          The way out is always here, and it is not a reward for finishing. Somebody who
          would rather fill the forms in may leave at any point and keep what was taken.
        */}
        <button type="button" className="outlineButton" onClick={() => onDone(state.scenario, state.told)}>
          {state.ready ? 'Open the model' : 'Fill in the rest myself'}
        </button>
        {state.ready ? null : (
          <small>
            {essentialsAnswered} of {essentialsTotal} things he cannot assume
          </small>
        )}
      </div>
    </section>
  );
}
