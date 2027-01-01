import { describe, expect, it } from 'vitest';
import { defaultInputs, withDerivedInputs } from '../../engine/defaults.js';
import { ASKABLE } from '../fieldMap.js';
import { isThreshold, nextQuestion, obligations, openAgenda, policyStatement, questionFor, statuses, type DriverState } from '../driver.js';

const caseOf = () => withDerivedInputs(defaultInputs('dubai'));

const settled = (asked: Iterable<string> = []): DriverState => ({ asked: new Set(asked) });

describe('the question driver', () => {
  it('reads its agenda off the platform, not out of a script', () => {
    const agenda = obligations(caseOf());
    expect(agenda.length).toBeGreaterThan(0);
    for (const o of agenda) {
      expect(o.status).toMatch(/^(fail|warn)$/);
      expect(o.id).toMatch(/^(check|electrical|mechanical|financial|pmo|procurement):/);
      expect(o.label.trim()).not.toBe('');
    }
    // Failures lead. A case is only as good as its worst leg.
    const firstWarn = agenda.findIndex((o) => o.status === 'warn');
    const lastFail = agenda.map((o) => o.status).lastIndexOf('fail');
    if (firstWarn >= 0 && lastFail >= 0) expect(lastFail).toBeLessThan(firstWarn);
  });

  it('only claims to move obligations it actually measured', () => {
    /*
     * This asserted that influence could only ever hold `check:` ids, which was true while
     * the panel was unprobed and is deliberately no longer: three of the seven panel
     * obligations on this case move under ordinary cost and price inputs, and leaving them
     * unreachable meant the driver had nothing to offer against them. The claim being
     * guarded is the one that matters - that the driver never names an obligation it did not
     * measure - so it is asserted against the agenda itself rather than against a prefix.
     */
    const inputs = caseOf();
    const agenda = openAgenda(inputs);
    const onAgenda = new Set(agenda.obligations.map((o) => o.id));
    const real = statuses(inputs);
    for (const [path, ids] of agenda.influence) {
      for (const id of ids) {
        expect(onAgenda.has(id), `${id} is not on the agenda`).toBe(true);
        if (id.startsWith('check:')) expect(real.has(id)).toBe(true);
        /* A panel id may only appear for a field whose panel probe actually ran. */
        else expect(agenda.panel.get(path)?.includes(id), `${id} claimed for ${path} unprobed`).toBe(true);
      }
    }
  });

  it('names the obligations nothing on the map can reach, rather than leaving them silent', () => {
    /*
     * Four of the seven panel obligations on a real Dubai case move under NO input: an empty
     * procurement list, no baseline programme, a basis nobody has quoted, a fund with no
     * cashflow history. Finishing a conversation without saying so leaves the reader to read
     * the silence as a pass.
     */
    const agenda = openAgenda(caseOf());
    const onAgenda = new Set(agenda.obligations.map((o) => o.id));
    const reached = new Set([...agenda.influence.values()].flat());
    for (const id of agenda.unreachable) {
      expect(onAgenda.has(id), `${id} is not on the agenda`).toBe(true);
      expect(reached.has(id), `${id} is reachable and should not be listed`).toBe(false);
    }
    /* Every outstanding obligation is either reachable or declared unreachable. No silence. */
    for (const o of agenda.obligations) {
      expect(reached.has(o.id) || agenda.unreachable.includes(o.id), `${o.id} is neither`).toBe(true);
    }
  }, 120_000);

  /*
   * The measurement belongs to the turn, not the question.
   *
   * The first version re-probed every field for every question, which is ~45 minutes of
   * arithmetic for one conversation. This budget is the regression guard: a panel run that
   * crept back into the probe loop would blow it by two orders of magnitude.
   */
  it('measures a whole turn in about a second, not a minute', () => {
    const agenda = openAgenda(caseOf());
    expect(agenda.ms).toBeLessThan(8_000);
    expect(agenda.runs).toBeLessThan(400);
  }, 60_000);

  /*
   * Policy is stated, not interrogated.
   *
   * An earlier version opened by asking all ten criteria one at a time, which is a form with
   * a microphone attached. The defaults are already the owner's policy.
   */
  it('reads the thresholds back in one line instead of asking for them', () => {
    const line = policyStatement(caseOf());
    expect(line).toContain('lockup DSCR');
    expect(line).toContain('ICR');
    /* The invitation has to be there; its wording belongs to the voice. What must not
     * happen is the agent asking for a threshold, which `no threshold offered` holds. */
    expect(line).toMatch(/should move/);
    expect(line.length).toBeLessThan(320);
  });

  /*
   * The first run of this driver offered finance.dscrCovenant as the eighth-best answer to
   * "Minimum DSCR above covenant" — the very bar that check reads — because it sits in
   * `finance` and so passed a section test. A bar is a bar wherever it is filed.
   */
  it('counts a bar as a bar wherever it is filed', () => {
    expect(isThreshold('criteria.minIcr')).toBe(true);
    expect(isThreshold('finance.dscrCovenant')).toBe(true);
    expect(isThreshold('finance.distributionLockup')).toBe(true);
    expect(isThreshold('finance.gearingPct')).toBe(false);
    expect(isThreshold('commercial.priceUsdPerKwMonth')).toBe(false);
  });

  it('leaves every threshold nameable even though it never proposes one', () => {
    // Nameable is the fix for the eighty-six unreachable inputs; not-proposed is the guard.
    for (const f of ASKABLE.filter((x) => isThreshold(x.path))) {
      expect(f.phrases.length).toBeGreaterThan(0);
    }
  });

  /*
   * The Kuwait failure in a new costume, refused.
   *
   * Every criteria field would "settle" a failing cover check, because moving a threshold is
   * the cheapest way to pass a test. If the driver ever offers one as the answer to an
   * obligation, the agent has learned to game its own rubric.
   */
  it('never offers a threshold as the way to settle a failing check', () => {
    const agenda = openAgenda(caseOf());
    for (const path of agenda.influence.keys()) {
      expect(isThreshold(path), `${path} was offered as a way to settle a check`).toBe(false);
    }
    let state = settled();
    for (let i = 0; i < ASKABLE.length + 1; i += 1) {
      const q = nextQuestion(agenda, state);
      if (!q) break;
      expect(isThreshold(q.field.path), `offered ${q.field.path} to settle ${q.settles.join()}`).toBe(false);
      state = { ...state, asked: new Set([...state.asked, q.field.path]) };
    }
  }, 60_000);

  it('asks nothing that would change nothing', () => {
    const inputs = caseOf();
    const agenda = openAgenda(inputs);
    const q = nextQuestion(agenda, settled());
    expect(q).not.toBeNull();
    expect(q!.settles.length).toBeGreaterThan(0);
    const owed = new Set(agenda.obligations.map((o) => o.id));
    for (const id of q!.settles) expect(owed.has(id)).toBe(true);
  }, 60_000);

  /*
   * Invariant 2 of the brief, and the structural answer to the repetition loop.
   *
   * The chosen field leaves the askable set the moment it is asked, whatever the answer was,
   * so the unasked set strictly shrinks every turn. That is what bounds the conversation: not
   * a loop guard, not a prompt, an exhausted set.
   */
  it('never asks the same thing twice, and runs out', () => {
    const agenda = openAgenda(caseOf());
    const seen: string[] = [];
    let state = settled();
    for (let i = 0; i < ASKABLE.length + 1; i += 1) {
      const q = nextQuestion(agenda, state);
      if (!q) break;
      expect(seen, `asked ${q.field.path} twice`).not.toContain(q.field.path);
      seen.push(q.field.path);
      state = { ...state, asked: new Set([...state.asked, q.field.path]) };
    }
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.length).toBeLessThanOrEqual(agenda.influence.size);
  }, 60_000);

  it('does not count one obligation twice because the panel also reports it', () => {
    const agenda = openAgenda(caseOf());
    const labels = agenda.obligations.map((o) => o.label);
    expect(new Set(labels).size, `duplicated: ${labels.filter((l, i) => labels.indexOf(l) !== i).join(', ')}`).toBe(labels.length);
  }, 60_000);

  it('puts the heaviest question first', () => {
    const agenda = openAgenda(caseOf());
    const first = nextQuestion(agenda, settled());
    const second = nextQuestion(agenda, settled([first!.field.path]));
    if (second) expect(first!.weight).toBeGreaterThanOrEqual(second.weight);
  }, 60_000);

  it('stops when the case owes nothing it can ask about', () => {
    const agenda = openAgenda(caseOf());
    const all = new Set(ASKABLE.map((f) => f.path));
    expect(nextQuestion(agenda, { asked: all })).toBeNull();
    expect(nextQuestion({ ...agenda, obligations: [] }, settled())).toBeNull();
  }, 60_000);

  /*
   * The WORDS are the phrasing layer's business and change with the turn; what must hold is
   * that a question is asked, about something nameable, with a reason attached. Pinning the
   * opening words is what made a more human sentence look like a regression.
   */
  it('says what it is asking and why, in a sentence', () => {
    const agenda = openAgenda(caseOf());
    const q = nextQuestion(agenda, settled());
    expect(q!.ask).toContain('?');
    /* The thing being asked about is named, stripped of the article the frame may drop. */
    expect(q!.ask.toLowerCase()).toContain(q!.field.name.replace(/^the /i, '').toLowerCase());
    /* A reason, not a bare prompt: it says what the answer would do. */
    expect(q!.ask.length).toBeGreaterThan(q!.field.name.length + 20);
    expect(q!.ask.length).toBeLessThan(260);
  }, 60_000);

  /*
   * Measured on 29 Dec 2026: answering the questions this driver asked made three of four
   * real cases owe SIX MORE things than they started with. The driver probed each field both
   * ways, knew which way cleared the check, and then asked a bare "what is X?" - so an honest
   * answer had even odds of going the wrong way. These two pin the fix.
   */
  it('names the direction it already measured, rather than asking blind', () => {
    const agenda = openAgenda(caseOf());
    const asks = ASKABLE.map((f) => questionFor(agenda, f)).filter((q): q is NonNullable<typeof q> => Boolean(q));
    expect(asks.length).toBeGreaterThan(0);
    /* Asked by the hint, not by the wording: every field the probe found a direction for
     * must carry that direction and that figure, however the sentence is phrased. */
    const told = asks.filter((q) => {
      const h = agenda.hints.get(q.field.path);
      return h && (h.way === 'lower' || h.way === 'higher') && h.from !== null && h.from !== 0;
    });
    expect(told.length).toBeGreaterThan(0);
    for (const q of told) {
      const hint = agenda.hints.get(q.field.path)!;
      /* Up or down has to reach the reader; which word carries it is the voice's choice. */
      expect(q.ask).toMatch(hint.way === 'higher' ? /\bhigher\b/ : /\blower\b/);
      /* The figure quoted is the one the probe measured from, never a figure re-read later. */
      expect(q.ask).toContain(hint.from!.toLocaleString('en-US'));
    }
  }, 120_000);

  it('offers no field whose best answer would still leave the case worse off', () => {
    const agenda = openAgenda(caseOf());
    /*
     * A hint exists exactly when some probe came out net positive, so every field on the
     * agenda has one. Before harm was counted, a field that cleared three obligations while
     * turning five passing checks into new ones was offered as the answer to the three -
     * and breaking a passing check was invisible, because a passing check is not an
     * obligation and so was never in the probed set at all.
     */
    for (const path of agenda.influence.keys()) {
      expect({ path, hint: agenda.hints.get(path) }).toSatisfy(() => agenda.hints.has(path));
    }
    expect(agenda.hints.size).toBe(agenda.influence.size);
  }, 120_000);
});
