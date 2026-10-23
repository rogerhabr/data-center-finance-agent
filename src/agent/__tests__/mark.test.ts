import { describe, expect, it } from 'vitest';
import { eccentricityOf, markStateOf, PETALS, ratesAreDistinct } from '../mark.js';
import type { RunView } from '../runView.js';

const run = (status: RunView['status']): RunView => ({
  runId: 'r1',
  goal: 'g',
  mode: 'supervised',
  status,
  stepCount: 0,
  stepBudget: 40,
  failure: null,
});

describe('what the mark says', () => {
  it.each([
    ['running', 'working'],
    ['queued', 'working'],
    ['awaiting_approval', 'waiting'],
    ['done', 'settled'],
    ['failed', 'stopped'],
    ['cancelled', 'stopped'],
  ] as const)('shows %s as %s', (status, state) => {
    expect(markStateOf(run(status)).state).toBe(state);
  });

  it('is idle when nothing is running', () => {
    expect(markStateOf(null).state).toBe('idle');
  });

  /*
   * An idle agent must not look busy.
   *
   * This mark is on screen all day. If idle moved at working speed it would tell a lie
   * every second it was visible, and the lie would be the one this whole product is
   * built against: implying work that is not happening.
   */
  it('breathes more slowly when idle than when working', () => {
    expect(markStateOf(null).period).toBeGreaterThan(markStateOf(run('running')).period);
  });

  /*
   * Waiting is the fastest, because it is the only state that needs a person.
   *
   * Everything else proceeds without anybody. A run parked on a gate does not, and if it
   * were the calmest thing on screen it would sit there unnoticed.
   */
  it('is more urgent while waiting on a person than while working', () => {
    expect(markStateOf(run('awaiting_approval')).period).toBeLessThan(
      markStateOf(run('running')).period,
    );
  });

  it('settles down once a run is over', () => {
    for (const status of ['done', 'failed', 'cancelled'] as const) {
      expect(markStateOf(run(status)).period, status).toBeGreaterThan(
        markStateOf(run('running')).period,
      );
    }
  });

  // The state is never colour alone. The label is read by a screen reader, shown on
  // hover, and printed under the hero mark.
  it('says what it is doing in words, as a sentence', () => {
    for (const status of ['running', 'awaiting_approval', 'done', 'failed'] as const) {
      const view = markStateOf(run(status));
      expect(view.label, status).toMatch(/^Rodge /);
      expect(view.label, status).toMatch(/\.$/);
    }
    expect(markStateOf(null).label).toContain('idle');
  });

  it('names the person when it is their turn', () => {
    expect(markStateOf(run('awaiting_approval')).label).toContain('you');
  });
});

describe('the shape', () => {
  /*
   * The petals must not share a period.
   *
   * If two layers return to their starting angle together the silhouette repeats and the
   * motion reads as spinning rather than morphing. The rates are deliberately not simple
   * ratios, and this is here so that nobody later rounds one of them to something tidy.
   */
  it('turns at rates that do not coincide', () => {
    expect(ratesAreDistinct()).toBe(true);
    expect(ratesAreDistinct([...PETALS.slice(0, 2), { ...PETALS[0] }])).toBe(false);
  });

  it('is built from more than two layers, or there is no morph to see', () => {
    expect(PETALS.length).toBeGreaterThanOrEqual(3);
  });

  // Equal thirds would return the shape to itself every 120 degrees.
  it('does not space the petals at equal thirds', () => {
    const turns = PETALS.map((p) => p.turn);
    const gaps = turns.slice(1).map((t, i) => t - turns[i]);
    expect(new Set(gaps).size).toBeGreaterThan(1);
  });

  /*
   * Rotating a circle changes nothing.
   *
   * The first version used near-round ellipses — 34x26, 30x31, 26x34 — and the result was
   * a blob with a core that plainly did not morph, however fast it turned. The silhouette
   * only changes if the layers are elongated, so that is a property of the shape rather
   * than a thing to notice again later in a screenshot.
   */
  it('uses elongated petals, or there is nothing to morph', () => {
    for (const petal of PETALS) {
      expect(eccentricityOf(petal), `${petal.rx}x${petal.ry}`).toBeGreaterThan(1.4);
    }
  });

  it('does not make every petal the same shape', () => {
    const shapes = new Set(PETALS.map((p) => `${p.rx}x${p.ry}`));
    expect(shapes.size).toBe(PETALS.length);
  });

  it('keeps every petal inside the viewBox at full swell', () => {
    // The turn keyframe scales to 1.08 at its midpoint; a petal that overflowed would be
    // clipped differently in the corner mark than in the hero one.
    for (const petal of PETALS) {
      expect(50 + Math.max(petal.rx, petal.ry) * 1.08).toBeLessThanOrEqual(100);
    }
  });

  it('gives every petal a real size', () => {
    for (const petal of PETALS) {
      expect(petal.rx).toBeGreaterThan(0);
      expect(petal.ry).toBeGreaterThan(0);
      expect(petal.opacity).toBeGreaterThan(0);
      expect(petal.opacity).toBeLessThan(1);
    }
  });
});

