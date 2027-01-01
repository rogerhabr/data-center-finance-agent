import { useEffect, useRef } from 'react';
import { cloudPath, type CloudMode } from '../agent/cloud.js';

/**
 * The voice's face: a cloud that is red while it listens, blue while it works out what to
 * say, green while it speaks, and grey between. Drawn on every frame from `cloudPath`; the
 * colour is the stylesheet's, by `data-mode`, so it stays inside the palette the audit
 * counts. A reader who has asked for less motion gets the shape still.
 */

interface Props {
  mode: CloudMode;
  /** Said for screen readers, since the colour says it for everybody else. */
  label: string;
  size?: number;
}

const SIZE = 72;

export function VoiceCloud({ mode, label, size = SIZE }: Props) {
  const back = useRef<SVGPathElement>(null);
  const front = useRef<SVGPathElement>(null);
  const modeRef = useRef(mode);
  modeRef.current = mode;

  useEffect(() => {
    const c = size / 2;
    const r = size * 0.36;
    const still = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    const draw = (t: number) => {
      back.current?.setAttribute('d', cloudPath(t, modeRef.current, c, c, r * 1.12, 2.1));
      front.current?.setAttribute('d', cloudPath(t, modeRef.current, c, c, r));
    };
    if (still || typeof requestAnimationFrame !== 'function') {
      draw(1.3);
      return;
    }
    let frame = 0;
    const started = performance.now();
    const loop = (now: number) => {
      draw((now - started) / 1000);
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [size]);

  return (
    <svg
      className="convCloud"
      data-mode={mode}
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      role="img"
      aria-label={label}
    >
      <path ref={back} className="convCloudBack" />
      <path ref={front} className="convCloudFront" />
    </svg>
  );
}
