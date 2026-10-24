import { useEffect, useRef, useState } from 'react';
import { RodgeMark } from './RodgeMark.js';
import { useTalk } from './useTalk.js';

/**
 * Talking to Rodge.
 *
 * This replaces the opening screen, and the thing it replaces is worth recording because it
 * was wrong in a way that read as deliberate. That screen showed one enormous sentence, one
 * unlabelled rule to type on, and the exchange behind it fading toward nothing. Worse, the
 * sentence came from a written script of eighteen "beats" — "Every hall begins with a
 * climate it has to beat" — kept from an interview that had already been replaced twice. A
 * person opening it met a line of narration and a blank box, with no sign of what to say, no
 * record of what they had said, and no evidence anybody was listening.
 *
 * What a conversation needs, and what this does instead:
 *
 *  - **Something to answer.** An empty box is the hardest question on the page. Rodge opens
 *    with what he needs and offers a few ways in, which a person can take or ignore.
 *  - **A thread that stays.** Both sides, in order, still readable. The old stack dimmed
 *    each turn until the first was gone, so the record of what you had told him disappeared
 *    exactly as it became worth checking.
 *  - **Evidence of listening.** Your words appear the moment you send them, and he shows
 *    that he is working rather than freezing.
 *
 * Rodge's own words come from the model, not from this file. The one line written here is
 * the greeting under his name, and it carries no digits for the same reason his conclusions
 * carry none.
 */

export interface Turn {
  id: string;
  /** What Rodge said. */
  line?: string;
  /** What the person answered. */
  said: string;
}

export interface ConversationProps {
  /** The exchange so far, oldest first. */
  turns: readonly Turn[];
  /** What Rodge has just said and is waiting on. */
  current: string;
  /** What the field wants, in as few words as will do. Used as the placeholder. */
  hint?: string;
  /** Hands the typed answer up. */
  onSay: (said: string) => void;
  /** Shown as Rodge's reply when the last answer could not be taken. */
  retry?: string | null;
  /** True while a turn is in flight. */
  busy?: boolean;
}

/**
 * Ways in, for somebody facing an empty field.
 *
 * Written in the person's voice rather than Rodge's, because that is what they do: tapping
 * one sends it as your first message. Deliberately partial — each is the start of a sentence
 * a person would finish differently — so they read as examples rather than as a menu of the
 * only four things he understands. No digits: a starter that named a load would be putting a
 * figure in somebody's mouth.
 */
const STARTERS: readonly string[] = [
  'A new campus in Dubai',
  'Liquid-cooled racks, high density',
  'I have a site and a budget',
  'Help me size the debt',
];

export function Conversation({ turns, current, hint, onSay, retry = null, busy = false }: ConversationProps) {
  const [said, setSaid] = useState('');
  const [pending, setPending] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const foot = useRef<HTMLDivElement>(null);

  useEffect(() => {
    field.current?.focus();
  }, [current]);

  // Cleared when the turn settles rather than when the line changes: a refusal leaves the
  // same line up, and keying it to that would strand the last answer above the reason.
  useEffect(() => {
    if (!busy) setPending(null);
  }, [busy]);

  // The newest turn stays in view as the thread grows.
  useEffect(() => {
    foot.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [turns.length, busy, retry]);

  /*
   * The voice. Decisions in talk.ts, browser in useTalk.ts; this only connects them.
   *
   * A transcript lands in the composer rather than being sent, because the recogniser
   * mishears numbers — "forty" and "fourteen" routinely — and a figure nobody read before
   * it went is the thing this whole project exists to prevent.
   */
  const talk = useTalk(current, (text) => setSaid((had) => (had ? `${had} ${text}` : text)));

  const send = (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || busy) return;
    talk.hush();
    setPending(trimmed);
    setSaid('');
    onSay(trimmed);
  };

  const opening = turns.length === 0 && pending === null;

  return (
    <section className="rodgeTalk" aria-label="Talking to Rodge">
      <header className="rodgeTalkHead">
        <RodgeMark size="inline" />
        <div>
          <b>Rodge</b>
          <small>{talk.note ?? 'Tell him about the project and he builds the case as you talk.'}</small>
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
        {turns.map((turn) => (
          <div key={turn.id} className="rodgeExchange">
            {turn.line ? <p className="rodgeSaid rodgeSaid--him">{turn.line}</p> : null}
            <p className="rodgeSaid rodgeSaid--you">{turn.said}</p>
          </div>
        ))}

        {/* The live line, then the answer in flight beneath it. */}
        <div className="rodgeExchange">
          <p className="rodgeSaid rodgeSaid--him">{current}</p>
          {pending === null ? null : <p className="rodgeSaid rodgeSaid--you">{pending}</p>}
        </div>

        {/* He is working. Three dots rather than a sentence, so it reads as a pause. */}
        {busy ? (
          <p className="rodgeSaid rodgeSaid--him rodgeTyping" aria-label="Rodge is writing">
            <i />
            <i />
            <i />
          </p>
        ) : null}

        {/* A refusal is something he says, not a note under the field. */}
        {retry && !busy ? <p className="rodgeSaid rodgeSaid--him rodgeRetry">{retry}</p> : null}

        <div ref={foot} />
      </div>

      {opening ? (
        <div className="rodgeStarters">
          {STARTERS.map((text) => (
            <button key={text} type="button" className="rodgeStarter" onClick={() => send(text)} disabled={busy}>
              {text}
            </button>
          ))}
        </div>
      ) : null}

      <div className="rodgeComposer">
        {talk.mic === 'unavailable' ? null : (
          <button
            type="button"
            className={talk.mic === 'listening' ? 'rodgeMic rodgeMic--live' : 'rodgeMic'}
            onClick={talk.toggleListening}
            aria-pressed={talk.mic === 'listening'}
            aria-label={talk.mic === 'listening' ? 'Stop listening' : 'Speak your answer'}
            title={talk.mic === 'listening' ? 'Listening. Press to stop.' : 'Speak instead of typing'}
            disabled={busy}
          >
            {talk.mic === 'listening' ? 'Listening' : 'Speak'}
          </button>
        )}
        <input
          ref={field}
          className="rodgeInput"
          value={said}
          onChange={(e) => {
            // Typing is an interruption: he stops talking over you.
            if (talk.speaks) talk.hush();
            setSaid(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') send(said);
          }}
          placeholder={busy ? 'One moment…' : (hint ?? 'Type your answer')}
          aria-label={hint ?? 'Your answer'}
          autoComplete="off"
          disabled={busy}
        />
        <button
          type="button"
          className="rodgeSend"
          onClick={() => send(said)}
          disabled={busy || said.trim() === ''}
          aria-label="Send"
        >
          Send
        </button>
      </div>
    </section>
  );
}
