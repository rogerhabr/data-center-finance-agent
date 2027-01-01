import { setImmediate } from 'node:timers/promises';
import { describe, expect, it, vi } from 'vitest';
import { defaultInputs } from '../../engine/defaults.js';
import { ASKABLE } from '../fieldMap.js';
import { MAX_MISSES, cost, openInterview, respond, type Interview, type InterviewLine, costLine } from '../interview.js';
import { adviceFor, adviseInputs } from '../../engine/advice.js';
import { parseNamedWrite } from '../parse.js';
import { isThreshold } from '../driver.js';
import { question } from '../phrasing.js';

const caseInputs = () => defaultInputs('dubai');

/** A plausible answer to whatever was asked, so a conversation can be driven in a test. */
function answerFor(state: Interview): string {
  const q = state.question;
  if (!q) return 'stop';
  if (q.field.kind === 'boolean') return 'yes';
  if (q.field.kind === 'option') return Object.values(q.field.options ?? {})[0]?.[0] ?? 'skip';
  if (q.field.kind === 'text') return 'a case';
  const current = (state.inputs as unknown as Record<string, Record<string, unknown>>)[q.field.section][q.field.key];
  const n = typeof current === 'number' && current !== 0 ? current * 1.1 : 1;
  /* Said in the stored unit, so no conversion is in play — this test is about the loop. */
  return q.field.unit === 'percent' ? `${n.toFixed(2)} per cent` : `${n.toFixed(4)}`;
}

describe('opening', () => {
  it('opens with what the case owes, the policy it is held to, and a question', () => {
    const { state, lines } = openInterview(caseInputs());
    expect(lines.length).toBeGreaterThanOrEqual(3);
    expect(lines[0].text).toMatch(/owes|passes/);
    expect(lines[1].text).toContain('lockup DSCR');
    expect(lines[2].from).toBe('gate');
    /* A question, not a template: the opening words belong to the phrasing layer. */
    expect(state.question?.ask).toContain('?');
    /*
     * The question exists because it moves something, and says so. It no longer has to use
     * the word "moves" - the reason is now phrased the way a person would give one - so what
     * is held is that a reason is attached at all, beyond the bare question.
     */
    expect(state.question?.settles.length).toBeGreaterThan(0);
    const bare = question(state.question!.field, 0);
    expect(state.question!.ask.length).toBeGreaterThan(bare.length);
  });

  it('never opens on a threshold', () => {
    const { state } = openInterview(caseInputs());
    expect(state.question && isThreshold(state.question.field.path)).toBe(false);
  });
});

describe('the loop that Rodge got wrong', () => {
  it('never asks the same thing twice, over a whole conversation', async () => {
    let { state } = openInterview(caseInputs());
    const put: string[] = state.question ? [state.question.field.path] : [];
    for (let turn = 0; turn < 10 && !state.closed; turn += 1) {
      const before = state.asked.size;
      ({ state } = respond(state, answerFor(state)));
      if (state.question) put.push(state.question.field.path);
      /* The set only grows: the structural reason this cannot loop. */
      expect(state.asked.size).toBeGreaterThanOrEqual(before);
      await setImmediate();
    }
    expect(new Set(put).size).toBe(put.length);
  }, 60_000);

  it('gives up on a question it cannot read rather than repeating it forever', () => {
    const { state: opened } = openInterview(caseInputs());
    const first = opened.question?.field.path;
    let state = opened;
    const asks: string[] = [];
    for (let i = 0; i < MAX_MISSES + 1; i += 1) {
      const turn = respond(state, 'as high as the bank will go');
      state = turn.state;
      asks.push(...turn.lines.filter((l) => l.from === 'gate').map((l) => l.text));
    }
    /* Re-stated while there was reason to, then dropped — a bound, not a prompt. */
    expect(state.question?.field.path).not.toBe(first);
    expect(state.events.filter((e) => e.kind === 'miss').length).toBe(MAX_MISSES + 1);
  });

  it('stops when told to, and says where the case stands', () => {
    const { state: opened } = openInterview(caseInputs());
    const { state, lines } = respond(opened, 'stop');
    expect(state.closed).toBe(true);
    expect(state.question).toBeNull();
    expect(lines.some((l) => /outstanding|Nothing outstanding/.test(l.text))).toBe(true);
    /* Closed means closed: nothing further is asked. */
    expect(respond(state, 'sixty five per cent').lines).toEqual([]);
  });
});

