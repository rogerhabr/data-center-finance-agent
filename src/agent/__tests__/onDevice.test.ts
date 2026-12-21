import { describe, expect, it } from 'vitest';
import { ON_DEVICE_CLAIM, audioNotice, planFor, toggleLabel, type LocalStatus } from '../onDevice.js';

const STATUSES: LocalStatus[] = ['available', 'downloadable', 'downloading', 'unavailable'];

describe('planFor', () => {
  it('uses a model that is already here', () => {
    expect(planFor('available', true)).toEqual({ kind: 'use' });
  });

  it('does not turn it on unasked, even when it would work', () => {
    expect(planFor('available', false)).toEqual({ kind: 'no', why: '' });
  });

  it('treats fetching a model as something to be asked for', () => {
    expect(planFor('downloadable', true)).toEqual({ kind: 'offer' });
    expect(planFor('downloadable', false)).toEqual({ kind: 'no', why: '' });
  });

  it('waits rather than starting a second fetch', () => {
    expect(planFor('downloading', true)).toEqual({ kind: 'waiting' });
    expect(planFor('downloading', false)).toEqual({ kind: 'waiting' });
  });

  it('says why where it cannot work, whatever the reader asked for', () => {
    for (const wanted of [true, false]) {
      const plan = planFor('unavailable', wanted);
      expect(plan.kind).toBe('no');
      expect(plan.kind === 'no' && plan.why.length).toBeGreaterThan(0);
    }
  });
});

describe('audioNotice', () => {
  it('claims nothing while the microphone is shut', () => {
    expect(audioNotice({ listening: false, onDevice: false })).toBeNull();
    expect(audioNotice({ listening: false, onDevice: true })).toBeNull();
  });

  it('discloses the vendor where recognition is remote', () => {
    const said = audioNotice({ listening: true, onDevice: false });
    expect(said).toContain('sends microphone audio');
    expect(said).not.toContain(ON_DEVICE_CLAIM);
  });

  it('says so where it is local', () => {
    expect(audioNotice({ listening: true, onDevice: true })).toContain(ON_DEVICE_CLAIM);
  });

  /*
   * The property this module exists for.
   *
   * Somebody told their audio stayed on the machine will say things into it they would
   * otherwise have typed. The claim may therefore depend on nothing but the observation that
   * the engine started locally — not on what was asked for, not on what is installed, not on
   * what the control happens to be showing.
   */
  it('never makes the on-device claim without the on-device fact', () => {
    for (const listening of [true, false]) {
      for (const onDevice of [true, false]) {
        const said = audioNotice({ listening, onDevice }) ?? '';
        if (said.includes(ON_DEVICE_CLAIM)) {
          expect(onDevice, `claimed on-device with onDevice=${onDevice}`).toBe(true);
          expect(listening).toBe(true);
        }
      }
    }
  });
});

describe('toggleLabel', () => {
  it('describes a download as a download', () => {
    expect(toggleLabel('downloadable', false)).toContain('downloads a model');
  });

  it('does not offer what the browser cannot do', () => {
    expect(toggleLabel('unavailable', false)).toContain('unavailable');
  });

  it('says something for every status, in either position', () => {
    for (const status of STATUSES) {
      for (const enabled of [true, false]) {
        expect(toggleLabel(status, enabled).length, `${status}/${enabled}`).toBeGreaterThan(0);
      }
    }
  });

  /* A label that promised local recognition where none is running would be the same lie. */
  it('never promises the audio is staying put from the label alone', () => {
    for (const status of STATUSES) {
      for (const enabled of [true, false]) {
        expect(toggleLabel(status, enabled)).not.toContain(ON_DEVICE_CLAIM);
      }
    }
  });
});
