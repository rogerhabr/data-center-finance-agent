import { useEffect, useRef, useState } from 'react';
import { BEATS, beatFor } from './opening';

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
  /** Answers already given, oldest first, as `{ id, said }`. */
  answered: readonly { id: string; said: string }[];
  /** The question now being asked, by its interview step id. */
  current: string;
  /** Hands the typed answer up. The parsing and the retries stay in the interview. */
  onSay: (said: string) => void;
  /** Shown under the field when the last answer could not be read. */
  retry?: string | null;
}

export function Opening({ answered, current, onSay, retry = null }: OpeningProps) {
  const [said, setSaid] = useState('');
  const field = useRef<HTMLInputElement>(null);
  const beat = beatFor(current);

  // The field takes focus on every beat, so answering is typing and nothing else.
  useEffect(() => {
    field.current?.focus();
    setSaid('');
  }, [current]);

  const submit = () => {
    const text = said.trim();
    if (!text) return;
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
            <span>{beatFor(a.id).line}</span>
            <b>{a.said}</b>
          </p>
        ))}
      </div>

      {/*
        The live beat. `aria-live` rather than a heading, because it is narration being
        replaced in place, and a screen reader should hear the new line without the person
        hunting for it.
      */}
      <p className="openingLine" aria-live="polite">
        {beat.line}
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
          aria-label={beat.label}
          autoComplete="off"
        />
        <label className="openingLabel">{retry ?? beat.label}</label>
      </div>
    </section>
  );
}

/** The whole sequence, for a page that wants to show it rather than drive it. */
export const OPENING_BEATS = BEATS;