describe('an answer has to do something', () => {
  it('reports what the answer settled or raised, from the engine and not from prose', () => {
    const { state: opened } = openInterview(caseInputs());
    const field = opened.question?.field;
    expect(field).toBeTruthy();
    const { state, lines } = respond(opened, answerFor(opened));
    /*
     * The answer is said back so the reader knows it landed. It used to have to begin "Set",
     * which is a log line rather than a reply; what matters is that the VALUE comes back.
     */
    const value = state.writes[state.writes.length - 1];
    expect(value).toBeDefined();
    expect(lines[0].text).toContain(value.spoken.slice(value.spoken.lastIndexOf(' to ') + 4));
    const report = lines.find((l) => l.from === 'engine');
    /*
     * "from the engine and not from prose" is the point of this test, and the headline no
     * longer carries the proof: it is said short, and the exact titles sit on the `detail`
     * line beneath it. So the detail is checked against the agenda itself - a label it
     * reports must be a label the engine produced, never one the sentence invented.
     */
    expect(report?.text).toMatch(/cleared|opened|didn't shift anything/);
    if (/cleared|opened/.test(report?.text ?? '')) {
      /* Something moved, so the exact titles must be there for the eye. */
      expect(report?.detail).toBeDefined();
      const real = new Set(opened.agenda.obligations.map((o) => o.label));
      const named = (report?.detail ?? '').replace(/^(Cleared|Opened): /gm, '').split('; ').map((t) => t.replace(/\.$/, '').trim());
      expect(named.some((t) => real.has(t))).toBe(true);
    }
    const written = state.events.find((e) => e.kind === 'write');
    expect(written?.path).toBe(field?.path);
    /* Settled and raised are ids the agenda actually carried, never composed. */
    for (const id of [...(written?.settled ?? []), ...(written?.raised ?? [])]) {
      expect(id).toMatch(/^(check|electrical|mechanical|financial|pmo|procurement):/);
    }
  });

  it('writes to its own copy and never to the case it was given', () => {
    const mine = caseInputs();
    const snapshot = JSON.stringify(mine);
    const { state: opened } = openInterview(mine);
    const { state } = respond(opened, answerFor(opened));
    expect(JSON.stringify(mine)).toBe(snapshot);
    expect(state.inputs).not.toBe(mine);
  });

  it('writes nothing at all when it could not read an answer', () => {
    const { state: opened } = openInterview(caseInputs());
    const before = JSON.stringify(opened.inputs);
    const { state } = respond(opened, 'as high as the bank will go');
    expect(JSON.stringify(state.inputs)).toBe(before);
    expect(state.writes).toHaveLength(0);
  });

  it('keeps the sign on a negative figure instead of flipping it', () => {
    const { state: opened } = openInterview(caseInputs());
    const { state } = respond(opened, 'set the price escalation to minus two per cent');
    expect(state.inputs.commercial.priceEscalationPct).toBe(-2);
  });

  it('writes neither end of a band, and asks again', () => {
    const { state: opened } = openInterview(caseInputs());
    const before = opened.inputs.finance.gearingPct;
    const { state } = respond(opened, 'set the gearing to 65-70%');
    expect(state.inputs.finance.gearingPct).toBe(before);
    expect(state.writes).toHaveLength(0);
  });

  it('keeps the sign when it was typed as a symbol, not said as a word', () => {
    const { state: opened } = openInterview(caseInputs());
    const { state, lines } = respond(opened, 'set the price escalation to -2%');
    expect(state.inputs.commercial.priceEscalationPct).toBe(-2);
    expect(lines.map((l) => l.text).join(' ')).toContain('-2%');
  });
});

describe('a field somebody names', () => {
  it('sets it, even though it was not what was asked', () => {
    const { state: opened } = openInterview(caseInputs());
    const { state, lines } = respond(opened, 'set the gearing to fifty five per cent');
    expect(state.inputs.finance.gearingPct).toBe(55);
    expect(lines[0].text).toContain('55');
  });

  it('comes back to the question the instruction interrupted', () => {
    const { state: opened } = openInterview(caseInputs());
    const pending = opened.question?.field.path;
    expect(pending).toBeTruthy();
    expect(pending).not.toBe('finance.gearingPct');
    const { state, lines } = respond(opened, 'set the gearing to fifty five per cent');
    /* Answered neither — so the one that was asked is still the one on the table. */
    expect(state.question?.field.path).toBe(pending);
    expect(lines.at(-1)?.text).toMatch(/^Back to it\./);
    /* And it still only grows, so this reopens nothing. */
    expect(state.asked.has('finance.gearingPct')).toBe(true);
    expect(state.asked.size).toBeGreaterThanOrEqual(opened.asked.size);
  });

  it('sets a threshold on request and says that is what it is', () => {
    const { state: opened } = openInterview(caseInputs());
    const { state, lines } = respond(opened, 'set the DSCR covenant to 1.35');
    expect(state.inputs.finance.dscrCovenant).toBe(1.35);
    expect(lines[0].text).toMatch(/criteria|bar the checks/);
  });
});

describe('the cost line', () => {
  it('states engine runs and milliseconds, and a turn stays affordable', () => {
    const { state: opened } = openInterview(caseInputs());
    const { state } = respond(opened, answerFor(opened));
    const spent = cost(state);
    expect(spent.runs).toBeGreaterThan(0);
    /* Two agendas: the open and one answer. A regression that put the panel back inside the
     * probe loop would blow this by two orders of magnitude. */
    expect(spent.runs).toBeLessThan(800);
    expect(spent.ms).toBeLessThan(20_000);
  });

  it('can only ask about fields the map actually carries', () => {
    const paths = new Set(ASKABLE.map((f) => f.path));
    let { state } = openInterview(caseInputs());
    for (let i = 0; i < 3 && state.question; i += 1) {
      expect(paths.has(state.question.field.path)).toBe(true);
      ({ state } = respond(state, 'skip'));
    }
  });
});

describe('what the reader hears', () => {
  it('says nothing it cannot support', () => {
    const { lines } = openInterview(caseInputs());
    const all: InterviewLine[] = lines;
    for (const line of all) expect(line.text.trim().length).toBeGreaterThan(0);
  });
});

/*
 * THE FIGURE THE MODEL DISBELIEVES.
 *
 * Driving a real conversation on 30 Dec 2026, "twenty years" answered to "how many months is the
 * construction?" wrote 240 months - a faithful unit conversion of a figure that is nonsense for
 * one phase - and the agent replied "Got it - 240 months. That cleared 2 things." advice.ts has
 * held the band all along (9 to 48 months) and `adviseInputs` flags 240 whenever it is asked.
 * Nobody asked.
 */
describe('a value the model itself flags', () => {
  /*
   * Drive the real interview until it asks for this field by name, so the Question is the one
   * the agent built - the first attempt at this test swapped a Field in where a Question goes
   * and every assertion died on `nullable`, which is its own small lesson about pinning
   * behaviour through the front door.
   */
  /*
   * The question is built here rather than driven to, because what is under test is `respond`
   * and not the agenda's ranking. Two earlier attempts failed instructively and are worth not
   * repeating: passing a Field where a Question goes dies on `nullable`, and driving sixty turns
   * from `defaultInputs` never reaches this field, since the agenda ranks by weight and a
   * complete case has plenty ahead of it - in the app a FRESH project is asked it second, which
   * is the state the bug was found in. `questionFor` also returns null here, because on a
   * complete case the field influences no outstanding obligation.
   */
  const sayTo = (path: string, said: string) => {
    const base = caseInputs();
    const inputs = { ...base, technical: { ...base.technical, constructionMonths: 0 } };
    const { state } = openInterview(inputs);
    const field = ASKABLE.find((f) => f.path === path);
    expect(field, `${path} is not askable`).toBeTruthy();
    const question = { field: field!, ask: 'How many months is the construction?', settles: [], weight: 1, kind: 'case' as const };
    return respond({ ...state, question }, said);
  };

  it('raises a doubt about an out-of-band figure instead of reporting progress on it', () => {
    const said = sayTo('technical.constructionMonths', '240').lines.map((l) => l.text).join(' ');
    expect(said).toMatch(/240/);
    expect(
      /long way out|well outside|unusual figure|second look/.test(said),
      `a figure advice.ts flags must be doubted aloud, got: ${said}`,
    ).toBe(true);
  });

  /*
   * The first version of the doubt opened with the read-back phrase and said "The construction,
   * months to 240 months is a long way out...". The assertion above matched /long way out/ and
   * passed. This is the one that would have failed: the acknowledgement carries the figure, so
   * the doubt must not say it again.
   */
  it('does not repeat the read-back phrase the acknowledgement already said', () => {
    const { lines } = sayTo('technical.constructionMonths', '240');
    const doubted = lines.find((l) => /long way out|well outside|unusual figure|second look/.test(l.text));
    expect(doubted, 'no doubt line').toBeTruthy();
    expect(doubted!.text).not.toMatch(/months to /);
    expect(doubted!.text.split('240').length - 1, 'the figure belongs in the acknowledgement, once').toBeLessThanOrEqual(1);
  });

  /*
   * This asserted /use 24/i until 30 Dec, when driving the conversation showed where a bare
   * "use 24" actually lands: the agent has moved to the NEXT question by the time it can be said,
   * so it was read as an answer to that one - gearingPct = 24, read back as "Got it - 24%."
   * The offer now names its field, and what this checks is the property rather than the wording:
   * the sentence offered must parse back to the field it was offered for.
   */
  it('offers a sentence that lands on the field it was offered for', () => {
    const said = sayTo('technical.constructionMonths', '240').lines.map((l) => l.text).join(' ');
    const quoted = /say "([^"]+)"/i.exec(said)?.[1];
    expect(quoted, `no offer to act on in: ${said}`).toBeDefined();
    expect(quoted).toMatch(/24/);
    expect(parseNamedWrite(quoted!)?.field.path).toBe('technical.constructionMonths');
  });

  /*
   * The point of the voice work: the doubt is derived from the label, the figure and the basis -
   * never read out of `a.message`, which is written for the screen and sounds like a manual.
   */
  it('does not read the advice message aloud', () => {
    const said = sayTo('technical.constructionMonths', '240').lines.map((l) => l.text).join(' ');
    const base = caseInputs();
    const message = adviceFor(
      adviseInputs({ ...base, technical: { ...base.technical, constructionMonths: 240 } }),
      'technical',
      'constructionMonths',
    )?.message;
    expect(message).toBeDefined();
    expect(said).not.toContain(message);
  });

  it('says nothing extra about a figure the model is content with', () => {
    const said = sayTo('technical.constructionMonths', '24').lines.map((l) => l.text).join(' ');
    expect(/long way out|well outside|unusual figure|second look/.test(said), said).toBe(false);
  });
});

