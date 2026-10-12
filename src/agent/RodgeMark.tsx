import { markStateOf, PETALS, type MarkView } from './mark';
import type { RunView } from './runView';

interface Props {
  /** Large and centred on the landing page; small and fixed in the corner elsewhere. */
  size: 'hero' | 'corner';
  run?: RunView | null;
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
export function RodgeMark({ size, run = null, onClick }: Props) {
  const view: MarkView = markStateOf(run);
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
            <ellipse
              key={i}
              cx="50"
              cy="50"
              rx={petal.rx}
              ry={petal.ry}
              opacity={petal.opacity}
              style={{
                ['--petal-turn' as string]: `${petal.turn}deg`,
                ['--petal-rate' as string]: String(petal.rate),
              }}
            />
          ))}
        </g>
        {/* The core carries the pulse. It is the part a reader tracks, so it keeps the
            base period while the petals drift around it. */}
        <circle className="rodgeMarkCore" cx="50" cy="50" r="11" />
      </svg>
      {size === 'hero' ? <span className="rodgeMarkCaption">{view.label}</span> : null}
    </Tag>
  );
}
