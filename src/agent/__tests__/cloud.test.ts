import { describe, expect, it } from 'vitest';
import { POINTS, TEMPERAMENT, cloudPath, faceWords, radiusAt, type CloudMode } from '../cloud.js';

const MODES: CloudMode[] = ['idle', 'listening', 'thinking', 'speaking'];

describe('the cloud outline', () => {
  it('is a closed path of the stated number of points, in absolute coordinates', () => {
    const d = cloudPath(0, 'listening', 36, 36, 30);
    expect(d.startsWith('M')).toBe(true);
    expect(d.endsWith(' Z')).toBe(true);
    expect(d.match(/[ML]/g)).toHaveLength(POINTS);
  });
  it.each(MODES)('in %s stays within its sway of the circle, and uses it', (mode) => {
    const { sway } = TEMPERAMENT[mode];
    let far = 0;
    for (let t = 0; t < 20; t += 0.37) {
      for (let i = 0; i < POINTS; i += 1) {
        const rr = radiusAt((i / POINTS) * 2 * Math.PI, t, mode);
        expect(rr).toBeGreaterThanOrEqual(1 - sway - 1e-9);
        expect(rr).toBeLessThanOrEqual(1 + sway + 1e-9);
        far = Math.max(far, Math.abs(rr - 1));
      }
    }
    expect(far).toBeGreaterThan(sway * 0.6);
  });
  it('moves: the path at one moment is not the path a tenth of a second later', () => {
    expect(cloudPath(1, 'thinking', 36, 36, 30)).not.toBe(cloudPath(1.1, 'thinking', 36, 36, 30));
  });
  it('is livelier when listening than when idle, by both sway and pace', () => {
    expect(TEMPERAMENT.listening.sway).toBeGreaterThan(TEMPERAMENT.idle.sway);
    expect(TEMPERAMENT.listening.pace).toBeGreaterThan(TEMPERAMENT.idle.pace);
    expect(TEMPERAMENT.listening.pace).toBeGreaterThan(TEMPERAMENT.thinking.pace);
  });
  it('gives a second layer a different outline at the same moment when phased', () => {
    expect(cloudPath(2, 'speaking', 36, 36, 30, 0)).not.toBe(cloudPath(2, 'speaking', 36, 36, 30, 2.1));
  });
});

describe('the line under the face', () => {
  const ctx = { hearing: false, waiting: false, trouble: null, bargeIn: false };
  it('says whose turn it is, and what a tap does, in every state', () => {
    expect(faceWords('idle', ctx)).toBe('Tap the cloud to talk.');
    expect(faceWords('idle', { ...ctx, trouble: 'No microphone was found.' })).toBe('Microphone off. Tap the cloud to try again.');
    expect(faceWords('listening', ctx)).toBe('Your turn. Go ahead.');
    expect(faceWords('listening', { ...ctx, waiting: true })).toBe('Your turn. It is waiting on your answer.');
    expect(faceWords('listening', { ...ctx, hearing: true, waiting: true })).toBe('Hearing you…');
    expect(faceWords('thinking', ctx)).toBe('Working it out…');
    expect(faceWords('speaking', ctx)).toBe('Speaking. Tap the cloud to cut in.');
    expect(faceWords('speaking', { ...ctx, bargeIn: true })).toBe('Speaking. Talk over it or tap the cloud to cut in.');
  });
});
