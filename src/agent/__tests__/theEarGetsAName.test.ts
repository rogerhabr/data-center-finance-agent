import { describe, expect, it } from 'vitest';
import { openInterview, respond, type InterviewLine } from '../interview.js';
import { lineToSpeech } from '../speechText.js';
import type { Line } from '../narrate.js';
import { answerFor, inputsFor, REGIONS } from '../../../scripts/rodge2-corpus.js';

/**
 * The ear gets a name; the eye gets the title.
 *
 * Measured against the interview itself, driven the way the corpus drives it, rather than
 * against a fixture: the lines under test are the ones a reader would hear. For every line
 * the voice is handed, nothing it says may be a check title as the panel prints it, and
 * every line that says something moved must carry the exact titles on `detail` for the
 * screen. Titles under three words are not counted, because "The case" is a title and also
 * a phrase, and a test that forbade it would be forbidding English. The match is
 * case-sensitive on purpose: the title is printed capitalised ("Development spread over
 * the exit") and the name is said in running speech ("the development spread over the
 * exit"), and where the title was already plain English the two differ by nothing else.
 * What the test forbids is the printed form reaching the voice, which is what a mutation
 * that reads `label` where it should read `said` produces.
 */
const asLine = (l: InterviewLine): Line => ({
  seq: -1,
  from: l.from,
  text: l.text,
  ...(l.because ? { because: l.because } : {}),
  ...(l.detail ? { detail: l.detail } : {}),
  ...(l.said !== undefined ? { said: l.said } : {}),
});

const TURNS = 8;

describe('what the voice is handed', () => {
  it('says no check by the title the panel prints, over every corpus conversation', () => {
    let heard = 0;
    let withDetail = 0;
    const titles = new Set<string>();
    const breaches: string[] = [];
    for (const region of REGIONS) {
      let { state, lines } = openInterview(inputsFor(region));
      for (const o of state.agenda.obligations) titles.add(o.label);
      const all: InterviewLine[] = [...lines];
      for (let turn = 0; turn < TURNS && state.question; turn += 1) {
        ({ state, lines } = respond(state, answerFor(state)));
        for (const o of state.agenda.obligations) titles.add(o.label);
        all.push(...lines);
      }
      for (const line of all) {
        const said = lineToSpeech(asLine(line));
        if (said === null) continue;
        heard += 1;
        if (line.detail) withDetail += 1;
        for (const title of titles) {
          if (title.split(' ').length < 3) continue;
          if (said.includes(title)) breaches.push(`${region}: "${said.slice(0, 80)}…" says "${title}"`);
        }
      }
    }
    console.log(`${heard} spoken lines over ${REGIONS.length} conversations, ${titles.size} titles in play, ${withDetail} lines with titles kept for the screen`);
    expect(heard).toBeGreaterThan(20);
    expect(titles.size).toBeGreaterThan(20);
    expect(breaches).toEqual([]);
  /* Four driven conversations: about two hundred engine runs a turn. 16 s here, 27 s on a
   * hosted runner, against a 20 s default. */
  }, 120_000);

  it('keeps the exact titles on the screen when something moves', () => {
    let { state, lines } = openInterview(inputsFor('dubai'));
    const opening = lines[0];
    expect(opening.detail).toMatch(/^First: /);
    expect(opening.text).toMatch(/First: /);
    /* The first spoken name is the first obligation's name, and its title is on the detail. */
    const first = state.agenda.obligations.find((o) => !state.agenda.unreachable.includes(o.id)) ?? state.agenda.obligations[0];
    expect(opening.text).toContain(first.said);
    expect(opening.detail).toContain(first.label);
    /* The opening report is shown, not spoken: the voice opens on the first question. */
    expect(lineToSpeech(asLine(opening))).toBeNull();

    let moved: InterviewLine | undefined;
    for (let turn = 0; turn < TURNS && state.question && !moved; turn += 1) {
      ({ state, lines } = respond(state, answerFor(state)));
      moved = lines.find((l) => l.from === 'engine' && /Cleared|Opened/.test(l.text));
    }
    expect(moved).toBeDefined();
    /* The spoken line names what moved, by its spoken name; the count alone is not a report. */
    expect(moved?.text).toMatch(/^(Cleared|Opened) \d+ checks?: .+\.( (Cleared|Opened) \d+ checks?: .+\.)?$/);
    expect(moved?.detail).toMatch(/^(Cleared|Opened): /);
    /* The effect is shown; the voice goes straight to the next question. */
    expect(lineToSpeech(asLine(moved as InterviewLine))).toBeNull();
  });

  it('closes by naming three and counting the rest', () => {
    let { state, lines } = openInterview(inputsFor('dubai'));
    for (let turn = 0; turn < 12 && state.question; turn += 1) ({ state, lines } = respond(state, answerFor(state)));
    const close = lines[lines.length - 1];
    expect(close.text).toMatch(/outstanding: .+ and \d+ more\.$/);
    expect(close.text).not.toMatch(/ and .+ and \d+ more/);
    expect(close.detail).toMatch(/\((warn|fail|untestable)\)/);
    expect(lineToSpeech(asLine(close))).not.toMatch(/\((warn|fail|untestable)\)/);
  });
});
