import type { Line } from './narrate.js';
import { lineToSpeech, speakable } from './speechText.js';
import { composeLine, fetchSpeech, type SpokenRole } from './voiceRemote.js';
import type { Prepared } from './spokenQueue.js';

/**
 * From a line on the screen to what the ear gets.
 *
 * Three steps, each with a fallback: the screen's wording respelt for speech (always
 * available); a line composed from it by the model, admitted by the server's guard
 * (replaces the wording when it arrives); and neural audio for whichever of those won
 * (replaces the browser voice when it arrives). A line that carries a diff, steps or a list
 * of failing checks is never recomposed: those are figures read off the engine, and the
 * screen's wording is already the shortest honest way to say them.
 */

export interface PrepareDeps {
  compose: typeof composeLine;
  speech: typeof fetchSpeech;
  /** Whether the server can be asked at all: false in a build without sign-in. */
  remote: boolean;
}

export const DEFAULT_DEPS: PrepareDeps = { compose: composeLine, speech: fetchSpeech, remote: true };

export function composable(line: Line): line is Line & { from: SpokenRole } {
  if (line.from === 'you') return false;
  if (line.diff || line.steps?.length || line.failingChecks?.length) return false;
  return Boolean(line.text?.trim());
}

export async function prepareLine(
  line: Line,
  history: readonly string[],
  deps: PrepareDeps = DEFAULT_DEPS,
): Promise<Prepared<Blob> | null> {
  const fallback = lineToSpeech(line);
  if (!fallback) return null;
  if (!deps.remote) return { spoken: fallback, audio: null };

  let spoken = fallback;
  if (composable(line)) {
    const detail = [line.because, line.detail].filter((d): d is string => Boolean(d?.trim())).join(' ');
    const composed = await deps.compose({
      role: line.from,
      text: line.text,
      ...(detail ? { detail } : {}),
      history,
    });
    if (composed) spoken = speakable(composed);
  }
  const audio = await deps.speech(spoken);
  return { spoken, audio };
}
