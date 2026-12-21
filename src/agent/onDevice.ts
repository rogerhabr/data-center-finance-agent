/*
 * Where the audio goes, and the one sentence this app is not allowed to get wrong.
 *
 * Chrome can recognise speech without sending it anywhere: `processLocally` runs a model that
 * lives on the machine. For somebody dictating a tariff out of a document under an NDA that is
 * not a nicety, it is the difference between a usable surface and one they must not touch.
 *
 * **The failure mode this module exists to prevent.** Telling somebody their audio stayed on
 * the machine when it did not is worse than never offering the feature — they would say things
 * into it they would otherwise have typed, on the strength of a claim we made. So the claim is
 * derived from one observed fact and never from an intention: `onDevice` is set only after the
 * engine has accepted `processLocally` and started, and the test at the bottom of this module's
 * suite asserts that no combination of inputs produces the on-device sentence without it.
 *
 * Asking for local recognition and getting it are different things. Chrome fails a start it
 * cannot honour rather than quietly falling back, which is what makes the observation sound.
 */

/** What Chrome says about a local model for a language. Its own vocabulary, not ours. */
export type LocalStatus = 'available' | 'downloadable' | 'downloading' | 'unavailable';

/** What the surface should do about it, given what the reader has asked for. */
export type LocalPlan =
  /** The model is here. Turn it on. */
  | { kind: 'use' }
  /** Not here, but it can be fetched. Needs the reader to say so: it is a download. */
  | { kind: 'offer' }
  /** A fetch is under way. Nothing to do but say so. */
  | { kind: 'waiting' }
  /** Not possible here. Say why rather than showing a control that cannot work. */
  | { kind: 'no'; why: string };

export function planFor(status: LocalStatus, wanted: boolean): LocalPlan {
  if (status === 'unavailable') {
    return { kind: 'no', why: 'This browser has no on-device model for the language in use.' };
  }
  if (status === 'downloading') return { kind: 'waiting' };
  if (status === 'downloadable') return wanted ? { kind: 'offer' } : { kind: 'no', why: '' };
  return wanted ? { kind: 'use' } : { kind: 'no', why: '' };
}

export interface VoicePrivacy {
  /** The microphone is open. With it shut there is no audio and so no claim to make. */
  listening: boolean;
  /**
   * The engine started with local processing. Observed, never assumed — this is the whole
   * safety property of the module and the reason it is not called `wantsOnDevice`.
   */
  onDevice: boolean;
}

/** Exactly what is true about this audio, or null where nothing is being captured. */
export function audioNotice({ listening, onDevice }: VoicePrivacy): string | null {
  if (!listening) return null;
  if (onDevice) return 'Speech is being recognised on this device. No audio leaves it.';
  return 'Your browser sends microphone audio to its speech service to transcribe it.';
}

/** The words that may only ever appear when the audio really did stay put. */
export const ON_DEVICE_CLAIM = 'No audio leaves it.';

/** What the control should say, given what the browser can do. */
export function toggleLabel(status: LocalStatus, enabled: boolean): string {
  if (status === 'downloading') return 'Downloading the speech model…';
  if (status === 'downloadable') return 'Keep audio on this device (downloads a model)';
  if (status === 'unavailable') return 'On-device recognition unavailable here';
  return enabled ? 'Keeping audio on this device' : 'Keep audio on this device';
}