/*
 * A FIGURE THE ENGINE THROWS ON.
 *
 * The refusal used to interpolate `error.message`, so any exception anywhere in the engine was
 * printed to the panel and spoken aloud. Driving a conversation on 30 Dec 2026, "twelve thousand"
 * answered to the construction question pushed COD a thousand years out and produced "That figure
 * won't run - 3027-01-01 is more than 200,000 working days after 2027-01-01", thrown four layers
 * down in src/pmo/calendar.ts. Two dates nobody typed and no hint of what to say instead.
 */
describe('a figure the engine will not take', () => {
  const throwIt = () => {
    const base = caseInputs();
    const inputs = { ...base, technical: { ...base.technical, constructionMonths: 0 } };
    const { state } = openInterview(inputs);
    const field = ASKABLE.find((f) => f.path === 'technical.constructionMonths');
    const question = { field: field!, ask: 'How many months is the construction?', settles: [], weight: 1, kind: 'case' as const };
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      return { turn: respond({ ...state, question }, '12000'), logged: quiet.mock.calls };
    } finally {
      quiet.mockRestore();
    }
  };

  it('refuses it without the case moving', () => {
    const { turn } = throwIt();
    expect(turn.state.inputs.technical.constructionMonths, 'the write is dropped').toBe(0);
    expect(turn.state.misses).toBe(1);
  });

  /* The whole point: no exception text, no date nobody typed, and what WOULD work. */
  it('says nothing an exception wrote', () => {
    const { turn } = throwIt();
    const said = turn.lines.map((l) => l.text).join(' ');
    expect(said).not.toMatch(/working days/);
    expect(said, 'a year nobody mentioned has no business in a spoken reply').not.toMatch(/30\d\d-/);
    expect(said).toMatch(/months/);
  });

  it('logs the diagnosis instead, with the field the old line never knew', () => {
    const { logged } = throwIt();
    expect(logged.length, 'the exception must still be recoverable').toBeGreaterThan(0);
    expect(JSON.stringify(logged[0])).toMatch(/technical\.constructionMonths/);
  });
});

