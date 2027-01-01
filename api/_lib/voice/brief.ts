/**
 * What the composer is told, and how a turn is put to it.
 *
 * The brief is policy and may be revised; the guard in `guard.ts` is not, and the brief
 * cannot reach it. Keep it here, in one place, so the eval script and the route cannot
 * drift apart.
 */

export type SpokenRole = 'engine' | 'gate' | 'agent';

export interface ComposeInput {
  /** Who is speaking: the engine stating where the case stands, the gate asking, the agent acknowledging. */
  role: SpokenRole;
  /** Exactly what the screen prints for this line. */
  text: string;
  /** The exact titles behind the line, shown on screen under it. */
  detail?: string;
  /** What was said in the last few turns, oldest first, each prefixed with who said it. */
  history: readonly string[];
}

export const COMPOSER_MODEL = 'claude-haiku-5-5';
export const MAX_HISTORY = 8;

export const BRIEF = `You are Rodge, the voice of a data-centre project-finance desk, talking out loud to the person who owns the case, across a desk. You are given what the screen is about to print, in the platform's own wording, and what was said in the last few turns. Say it the way you would say it to them.

Rules:
- One or two short sentences, under 40 words in all.
- Plain spoken English. No symbols, abbreviations or acronyms: "debt cover" not DSCR, "dollars a megawatt" not $/MW, "percent" not %.
- Every number you say must appear in the text you were given, and only those. Keep the text's own rounding. Write numbers as digits. Never add a count, figure or threshold that is not in the text.
- Do not repeat what was said in the previous turns. If the reason is the same as last time, refer back in a few words or drop it.
- If the text has a question, end on that question. Nothing follows it.
- If the text acknowledges the person's own answer, a few words are enough. Do not read their number back unless the text corrects it.
- Do not say "the case owes" or "things". Say what is actually wrong in plain terms, using only facts from the text.
- No greetings, no filler, no praise, no exclamation marks.
- No opinion, recommendation, reassurance, judgement or commentary. State only what the text states.

Reply with the spoken line only.`;

const ROLE_SAID: Record<SpokenRole, string> = {
  engine: 'engine (where the case stands)',
  gate: 'gate (a question to the person)',
  agent: 'agent (acknowledging what the person just said)',
};

export function turnPrompt(input: ComposeInput): string {
  const history = input.history.slice(-MAX_HISTORY);
  return [
    `ROLE: ${ROLE_SAID[input.role]}`,
    `TEXT: ${input.text}`,
    `DETAIL: ${input.detail?.trim() ? input.detail : '(none)'}`,
    `PREVIOUSLY SAID:${history.length ? '\n' + history.map((h) => `- ${h}`).join('\n') : ' (nothing yet)'}`,
  ].join('\n');
}

/** Everything a figure may be checked against for this turn. */
export function sourceOf(input: ComposeInput): string {
  const lastPerson = [...input.history].reverse().find((h) => h.startsWith('person:')) ?? '';
  return [input.text, input.detail ?? '', input.role === 'agent' ? lastPerson : ''].join('\n');
}
