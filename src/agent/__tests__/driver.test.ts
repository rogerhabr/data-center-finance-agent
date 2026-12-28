import { describe, expect, it } from 'vitest';
import { defaultInputs, withDerivedInputs } from '../../engine/defaults.js';
import { ASKABLE } from '../fieldMap.js';
import { isThreshold, nextQuestion, obligations, openAgenda, policyStatement, statuses, type DriverState } from '../driver.js';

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

  it('only claims to move checks it actually measured', () => {
    const inputs = caseOf();
    const agenda = openAgenda(inputs);
    const real = statuses(inputs);
    for (const ids of agenda.influence.values()) {
      for (const id of ids) {
        expect(id.startsWith('check:'), `${id} was never measurable`).toBe(true);
        expect(real.has(id)).toBe(true);
      }
    }
  });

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
    expect(line).toMatch(/Say so if any of those should move/);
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

  it('says what it is asking and why, in a sentence', () => {
    const agenda = openAgenda(caseOf());
    const q = nextQuestion(agenda, settled());
    expect(q!.ask).toMatch(/^What is /);
    expect(q!.ask).toContain('moves');
    expect(q!.ask.length).toBeLessThan(220);
  }, 60_000);
});