/*
 * The mark knew about runs and the microphone and nothing else, so a typed conversation
 * left it reading "Rodge is idle. Nothing is running." while Rodge was mid-sentence with
 * a question on the table.
 *
 * The worse of the two cases is not the interview. It is `pending`: a dictated change is
 * read back and held until somebody confirms it, and that safeguard only works if the
 * person notices it is there. The mark said idle through all of it.
 */
describe('what the mark says about a conversation', () => {
  const quiet = { pending: false, interviewing: false };

  it('still reads idle when nothing at all is happening', () => {
    expect(markStateOf(null, 'off', quiet).state).toBe('idle');
    expect(markStateOf(null, 'off').state).toBe('idle');
  });

  it('is not idle while a change is held for confirmation', () => {
    const view = markStateOf(null, 'off', { pending: true, interviewing: false });
    expect(view.state).toBe('waiting');
    expect(view.label).toMatch(/approve/i);
    expect(view.label).not.toMatch(/idle/i);
  });

  it('is not idle while an interview is waiting on an answer', () => {
    const view = markStateOf(null, 'off', { pending: false, interviewing: true });
    expect(view.state).toBe('waiting');
    expect(view.label).toMatch(/asked you a question/i);
    expect(view.label).not.toMatch(/idle/i);
  });

  it('says which of the two it is, because what you have to do differs', () => {
    const held = markStateOf(null, 'off', { pending: true, interviewing: false });
    const asked = markStateOf(null, 'off', { pending: false, interviewing: true });
    expect(held.label).not.toBe(asked.label);
    // Same shape and same rhythm: both are "this needs a person".
    expect(held.state).toBe(asked.state);
    expect(held.period).toBe(asked.period);
  });

  it('puts a held change ahead of an unanswered question', () => {
    // Both at once happens when a dictated change is confirmed mid-interview. The held
    // change is the one with a consequence attached, so it is the one named.
    const view = markStateOf(null, 'off', { pending: true, interviewing: true });
    expect(view.label).toMatch(/approve/i);
  });

  /*
   * Order is urgency. A live microphone is the thing a person most needs to see, so it
   * outranks both conversation states — otherwise dictating a change would stop the mark
   * showing that the microphone was open, which is the one thing it must never stop
   * showing.
   */
  it('lets the microphone outrank both of them', () => {
    expect(markStateOf(null, 'listening', { pending: true, interviewing: true }).state).toBe('listening');
    expect(markStateOf(null, 'speaking', { pending: true, interviewing: true }).state).toBe('speaking');
    expect(markStateOf(null, 'armed', { pending: true, interviewing: true }).state).toBe('armed');
  });

  it('outranks a run, because only a person can clear it', () => {
    const run = { status: 'running' } as Parameters<typeof markStateOf>[0];
    expect(markStateOf(run, 'off', quiet).state).toBe('working');
    expect(markStateOf(run, 'off', { pending: true, interviewing: false }).state).toBe('waiting');
  });
});
