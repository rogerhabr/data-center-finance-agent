/**
 * Which of the browser's voices to speak with.
 *
 * `speech.ts` took the first voice whose language matched, which on Windows is Microsoft
 * David or Zira Desktop — the SAPI5 formant voices from the 2000s, and the reason the owner's
 * verdict on the old assistant was that it did not sound human. The machine almost always has
 * something far better installed and unasked for: Microsoft's neural voices ship with
 * Windows 11 and announce themselves as "Natural", and Chrome carries its own cloud voices.
 *
 * So the choice is ranked rather than taken. Pure, and therefore tested — which matters here
 * because `speech.ts` cannot be, and a silent fall back to David is exactly the failure that
 * would otherwise go unnoticed until somebody listened.
 */

/** The part of `SpeechSynthesisVoice` this needs. Narrow, so a test can supply it. */
export interface VoiceLike {
  name: string;
  lang: string;
  localService: boolean;
  default: boolean;
}

export type VoiceTier = 'neural' | 'cloud' | 'standard' | 'legacy' | 'none';

export interface VoiceChoice {
  voice: VoiceLike | null;
  tier: VoiceTier;
  /** What to tell the reader, so an absent neural voice is visible rather than silent. */
  notice: string | null;
  /** Rate and pitch suited to the voice that was actually found. */
  rate: number;
  pitch: number;
}

/*
 * Microsoft's neural voices carry "Natural" in the name on Windows and "Neural" in some
 * Edge builds. Apple's premium voices are "(Premium)" or "(Enhanced)". These are the only
 * reliable signals: there is no quality field on the API.
 */
const NEURAL = /\b(natural|neural|premium|enhanced)\b/i;
/** Cloud-rendered, which is a tier better than the local formant voices even unlabelled. */
const CLOUD = /\b(online|google)\b/i;
/**
 * The formant voices, by name.
 *
 * "Desktop" is the giveaway on Windows — David Desktop, Zira Desktop, Hazel Desktop are the
 * SAPI5 set. Microsoft also ships unsuffixed David and Zira, so they are named outright.
 */
const LEGACY = /\b(desktop|david|zira|hazel|mark|eva)\b/i;

function score(v: VoiceLike, lang: string): number {
  const family = lang.split('-')[0].toLowerCase();
  let s = 0;
  if (NEURAL.test(v.name)) s += 100;
  if (CLOUD.test(v.name)) s += 40;
  if (!v.localService) s += 30;
  if (LEGACY.test(v.name)) s -= 50;
  if (v.lang.toLowerCase() === lang.toLowerCase()) s += 20;
  else if (v.lang.toLowerCase().startsWith(family)) s += 10;
  if (v.default) s += 5;
  return s;
}

function tierOf(v: VoiceLike): VoiceTier {
  if (NEURAL.test(v.name)) return 'neural';
  if (CLOUD.test(v.name) || !v.localService) return 'cloud';
  if (LEGACY.test(v.name)) return 'legacy';
  return 'standard';
}

/**
 * The best voice of the right language, and how good it actually is.
 *
 * A voice of the wrong language is never chosen, however good: a neural Italian voice reading
 * "DSCR" is worse than a robotic English one. Where nothing matches the language at all the
 * choice is null and the browser's own default speaks, which is the correct outcome and is
 * now reached deliberately rather than by accident.
 */
export function pickVoice(voices: readonly VoiceLike[], lang: string): VoiceChoice {
  const family = lang.split('-')[0].toLowerCase();
  const candidates = voices.filter((v) => v.lang.toLowerCase().startsWith(family));
  if (candidates.length === 0) {
    return {
      voice: null,
      tier: 'none',
      notice: voices.length === 0 ? null : `No ${lang} voice is installed, so the browser's default will read.`,
      rate: 1,
      pitch: 1,
    };
  }
  const best = [...candidates].sort((a, b) => score(b, lang) - score(a, lang) || a.name.localeCompare(b.name))[0];
  const tier = tierOf(best);
  return {
    voice: best,
    tier,
    notice: tier === 'legacy'
      ? `Only an older synthetic voice (${best.name}) is installed. Windows ships natural voices under Settings, Time & language, Speech.`
      : null,
    /*
     * A neural voice carries its own prosody and is hurt by being driven fast; the formant
     * voices are more intelligible slightly quickened, which is why 1.05 was there. So the
     * rate follows the voice instead of being one number for both.
     */
    rate: tier === 'neural' || tier === 'cloud' ? 1 : 1.05,
    pitch: 1,
  };
}
