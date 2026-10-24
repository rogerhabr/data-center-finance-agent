import { useEffect, useRef, useState } from 'react';
import { BEATS, beatFor } from './opening.js';

/**
 * The opening: one line, one field, and what is behind you receding.
 *
 * It replaces a form of eighteen questions, each of which announced its own position in a
 * queue. Nothing here announces anything. There is no count, no progress rail and no
 * "next" — the only control is the field, and the only text is the line that says what the
 * next answer decides.
 *
 * The receding stack is the whole of the look. Answered beats do not disappear, because a
 * person needs to see that the thing is assembling: they lift, shrink and fade behind the
 * live line, so the screen fills with what you have decided while asking for exactly one
 * thing. It is three CSS transforms and no library.
 *
 * Reduced motion is honoured: the stack still shows, it simply stops moving. A person who
 * has asked the operating system for stillness is not asking for less information.
 */

export interface OpeningProps {
  /** What has been said so far, oldest first. `line` is what Rodge said; `said` the reply. */
  answered: readonly { id: string; line?: string; said: string }[];
  /**
   * The line now on screen.
   *
   * A string is what Rodge just said, which is the live path: the model writes the line and
   * there is nothing to look up. An id falls back to a written beat, which is only used by
   * a caller that has no model behind it.
   */
  current: string;
  /** What the field wants, in as few words as will do. Overrides the beat's own label. */
  label?: string;
  /** Hands the typed answer up. */
  onSay: (said: string) => void;
  /** Shown under the field when the last answer could not be taken. */
  retry?: string | null;
  /** True while the turn is in flight: the field waits rather than taking a second answer. */
  busy?: boolean;
}

export function Opening({ answered, current, label, onSay, retry = null, busy = false }: OpeningProps) {
  const [said, setSaid] = useState('');
  const field = useRef<HTMLInputElement>(null);
  /*
   * A written line if one is written for this id, otherwise the text itself.
   *
   * The generative path passes the model's own sentence here and nothing is looked up;
   * `beatFor` returns an empty line for an id it does not know, which is what makes the
   * fallthrough safe rather than a silent blank.
   */
  const written = beatFor(current);
  const beat = written.line ? written : { id: current, line: current, label: label ?? '' };

  /*
   * What was just said, held while the turn is in flight.
   *
   * Without it the screen did nothing at all when somebody answered: `busy` disabled the
   * field and nothing else, so the typed words sat in a greyed-out box, the line above did
   * not move, and a model turn takes seconds. It read as frozen, and it was reported as
   * "no conversation" by the person it was built for.
   *
   * So the answer joins the stack the instant it is sent. It is optimistic — the turn may
   * yet be refused — and that is the right trade here, because it is a record of what the
   * person typed rather than a claim about what the engine did. Nothing numeric is shown
   * on this path.
   */
  const [pending, setPending] = useState<string | null>(null);

  // The field takes focus on every beat, so answering is typing and nothing else.
  useEffect(() => {
    field.current?.focus();
    setSaid('');
    setPending(null);
  }, [current]);

  /*
   * Cleared when the turn settles, not only when the line changes. A refusal leaves the
   * same line on screen, so keying this to `current` alone would leave the last answer
   * stuck in the stack underneath the reason it was refused.
   */
  useEffect(() => {
    if (!busy) setPending(null);
  }, [busy]);

  const submit = () => {
    const text = said.trim();
    if (!text || busy) return;
    setPending(text);
    setSaid('');
    onSay(text);
  };

  return (
    <section className="opening" aria-label="Opening">
      {/*
        The stack, oldest furthest back. Depth is the index from the live line, so the
        most recent answer sits closest and the first one is nearly gone — the same way a
        person remembers the last thing they said better than the first.
      */}
      <div className="openingPast" aria-hidden="true">
        {answered.slice(-4).map((a, i, all) => (
          <p key={a.id} className="openingPastLine" style={{ ['--depth' as string]: String(all.length - i) }}>
            <span>{a.line ?? beatFor(a.id).line}</span>
            <b>{a.said}</b>
          </p>
        ))}
        {/* The answer in flight, at the front of the stack where the next one will land. */}
        {pending === null ? null : (
          <p className="openingPastLine" style={{ ['--depth' as string]: '0' }}>
            <span>{beat.line}</span>
            <b>{pending}</b>
          </p>
        )}
      </div>

      {/*
        The live beat. `aria-live` rather than a heading, because it is narration being
        replaced in place, and a screen reader should hear the new line without the person
        hunting for it.
      */}
      <p className="openingLine" aria-live="polite">
        {busy ? 'Taking that down\u2026' : beat.line}
      </p>

      <div className="openingAsk">
        <input
          ref={field}
          className="openingField"
          value={said}
          onChange={(e) => setSaid(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') submit();
          }}
          // No question mark and no instruction. The label under it says what it wants.
          placeholder=""
          aria-label={label ?? beat.label}
          autoComplete="off"
          disabled={busy}
        />
        {/*
          Three things to say and one place to say them, in order of what the person needs
          to know: why the last answer was not taken, that this one is being taken, and
          otherwise what the field wants.
        */}
        <label className="openingLabel">{retry ?? (busy ? 'one moment' : (label ?? beat.label))}</label>
      </div>
    </section>
  );
}

/** The whole sequence, for a page that wants to show it rather than drive it. */
export const OPENING_BEATS = BEATS;
