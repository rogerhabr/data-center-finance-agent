import { EQ_BARS, markStateOf, PETALS, type ConversationMark, type MarkView } from './mark.js';
import type { RunView } from './runView.js';
import type { VoiceState } from './voice.js';

interface Props {
  /** Large and centred on the landing page; small and fixed in the corner elsewhere. */
  /**
   * `inline` is the mark sitting inside a control rather than owning a region: no caption,
   * and sized by the button around it. Added for the landing page's offer to be
   * interviewed, which needs his face on the button without it becoming the button.
   */
  size: 'hero' | 'corner' | 'inline';
  run?: RunView | null;
  /**
   * The voice session's state, when there is one.
   *
   * Takes precedence over the run inside `markStateOf`: a live microphone is the thing a
   * person most needs to see, so it is red and it is the fastest rhythm in the product,
   * and speaking is green. Defaults to 'off', so every existing call site keeps showing
   * the run exactly as it did.
   */
  voice?: VoiceState;
  /**
   * What the conversation is waiting on, when it is waiting on the person.
   *
   * Optional, so every call site that does not have a conversation keeps behaving exactly
   * as it did. Without it the mark read "Rodge is idle. Nothing is running." while a
   * dictated change sat held for confirmation, and while an interview waited on an answer.
   */
  conversation?: ConversationMark;
  /** The corner mark is a button; the hero one is not. */
  onClick?: () => void;
}

/**
 * Rodge's mark.
 *
 * Three overlapping ellipses on independent, incommensurate rotations. The silhouette
 * changes continuously without animating a path `d`, which is the part browsers disagree
 * about, and without a filter, which is the part that costs battery.
 *
 * Everything about the motion is derived from the state rather than fixed: an idle agent
 * breathes slowly, a working one moves, and one waiting on a person moves fastest and
 * warmest because that is the only state somebody has to notice.
 *
 * It stops entirely under `prefers-reduced-motion`. That is handled in CSS rather than
 * here so there is no path on which a reader who asked for stillness gets motion while
 * JavaScript loads — and the mark remains visible and still rather than disappearing,
 * because it is a status indicator and removing it would remove the status.
 */
export function RodgeMark({ size, run = null, voice = 'off', conversation, onClick }: Props) {
  const view: MarkView = markStateOf(run, voice, conversation);
  const Tag = onClick ? 'button' : 'div';

  return (
    <Tag
      className={`rodgeMark is-${size} is-${view.state}`}
      // Carried as a custom property so one number drives every layer and the states stay
      // in proportion to each other.
      style={{ ['--mark-period' as string]: `${view.period}s` }}
      {...(onClick ? { type: 'button' as const, onClick, 'aria-label': view.label } : {})}
      title={view.label}
    >
      <svg viewBox="0 0 100 100" aria-hidden={onClick ? true : undefined} role={onClick ? undefined : 'img'}>
        {!onClick ? <title>{view.label}</title> : null}
        <g className="rodgeMarkPetals">
          {PETALS.map((petal, i) => (
            /*
             * Each petal is wrapped, and the wrapper is what carries the size.
             *
             * The ellipse animates `transform` for its rotation, and CSS cannot compose
             * two transform animations on one element — the second just wins. So the
             * +/-20% modulation Rodge does while listening or speaking lives on this
             * group, which leaves rotation and size independent and makes the outline
             * change shape rather than merely pulse.
             *
             * The custom properties sit here rather than on the ellipse because custom
             * properties inherit: the group needs the rate for its own breath and the
             * ellipse needs both for its rotation, so declaring them once is enough.
             */
            <g
              key={i}
              className="rodgeMarkPetal"
              style={{
                ['--petal-turn' as string]: `${petal.turn}deg`,
                ['--petal-rate' as string]: String(petal.rate),
              }}
            >
              <ellipse cx="50" cy="50" rx={petal.rx} ry={petal.ry} opacity={petal.opacity} />
            </g>
          ))}
        </g>
        {/* The core carries the pulse. It is the part a reader tracks, so it keeps the
            base period while the petals drift around it. */}
        <circle className="rodgeMarkCore" cx="50" cy="50" r="11" />
        {/*
          The equaliser, over the core, for as long as he is speaking. Hidden and still in
          every other state by CSS, so a glance at the bars is a glance at whether Rodge is
          talking. Each bar carries its own period and phase; the colours are in the
          stylesheet, one token per bar.
        */}
        <g className="rodgeMarkEq" aria-hidden="true">
          {EQ_BARS.map((bar, i) => (
            <rect
              key={i}
              className="rodgeMarkEqBar"
              x={bar.x}
              y={34}
              width={4}
              height={32}
              rx={2}
              style={{
                ['--eq-period' as string]: `${bar.period}s`,
                ['--eq-delay' as string]: `${bar.delay}s`,
              }}
            />
          ))}
        </g>
      </svg>
      {size === 'hero' ? <span className="rodgeMarkCaption">{view.label}</span> : null}
    </Tag>
  );
}
