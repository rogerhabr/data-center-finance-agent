import { describe, expect, it } from 'vitest';
import { POINTS, TEMPERAMENT, cloudPath, diagnosticsLine, faceWords, outputLine, radiusAt, trailLine, type CloudMode } from '../cloud.js';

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
    expect(faceWords('idle', ctx)).toBe('Tap to talk.');
    expect(faceWords('idle', { ...ctx, trouble: 'No microphone was found.' })).toBe('Microphone off. Tap to try again.');
    expect(faceWords('listening', ctx)).toBe('Listening. Tap to stop.');
    expect(faceWords('listening', { ...ctx, waiting: true })).toBe('Listening for your answer. Tap to stop.');
    expect(faceWords('listening', { ...ctx, hearing: true, waiting: true })).toBe('Hearing you…');
    expect(faceWords('thinking', ctx)).toBe('Working it out…');
    expect(faceWords('speaking', ctx)).toBe('Speaking. Tap to interrupt.');
    expect(faceWords('speaking', { ...ctx, bargeIn: true })).toBe('Speaking. Talk over it, or tap to interrupt.');
  });
});

describe('the diagnostics line', () => {
  it('reads out every count, the capture, the duplex, the time and the last error', () => {
    expect(diagnosticsLine({ asked: 2, started: 1, audio: 1, sound: 0, speech: 0, results: 0, finals: 0, lastError: null, captureHeld: true, duplex: 'half', running: true, sinceAskS: 12 })).toBe(
      'engine running · asked 2 · started 1 · audio 1 · sound 0 · speech 0 · results 0/0 final · capture held · duplex half · 12s since ask',
    );
    expect(diagnosticsLine({ asked: 0, started: 0, audio: 0, sound: 0, speech: 0, results: 0, finals: 0, lastError: 'audio-capture', captureHeld: false, duplex: 'half', running: false, sinceAskS: null })).toBe(
      'engine stopped · asked 0 · started 0 · audio 0 · sound 0 · speech 0 · results 0/0 final · capture none · duplex half · last error audio-capture',
    );
  });
});

describe('the spoken counts on the diagnostics line', () => {
  it('say which voice said each sentence and what state the natural voice is in', () => {
    const d = { asked: 1, started: 1, audio: 1, sound: 0, speech: 1, results: 32, finals: 1, lastError: null, captureHeld: false, duplex: 'half', running: false, sinceAskS: 25 };
    expect(diagnosticsLine(d, { natural: 0, browser: 3, naturalState: 'loading 42%' })).toMatch(
      /· said by natural 0 \/ browser 3 · natural voice loading 42%$/,
    );
    expect(diagnosticsLine(d)).not.toMatch(/said by/);
  });
});

describe('the output flags and the trail', () => {
  const base = { asked: 1, started: 1, audio: 1, sound: 0, speech: 0, results: 0, finals: 0, lastError: null, captureHeld: false, duplex: 'half', running: true, sinceAskS: 2 };
  it('say what the synthesiser and the player are doing this instant', () => {
    expect(outputLine({ ...base, synth: { speaking: true, pending: true, paused: false }, player: { paused: true, at: 0, length: 3.25 } })).toBe(
      'synth speaking+pending · player paused 0.0/3.3s',
    );
    expect(outputLine({ ...base, synth: { speaking: false, pending: false, paused: false }, player: null })).toBe('synth idle');
    expect(outputLine(base)).toBe('');
  });
  it('join the trail oldest first', () => {
    expect(trailLine({ ...base, trail: ['0s ask', '1s start', '5s say browser 12w'] })).toBe('0s ask › 1s start › 5s say browser 12w');
    expect(trailLine(base)).toBe('');
  });
});

describe('the deaf count', () => {
  const d = { asked: 1, started: 1, audio: 1, sound: 0, speech: 0, results: 0, finals: 0, lastError: null, captureHeld: false, duplex: 'half', running: true, sinceAskS: 2 };
  it('is shown when there is one and not otherwise', () => {
    expect(diagnosticsLine({ ...d, deaf: 2 })).toMatch(/duplex half · deaf 2/);
    expect(diagnosticsLine(d)).not.toMatch(/deaf/);
    expect(diagnosticsLine({ ...d, deaf: 0 })).not.toMatch(/deaf/);
  });
});
