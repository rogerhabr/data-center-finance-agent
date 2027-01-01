import type { Line } from './narrate.js';
import { sentences } from './phrasing.js';
import { lineToSpeech, speakable } from './speechText.js';
import { composeLine, type SpokenRole } from './voiceRemote.js';
import type { Prepared } from './spokenQueue.js';

/**
 * From a line on the screen to what the ear gets.
 *
 * Two steps, each with a fallback: the screen's wording respelt for speech (always
 * available), replaced by a line the model composed from it when the server admits one; then
 * the natural voice, sentence by sentence, replaced by the browser's own voice for any
 * sentence it cannot make in time. The sentences are handed back as promises, not audio, so
 * the first can be playing while the second is still being made: on a phone that is the
 * difference between a pause and a wait. A line that carries a diff, steps or a list of
 * failing checks is never recomposed: those are figures read off the engine, and the
 * screen's wording is already the shortest honest way to say them.
 */

export interface SpokenPart {
  text: string;
  /** Audio for this sentence, or null to let the browser say it. */
  audio: Promise<Blob | null>;
}

export interface PrepareDeps {
  compose: typeof composeLine;
  /** The natural voice, or null when it is off or not ready: then the browser speaks. */
  synth: ((sentence: string) => Promise<Blob | null>) | null;
  /** Whether the server can be asked to compose: false in a build without sign-in. */
  remote: boolean;
}

export function composable(line: Line): line is Line & { from: SpokenRole } {
  if (line.from === 'you') return false;
  if (line.diff || line.steps?.length || line.failingChecks?.length) return false;
  return Boolean(line.text?.trim());
}

export async function prepareLine(line: Line, history: readonly string[], deps: PrepareDeps): Promise<Prepared<SpokenPart[]> | null> {
  const fallback = lineToSpeech(line);
  if (!fallback) return null;

  let spoken = fallback;
  if (deps.remote && composable(line)) {
    const detail = [line.because, line.detail].filter((d): d is string => Boolean(d?.trim())).join(' ');
    const composed = await deps.compose({
      role: line.from,
      text: line.text,
      ...(detail ? { detail } : {}),
      history,
    });
    if (composed) spoken = speakable(composed);
  }
  if (!deps.synth) return { spoken, audio: null };
  const synth = deps.synth;
  const parts = sentences(spoken).map((text) => ({ text, audio: synth(text).catch(() => null) }));
  return { spoken, audio: parts };
}