describe('the short spoken forms, for a voice with no composer behind it', () => {
  it('opens in under twenty-five words, with the failure count from the long text and one place to start', () => {
    const { lines } = openInterview(caseInputs());
    const opening = lines[0];
    expect(opening.said).toBeDefined();
    const words = opening.said!.split(/\s+/).length;
    expect(words).toBeLessThanOrEqual(25);
    expect(opening.text.split(/\s+/).length).toBeGreaterThan(words);
    /* Every figure in the short form is in the long one. */
    for (const n of opening.said!.match(/\d+/g) ?? []) expect(opening.text).toContain(n);
    const fails = opening.text.match(/(\d+) don't pass/);
    if (fails) expect(opening.said).toContain(`${fails[1]} thing`);
    expect(opening.said).toMatch(/I'd start with .+\.$/);
    expect(opening.said).not.toMatch(/owes|can't be tested yet|Nothing I can ask/);
  });
  it('says only that it holds to the thresholds, and does not read the cost line', () => {
    const { lines } = openInterview(caseInputs());
    expect(lines[1].text).toContain('lockup DSCR');
    expect(lines[1].said).toBe("I'm holding it to your numbers. Say if any of those should move.");
    const cost = costLine({ influence: new Map([['a', 1]]), runs: 201, ms: 30 } as unknown as Parameters<typeof costLine>[0]);
    expect(cost.text).toContain('201 engine runs');
    expect(cost.said).toBe('');
  });
});
