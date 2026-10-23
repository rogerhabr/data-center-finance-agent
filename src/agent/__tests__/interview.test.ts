import { describe, expect, it } from 'vitest';
import { blankInputs, defaultInputs } from '../../engine/defaults.js';
import { captureRateFor } from '../../engine/deployment.js';
import { populateProject } from '../../agents/populate.js';
import {
  DEPENDANTS,
  FIELD_STEPS,
  INTERVIEW,
  horizonNote,
  STEP_LABELS,
  STEP_NAMES,
  abandonInterview,
  answerFor,
  askFor,
  beginInterview,
  captureValue,
  capturedTotal,
  closingLine,
  currentStep,
  idleInterview,
  interviewProgress,
  noteAttempt,
  parseShare,
  previousStep,
  recordAnswer,
  revisitStep,
  stepNamedIn,
  tariffOffer,
  type AskContext,
  type InterviewState,
  type InterviewStep,
} from '../interview.js';
import {
  SETTABLE,
  changeFor,
  emptySession,
  interpret,
  parseSpokenNumber,
  respond,
  settableByKey,
  type Session,
} from '../voice.js';
import { runModel } from '../../engine/model.js';
import { ELECTRICAL_REDUNDANCY, MECHANICAL_REDUNDANCY, REGIONS } from '../../engine/reference.js';
import type { RegionKey } from '../../engine/types.js';

/*
 * The converter and the number parser the product injects, wired up here exactly as
 * `respond` wires them.
 *
 * The interview module deliberately does not import the field registry or the number
 * parser — that is what keeps it and `voice.ts` from importing each other — so the test
 * supplies the same functions the product does rather than stubs. A stub would pass while
 * the real wiring was broken, which is the failure this arrangement is most exposed to.
 */
const convert = (key: string, said: string) => {
  const field = settableByKey(key);
  return field ? changeFor(field, said) : null;
};

const INPUTS = defaultInputs('dubai');

/** A context for a step that has nothing held and no misses yet. */
const freshCtx = (state: InterviewState = beginInterview()): AskContext => ({
  inputs: INPUTS,
  state,
});

const step = (id: string): InterviewStep => INTERVIEW.find((s) => s.id === id)!;

const answer = (id: string, said: string, ctx: AskContext = freshCtx()) =>
  answerFor(step(id), said, convert, parseSpokenNumber, ctx);

describe('the interview script', () => {
  /*
   * Every field the grammar can set has to be reachable, but no longer all by being asked
   * for directly.
   *
   * The liquid and air loads are now written by the split rather than asked as two
   * absolutes, so the old form of this test — every SETTABLE key appears as a step id —
   * would fail on exactly the change it was meant to protect. What it was really guarding
   * is that no dictatable field is unreachable through the interview, and that is what it
   * asserts now: a field is either asked for by name or filled by the split.
   */
  /*
   * Fields whose regional default can stand at the end of the interview.
   *
   * The electrical arrangement is now OFFERED — Rodge says which one he holds and "keep"
   * leaves it — and the mechanical one is written by the populator and never asked. Both
   * can therefore reach the engine as the seeded default, which is only defensible while
   * that default is a real arrangement; the validity test below holds them to that.
   */
  const LEFT_AT_REGIONAL_DEFAULT = ['electricalRedundancy', 'mechanicalRedundancy'];

  it('reaches every field the voice grammar can set', () => {
    const asked = new Set(INTERVIEW.map((s) => s.id));

    /*
     * Which fields the split writes is MEASURED, not listed. The previous form of this
     * test carried `FILLED_BY_SPLIT = ['dlcLoadKw', 'airLoadKw']` as a literal, so it
     * went on passing when the split started writing the two capacities as well — and it
     * would have gone on passing if the split had stopped writing the loads. Driving the
     * step is the only version of this assertion that tracks the code.
     */
    const split = INTERVIEW.find((s) => s.kind === 'split')!;
    let state = beginInterview();
    state = captureValue(state, 'totalItLoadKw', 10_000);
    state = captureValue(state, 'dlcSharePct', 70);
    const out = answerFor(split, 'the rest', convert, parseSpokenNumber, {
      inputs: INPUTS,
      state,
      capturePct: 80,
    });
    expect(out.kind).toBe('change');
    const filledBySplit = out.kind === 'change' ? out.changes.map((c) => c.key) : [];
    expect(filledBySplit).toContain('dlcLoadKw');
    expect(filledBySplit).toContain('airLoadKw');

    /*
     * The third route is the populator, which the split runs on a real case: the rack
     * powers, the losses, the design day and the redundancies arrive through it. Measured
     * by running it, like the split, so a field the populator stops writing is a field this
     * test stops counting.
     */
    // The whole case the populator writes, listed or not, against the blank it starts
    // from — the same measure the voice path applies, so a field it writes without a
    // basis still counts as reachable (and the grid shows it as the estimate it is).
    const result = populateProject({ projectName: 'reach', region: 'dubai', itLoadMw: 10, liquidSharePct: 70 });
    const written = result.inputs;
    const blankCase = blankInputs('dubai');
    // The listed fields count even where the figure happens to equal the blank's, as the
    // mechanical arrangement does; the voice path writes them regardless.
    const populated = new Set<string>(result.fields.map((f) => f.path.split('.')[1]));
    for (const section of ['technical', 'cost', 'commercial', 'energy', 'opex', 'finance', 'criteria'] as const) {
      const a = written[section] as unknown as Record<string, unknown>;
      const b = blankCase[section] as unknown as Record<string, unknown>;
      for (const key of Object.keys(a)) if (a[key] !== b[key]) populated.add(key);
    }
    expect(populated.size).toBeGreaterThan(40);

    for (const field of SETTABLE) {
      const reachable = asked.has(field.key) || filledBySplit.includes(field.key) || populated.has(field.key);
      expect(reachable, field.key).toBe(true);
    }
    expect(asked.has('region')).toBe(true);
    // The electrical side is offered, not asked cold, and the mechanical side is populated.
    expect(INTERVIEW.find((s) => s.id === 'electricalRedundancy')?.kind).toBe('offer');
    expect(INTERVIEW.find((s) => s.id === 'upsEfficiencyPct')?.kind).toBe('offer');
    expect(asked.has('mechanicalRedundancy')).toBe(false);
    expect(populated.has('mechanicalRedundancy')).toBe(true);
    for (const key of LEFT_AT_REGIONAL_DEFAULT) expect(populated.has(key), key).toBe(true);
  });

  /*
   * A field nobody is asked for must already hold a value the engine can use. That is the
   * other half of the declaration above — "not asked" is only defensible while the default
   * is there and valid.
   *
   * Truthiness is not enough: a mistyped arrangement is a non-empty string that indexes to
   * `undefined` in the redundancy table, which is how an unasked field would reach the
   * engine looking populated. So the assertion is membership in the table.
   *
   * The loop covers every region although the seeded value is currently one literal for
   * all of them, and it covers `blankInputs` too, which is the case an empty session
   * starts from and a separate literal. Both routes, because a default that exists in one
   * and not the other is the shape this would fail as.
   */
  it('every field nobody is asked for holds a valid arrangement, by both routes', () => {
    const TABLES: Record<string, Record<string, unknown>> = {
      electricalRedundancy: ELECTRICAL_REDUNDANCY,
      mechanicalRedundancy: MECHANICAL_REDUNDANCY,
    };

    /*
     * The detector, self-tested.
     *
     * Breaking the seeded default to prove this test fires does not work: the arrangement
     * is read at module load by a `runModel` call in this very file, so a bad one crashes
     * collection and no test reports at all — caught, but by the engine rather than here.
     * These two lines are what prove the membership check has teeth, by naming an
     * arrangement that looks like the real ones and is not one.
     */
    expect(Object.keys(ELECTRICAL_REDUNDANCY)).not.toContain('N+3');
    expect(Object.keys(MECHANICAL_REDUNDANCY)).not.toContain('N+3');

    /*
     * The detector, self-tested.
     *
     * Breaking the seeded default to prove this test fires does not work: the arrangement
     * is read at module load by a `runModel` call in this very file, so a bad one crashes
     * collection and no test reports at all — caught, but by the engine rather than here.
     * These two lines are what prove the membership check has teeth, by naming an
     * arrangement that looks like the real ones and is not one.
     */
    expect(Object.keys(ELECTRICAL_REDUNDANCY)).not.toContain('N+3');
    expect(Object.keys(MECHANICAL_REDUNDANCY)).not.toContain('N+3');
    const cases: [string, Record<string, unknown>][] = [
      ...(Object.keys(REGIONS) as RegionKey[]).map(
        (r) =>
          [`defaultInputs(${r})`, defaultInputs(r).technical as unknown as Record<string, unknown>] as [
            string,
            Record<string, unknown>,
          ],
      ),
      ['blankInputs(dubai)', blankInputs('dubai').technical as unknown as Record<string, unknown>],
    ];
    for (const [label, t] of cases) {
      for (const key of LEFT_AT_REGIONAL_DEFAULT) {
        expect(Object.keys(TABLES[key]), `${label}.${key}`).toContain(t[key]);
      }
    }
  });

  /*
   * A step that fills a field must name a real one. A step whose key matched nothing in
   * SETTABLE would convert to null on every answer and loop on that question forever.
   *
   * The capture and split steps are exempt BY DECLARATION, not by accident: they carry a
   * `kind` saying what they do instead, and this asserts that every id which is not a
   * registry field has one. That is what stops a typo in a field id passing as "oh, it
   * must be a special step".
   */
  it('names a real field, or declares why it does not', () => {
    for (const s of INTERVIEW) {
      if (s.id === 'region') continue;
      const kind = s.kind ?? 'field';
      if (kind === 'field' || kind === 'offer') {
        expect(settableByKey(s.id), s.id).toBeDefined();
      } else {
        expect(settableByKey(s.id), `${s.id} is ${kind} but is also a real field`).toBeUndefined();
        expect(['capture', 'split']).toContain(kind);
      }
    }
  });

  it('asks for the region first, because it moves six other things at once', () => {
    expect(INTERVIEW[0].id).toBe('region');
  });

  /*
   * The ordering this change exists for.
   *
   * It used to ask for the liquid load and then the air load, as two independent
   * absolutes. Nobody holds a project that way: you know the total and then you decide the
   * split. Asking for the halves made the person do the arithmetic and left nothing to
   * reconcile them against.
   */
  it('asks for the total, then direct-to-chip, then air, in that order', () => {
    const at = (id: string) => INTERVIEW.findIndex((s) => s.id === id);
    expect(at('totalItLoadKw')).toBeGreaterThan(at('region'));
    expect(at('totalItLoadKw')).toBeLessThan(at('dlcSharePct'));
    expect(at('dlcSharePct')).toBeLessThan(at('airSharePct'));
    expect(at('airSharePct') - at('dlcSharePct')).toBe(1);
  });

  it('never asks for either half of the load on its own', () => {
    const asked = INTERVIEW.map((s) => s.id);
    expect(asked).not.toContain('dlcLoadKw');
    expect(asked).not.toContain('airLoadKw');
  });

  it('asks for the load before the money', () => {
    const at = (id: string) => INTERVIEW.findIndex((s) => s.id === id);
    expect(at('airSharePct')).toBeLessThan(at('priceUsdPerKwMonth'));
    expect(at('airSharePct')).toBeLessThan(at('gearingPct'));
  });

  /*
   * Every step must invite an answer. Most do it with a question mark; the `offer` step
   * does it by naming a figure and saying to speak up — "Power in Dubai, I will use 8.5
   * cents, say a number if you have a better one" is an invitation without being a
   * question, and forcing a "?" onto it would make it ask something it already answered.
   */
  it('gives every step something that invites an answer', () => {
    for (const s of INTERVIEW) {
      const asked = askFor(s, freshCtx());
      // A low floor on purpose. "And tax?" is eight characters and is exactly the register
      // this rewrite was after; the old questions were long and that was the complaint.
      // This guards an empty or truncated question, nothing more.
      expect(asked.trim().length, s.id).toBeGreaterThan(5);
      if ((s.kind ?? 'field') === 'offer') {
        expect(asked, s.id).toMatch(/say a number|keep/i);
      } else {
        expect(asked, s.id).toMatch(/\?/);
      }
    }
  });

  /*
   * The voice, asserted rather than left to taste.
   *
   * The complaint was that Rodge sounded computerish. Two things carried most of it: the
   * questions announced themselves at length, and they never used a contraction. A length
   * ceiling is a crude proxy for register, but it is a real one — the old region question
   * ran to 103 characters listing five markets, and it is 29 now.
   */
  it('keeps the opening questions short enough to sound spoken', () => {
    for (const id of ['region', 'totalItLoadKw', 'horizonYears', 'interestRatePct', 'taxRatePct']) {
      expect(askFor(step(id), freshCtx()).length, id).toBeLessThan(70);
    }
  });

  it('offers a second wording for every step, so a miss is not met with a repeat', () => {
    for (const s of INTERVIEW) {
      const first = askFor(s, freshCtx());
      const second = askFor(s, freshCtx(noteAttempt(beginInterview())));
      expect(second, s.id).not.toBe(first);
    }
  });

  it('offers a way out by the third attempt', () => {
    let state = beginInterview();
    state = noteAttempt(noteAttempt(state));
    expect(askFor(step('region'), freshCtx(state))).toMatch(/skip/i);
  });
});

describe('driving the interview', () => {
  it('asks nothing until it is started', () => {
    expect(currentStep(idleInterview())).toBeNull();
  });

  it('asks the first question when it starts', () => {
    const state = beginInterview();
    expect(state.active).toBe(true);
    expect(currentStep(state)!.id).toBe('region');
  });

  it('moves to the next question only once one is answered', () => {
    let state = beginInterview();
    expect(currentStep(state)!.id).toBe('region');
    state = recordAnswer(state, 'region');
    // The design ambient is asked second, with the site; the load comes after it.
    expect(currentStep(state)!.id).toBe('designDryBulbC');
    state = recordAnswer(state, 'designDryBulbC');
    expect(currentStep(state)!.id).toBe('totalItLoadKw');
  });

  it('counts progress with its denominator, never as a bare percentage', () => {
    let state = beginInterview();
    expect(interviewProgress(state)).toEqual({ done: 0, total: INTERVIEW.length });
    state = recordAnswer(state, 'region');
    expect(interviewProgress(state)).toEqual({ done: 1, total: INTERVIEW.length });
  });

  it('runs through every question and then stops', () => {
    let state = beginInterview();
    const asked: string[] = [];
    for (let i = 0; i < INTERVIEW.length + 3; i += 1) {
      const s = currentStep(state);
      if (!s) break;
      asked.push(s.id);
      state = recordAnswer(state, s.id);
    }
    expect(asked).toEqual(INTERVIEW.map((s) => s.id));
    expect(currentStep(state)).toBeNull();
    expect(state.active).toBe(false);
  });

  it('ignores a repeated answer rather than skipping a question', () => {
    let state = beginInterview();
    state = recordAnswer(state, 'region');
    const again = recordAnswer(state, 'region');
    expect(again.answered).toEqual(['region']);
    expect(currentStep(again)!.id).toBe('designDryBulbC');
  });

  it('can be abandoned, keeping what was already answered', () => {
    let state = beginInterview();
    state = recordAnswer(state, 'region');
    const stopped = abandonInterview(state);
    expect(stopped.active).toBe(false);
    expect(stopped.answered).toEqual(['region']);
    expect(currentStep(stopped)).toBeNull();
  });

  it('clears the miss count when a question is answered', () => {
    // Otherwise a question answered on the third try would hand the NEXT question a
    // rephrase and an offer to skip, for no reason the person could see.
    let state = noteAttempt(noteAttempt(beginInterview()));
    expect(state.attempts).toBe(2);
    state = recordAnswer(state, 'region');
    expect(state.attempts).toBe(0);
  });
});

describe('the total and the split', () => {
  it('holds the total without writing anything to the model', () => {
    const out = answer('totalItLoadKw', '30 megawatts');
    expect(out.kind).toBe('capture');
    if (out.kind !== 'capture') return;
    expect(out.key).toBe('totalItLoadKw');
    expect(out.value).toBe(30_000);
    expect(out.spoken).toContain('30 MW');
  });

  it('refuses a total of nothing rather than holding a zero', () => {
    // A zero total would make every share of it zero, which is the sentinel defect
    // wearing a denominator.
    expect(answer('totalItLoadKw', 'zero').kind).toBe('unclear');
    expect(answer('totalItLoadKw', 'nothing much').kind).toBe('unclear');
  });

  /*
   * A held total, with the capture rate wired the way `respond` wires it.
   *
   * This context used to omit `capturePct`, and the split step read it as `?? 0` — so
   * every test in this section was exercising a hall with no liquid heat whatever share
   * it asked for, and one of them asserted the resulting note as correct behaviour. The
   * context now carries what the product carries.
   */
  const withTotal = (kw: number, dlcSharePct = 70): AskContext => ({
    ...freshCtx(captureValue(captureValue(recordAnswer(beginInterview(), 'region'), 'totalItLoadKw', kw), 'dlcSharePct', dlcSharePct)),
    capturePct: captureRateFor(INPUTS.technical),
  });

  it('holds the direct-to-chip share, as a percentage or as a load against the total', () => {
    const pct = answer('dlcSharePct', '70 percent', withTotal(30_000));
    expect(pct).toMatchObject({ kind: 'capture', key: 'dlcSharePct', value: 70 });
    const load = answer('dlcSharePct', '21 megawatts', withTotal(30_000));
    expect(load).toMatchObject({ kind: 'capture', key: 'dlcSharePct', value: 70 });
    expect((load as { spoken: string }).spoken).toMatch(/21 MW/);
    expect(answer('dlcSharePct', 'none', withTotal(30_000))).toMatchObject({ kind: 'capture', value: 0 });
  });

  it('refuses more direct-to-chip than the total, and says so', () => {
    const out = answer('dlcSharePct', '40 megawatts', withTotal(30_000));
    expect(out.kind).toBe('unclear');
    expect((out as { why?: string }).why).toMatch(/more than the 30 MW/);
  });

  /*
   * The owner's rule for the air answer. Air is the racks that need air, as a share of the
   * total. Exactly the rest covers the hall; more than the rest is spare air delivery for
   * a ramp, bought as fan walls only; less than the rest leaves load on neither path and
   * is asked again rather than written.
   */
  it('reads "the rest" as the remainder of the total', () => {
    const out = answer('airSharePct', 'the rest', withTotal(30_000));
    if (out.kind !== 'change') throw new Error('expected a change');
    const by = Object.fromEntries(out.changes.map((c) => [c.key, c.value as number]));
    expect(by.dlcLoadKw).toBe(21_000);
    expect(by.airLoadKw).toBe(9_000);
    expect(by.liquidCapacityPct + by.airCapacityPct).toBeCloseTo(100, 0);
  });

  it('turns air beyond the air racks into air delivery only, with the loads unchanged', () => {
    const exact = answer('airSharePct', '30 percent', withTotal(30_000));
    const spare = answer('airSharePct', '50 percent', withTotal(30_000));
    if (exact.kind !== 'change' || spare.kind !== 'change') throw new Error('expected changes');
    const e = Object.fromEntries(exact.changes.map((c) => [c.key, c.value as number]));
    const s = Object.fromEntries(spare.changes.map((c) => [c.key, c.value as number]));
    expect(s.dlcLoadKw).toBe(e.dlcLoadKw);
    expect(s.airLoadKw).toBe(e.airLoadKw);
    expect(s.liquidCapacityPct).toBe(e.liquidCapacityPct);
    // Twenty points of the total, on the air side alone, so delivery sums past a hundred.
    expect(s.airCapacityPct - e.airCapacityPct).toBeCloseTo(20, 0);
    expect(s.liquidCapacityPct + s.airCapacityPct).toBeCloseTo(120, 0);
    expect(spare.note).toMatch(/6 MW of air you gave beyond the air racks is fan-wall capacity only/);
    // The IT load is said as the figure; the overlap is spare, never a bigger hall.
    expect(spare.note).toMatch(/The IT load stays at 30 MW\. /);
    expect(spare.note).toMatch(/never more than the IT load/);
    expect(exact.note).not.toMatch(/beyond the air racks/);
  });

  it('refuses air short of the air racks, naming the load left on neither path', () => {
    const out = answer('airSharePct', '10 percent', withTotal(30_000));
    expect(out.kind).toBe('unclear');
    expect((out as { why?: string }).why).toMatch(/leaves 6 MW on neither/);
  });

  it('says the chillers are struck on the IT heat, never the overlap, whenever there is a liquid side', () => {
    const out = answer('airSharePct', 'the rest', withTotal(30_000));
    if (out.kind !== 'change') throw new Error('expected a change');
    expect(out.note).toMatch(/chillers are struck on the 30 MW of IT heat and the electrical rooms/);
    expect(out.note).toMatch(/of the liquid racks' heat still goes to air/);
    expect(out.note).toMatch(/At the 80 percent capture rate/);
  });

  it('splits the held total into both halves, which sum back to it', () => {
    const out = answer('airSharePct', '30 percent', withTotal(30_000));
    expect(out.kind).toBe('change');
    if (out.kind !== 'change') return;
    const by = Object.fromEntries(out.changes.map((c) => [c.key, c.value as number]));
    expect(by.dlcLoadKw).toBe(21_000);
    expect(by.airLoadKw).toBe(9_000);
    expect(by.dlcLoadKw + by.airLoadKw).toBe(30_000);
  });

  it('writes both halves in one answer, in a stable order', () => {
    const out = answer('airSharePct', 'the rest', withTotal(30_000));
    if (out.kind !== 'change') throw new Error('expected a change');
    // The two loads are read back; the cooling capacities ride along quietly, covered by
    // their own tests below.
    expect(out.changes.filter((c) => !c.quiet).map((c) => c.key)).toEqual([
      'dlcLoadKw',
      'airLoadKw',
    ]);
  });

  it('says nothing about a residual or the chillers when there is no liquid side', () => {
    // An all-air hall has no cold plates and no residual, so the caveats would be noise.
    // It still confirms the plant was sized, because it was.
    const out = answer('airSharePct', 'all of it', withTotal(30_000, 0));
    if (out.kind !== 'change') throw new Error('expected a change');
    expect(out.note).toMatch(/built for up to \d+ percent of the IT load on liquid/i);
    // An all-air hall is an air-cooled facility, never a hybrid one.
    expect(out.note).toMatch(/cooling technology to an air-cooled facility/i);
    expect(out.note).not.toMatch(/hybrid/i);
    expect(out.note).not.toMatch(/reject to air|chillers/i);
  });

  /*
   * An unknown capture rate is not a capture rate of zero.
   *
   * `respond` passes `capturePct: undefined` whenever it has no inputs, and the split read
   * that as "none of the liquid heat lands on liquid" — writing 0% liquid capacity and
   * 100% air for a hall the user had just put 70% of on liquid, while the note said the
   * plant had been sized to cover it exactly. The loads still have to land; the capacities
   * must not be invented, and the note must not claim they were.
   */
  it('writes no capacity, and claims none, when the capture rate is unknown', () => {
    const ctx: AskContext = {
      inputs: INPUTS,
      state: captureValue(captureValue(recordAnswer(beginInterview(), 'region'), 'totalItLoadKw', 10_000), 'dlcSharePct', 70),
      capturePct: undefined,
    };
    const out = answer('airSharePct', 'the rest', ctx);
    if (out.kind !== 'change') throw new Error('expected a change');

    // The loads are known from the split alone, so they still land.
    const keys = out.changes.map((c) => c.key);
    expect(keys).toContain('dlcLoadKw');
    expect(keys).toContain('airLoadKw');
    // The capacities are not.
    expect(keys).not.toContain('liquidCapacityPct');
    expect(keys).not.toContain('airCapacityPct');
    expect(out.note).not.toMatch(/built for up to/i);
    expect(out.note).toMatch(/left the cooling plant capacities/i);
  });

  /*
   * The split selects hybrid, because hybrid is the technology priced at that split. A
   * fixed liquid technology would price the air racks the person just described at the
   * liquid figures. Quiet, like the capacities; said once in the note; and at every share,
   * since hybrid at 0% is the air profile and at 100% is DLC's own figures exactly.
   */
  it('sets hybrid only for a split: all air is air-cooled, all liquid is liquid-cooled', () => {
    // Hybrid means air racks and liquid racks together (owner, 2026-10-16).
    const cases = [
      [70, 'the rest', 'hybrid', /cooling technology to hybrid, air and liquid racks together/i],
      [0, 'all of it', 'none', /cooling technology to an air-cooled facility, because every rack is on air/i],
      [100, 'none', 'liquid-dlc', /cooling technology to a liquid-cooled facility, because every rack is on liquid cooling/i],
    ] as const;
    for (const [dlc, said, key, words] of cases) {
      const out = answer('airSharePct', said, withTotal(10_000, dlc));
      if (out.kind !== 'change') throw new Error(`expected a change for "${said}"`);
      const tech = out.changes.find((c) => c.key === 'coolingType');
      expect(tech?.value, said).toBe(key);
      expect(tech?.quiet, said).toBe(true);
      expect(tech?.section, said).toBe('technical');
      expect(out.note, said).toMatch(words);
      // Hybrid is named only where there is one, and never more than once.
      expect((out.note?.match(/hybrid/gi) ?? []).length, said).toBe(key === 'hybrid' ? 1 : 0);
      expect(out.note, said).not.toMatch(/immersion/i);
    }
  });

  /*
   * The mechanical rate reseeds with the split. The case Rodge opens is seeded for the
   * reference hall, and the split has just described a different one; nothing was entered
   * by a person, so the reseed overrides no one. Quiet, the figure said once in the note,
   * and only when the seeder was injected and the capacities were struck — a split with
   * an unknown capture rate reseeds nothing, because it cannot know the heat share.
   */
  it('reseeds the mechanical rate for the hybrid hall the split describes, quietly, and says so once', () => {
    const seeder = (dlcKw: number, airKw: number) => 1000 * (dlcKw + airKw);
    const ctx: AskContext = { ...withTotal(10_000), seedMechanicalRate: seeder };
    const out = answer('airSharePct', 'the rest', ctx);
    if (out.kind !== 'change') throw new Error('expected a change');
    const rate = out.changes.find((c) => c.key === 'mechanicalUsdPerMw');
    expect(rate?.section).toBe('cost');
    expect(rate?.value).toBe(10_000_000);
    expect(rate?.quiet).toBe(true);
    expect(out.note).toMatch(/reseeds to 10\.00 million dollars a megawatt/);
    expect(out.note).toMatch(/change on the cost basis stage/i);
    expect((out.note?.match(/reseeds/g) ?? []).length).toBe(1);
  });

  it('reseeds nothing when no seeder was injected, or when the capture rate is unknown', () => {
    const plain = answer('airSharePct', 'the rest', withTotal(10_000));
    if (plain.kind !== 'change') throw new Error('expected a change');
    expect(plain.changes.map((c) => c.key)).not.toContain('mechanicalUsdPerMw');
    expect(plain.note).not.toMatch(/reseeds/);

    const unknown: AskContext = {
      inputs: INPUTS,
      state: captureValue(captureValue(recordAnswer(beginInterview(), 'region'), 'totalItLoadKw', 10_000), 'dlcSharePct', 70),
      capturePct: undefined,
      seedMechanicalRate: () => 2_000_000,
    };
    const out = answer('airSharePct', 'the rest', unknown);
    if (out.kind !== 'change') throw new Error('expected a change');
    expect(out.changes.map((c) => c.key)).not.toContain('mechanicalUsdPerMw');
  });

  it('writes no rate the seeder could not derive', () => {
    for (const bad of [null, 0, -5, Number.NaN]) {
      const ctx: AskContext = { ...withTotal(10_000), seedMechanicalRate: () => bad };
      const out = answer('airSharePct', 'the rest', ctx);
      if (out.kind !== 'change') throw new Error('expected a change');
      expect(out.changes.map((c) => c.key), String(bad)).not.toContain('mechanicalUsdPerMw');
      expect(out.note, String(bad)).not.toMatch(/reseeds/);
    }
  });

  /*
   * The autonomous first run: with region, total and split known, the populator fills
   * the rest. Injected like the seeder, applied BEFORE the split's own changes so the
   * figures the person actually said stand, and reported in words rather than digits.
   */
  it('fills the rest of the case from the populator at the split, before its own figures', () => {
    const ctx: AskContext = {
      ...withTotal(10_000),
      populate: () => ({
        changes: [
          { section: 'cost', key: 'shellUsdPerMw', value: 1, spoken: 'shell', quiet: true },
          { section: 'technical', key: 'dlcLoadKw', value: 999, spoken: 'a populator load', quiet: true },
        ],
        written: 33,
        estimates: 18,
      }),
      documentsLine: () => 'To replace the estimates I would need the tariff schedule.',
    };
    const out = answer('airSharePct', 'the rest', ctx);
    if (out.kind !== 'change') throw new Error('expected a change');
    const keys = out.changes.map((c) => c.key);
    expect(keys[0]).toBe('shellUsdPerMw');
    // The split's own load comes after the populator's, so it is the one that stands.
    expect(keys.lastIndexOf('dlcLoadKw')).toBeGreaterThan(keys.indexOf('dlcLoadKw'));
    expect(out.changes.filter((c) => c.key === 'dlcLoadKw').at(-1)?.value).toBe(7000);
    expect(out.note).toMatch(/thirty-three fields, eighteen of them estimates/);
    expect(out.note).toMatch(/tariff schedule/);
    expect(out.note).not.toMatch(/\b33\b|\b18\b/);
  });

  it('does not run the populator when the capture rate is unknown, and says nothing about it', () => {
    let ran = 0;
    const ctx: AskContext = {
      inputs: INPUTS,
      state: captureValue(captureValue(recordAnswer(beginInterview(), 'region'), 'totalItLoadKw', 10_000), 'dlcSharePct', 70),
      capturePct: undefined,
      populate: () => { ran += 1; return { changes: [], written: 0, estimates: 0 }; },
    };
    const out = answer('airSharePct', 'the rest', ctx);
    if (out.kind !== 'change') throw new Error('expected a change');
    expect(ran).toBe(0);
    expect(out.note).not.toMatch(/filled the rest/);
  });

  it('names the documents still to provide when it closes', () => {
    expect(closingLine(INPUTS, 'To replace the estimates I would need the lender term sheet.')).toMatch(/lender term sheet/);
    expect(closingLine(INPUTS, null)).not.toMatch(/would need/);
    expect(closingLine(INPUTS, null)).toMatch(/labelled as estimates/);
  });

  it('quotes the total back in the split question, so it need not be repeated', () => {
    expect(askFor(step('airSharePct'), withTotal(30_000))).toContain('30 MW');
    expect(askFor(step('airSharePct'), withTotal(30_000))).toContain('The rest is 30 percent');
    expect(askFor(step('dlcSharePct'), withTotal(30_000))).toContain('30 MW');
  });

  /*
   * No total, no denominator.
   *
   * If the total was skipped, a share of it is not a quantity. Rather than invent one,
   * the step falls back to reading the answer as the liquid load outright — which is what
   * the question used to ask for, so nothing is lost.
   */
  it('takes both loads outright when the total was skipped', () => {
    const noTotal = freshCtx(recordAnswer(beginInterview(), 'region'));
    expect(capturedTotal(noTotal.state)).toBeNull();
    // A share of nothing is not a quantity, so the direct-to-chip answer must be a load.
    expect(answer('dlcSharePct', '70 percent', noTotal).kind).toBe('unclear');
    const held = answer('dlcSharePct', '21 megawatts', noTotal);
    expect(held).toMatchObject({ kind: 'capture', key: 'dlcLoadKw', value: 21_000 });
    const withDlc = freshCtx(captureValue(recordAnswer(beginInterview(), 'region'), 'dlcLoadKw', 21_000));
    const out = answer('airSharePct', '9 megawatts', withDlc);
    expect(out.kind).toBe('change');
    if (out.kind !== 'change') return;
    const by = Object.fromEntries(out.changes.map((c) => [c.key, c.value as number]));
    expect(by.dlcLoadKw).toBe(21_000);
    expect(by.airLoadKw).toBe(9_000);
    expect(answer('airSharePct', '30 percent', withDlc).kind).toBe('unclear');
  });
});

describe('reading a share', () => {
  const share = (said: string) => parseShare(said, parseSpokenNumber);

  it('reads the forms people actually say', () => {
    expect(share('70 percent')).toBe(70);
    expect(share('70')).toBe(70);
    expect(share('seventy percent')).toBe(70);
    expect(share('70/30')).toBe(70);
    expect(share('70 30')).toBe(70);
    expect(share('70 to 30')).toBe(70);
    expect(share('half')).toBe(50);
    expect(share('all of it')).toBe(100);
    expect(share('all liquid')).toBe(100);
    expect(share('a hundred percent')).toBe(100);
    expect(share('none')).toBe(0);
    expect(share('all air')).toBe(0);
  });

  /*
   * A split said in WORDS is refused, and that is the safe answer rather than the clever
   * one.
   *
   * `parseSpokenNumber` sums the number words it finds, so "seventy thirty" comes back as
   * 100 — which here means every rack on liquid and an air plant of nothing. A figure
   * nobody chose. Rather than guess which of 70 and 30 was meant, a bare 100 that the
   * words do not actually claim is refused and the reword asks for one percentage.
   *
   * This costs nothing in practice: speech recognition transcribes spoken numbers as
   * digits, so a dictated split arrives as "70 30" and is read above.
   */
  it('refuses a hundred that was reached by addition rather than said', () => {
    expect(share('seventy thirty')).toBeNull();
    expect(share('sixty forty')).toBeNull();
    // But a hundred that was actually said is taken.
    expect(share('one hundred percent')).toBe(100);
    expect(share('100')).toBe(100);
  });

  it('takes the liquid side first in a split, which is the order it was asked in', () => {
    expect(share('80/20')).toBe(80);
    expect(share('20/80')).toBe(20);
  });

  it('refuses a share outside nought to a hundred', () => {
    expect(share('120')).toBeNull();
    expect(share('250 percent')).toBeNull();
  });

  /*
   * Two limitations, recorded with their examples rather than left to be discovered.
   *
   * A pair that is not a split of a hundred falls through to the single-number read, so
   * "30 90" gives 30. And `parseSpokenNumber` drops a minus sign, so "-5" gives 5 rather
   * than being refused as negative.
   *
   * Both are loose reads of input nobody is likely to give to this question, and both are
   * visible the moment they happen: the share is applied to the total immediately and both
   * halves are read back in the same breath. Guarding them would mean a parser rule
   * invented here rather than in the one place that already decides what a spoken number
   * means, which is the duplication this module is arranged to avoid.
   */
  it('known limitations: a non-split pair, and a dropped minus sign', () => {
    expect(share('30 90')).toBe(30);
    expect(share('-5')).toBe(5);
  });

  it('refuses a share with no number in it', () => {
    for (const said of ['er', 'mmm', '', 'mostly']) expect(share(said), said).toBeNull();
  });
});

describe('the tariff Rodge already has', () => {
  it('names the market and the figure it will use', () => {
    const offer = tariffOffer(INPUTS);
    expect(offer).not.toBeNull();
    expect(offer!.region).toBe('Dubai');
    expect(offer!.usdPerKwh).toBeGreaterThan(0);
    const asked = askFor(step('tariffUsdPerKwh'), freshCtx());
    expect(asked).toContain('Dubai');
    expect(asked).toContain(offer!.cents);
  });

  /*
   * The honesty requirement, and the reason this is not simply "pull the tariff".
   *
   * Every figure in that column is `basis: 'estimated'` and unverified, and the regulator
   * sites that would settle them are refused by this sandbox's egress policy. A figure
   * announced as a DEWA rate that nobody has read off DEWA is the unfalsifiable-looking
   * citation this repository's rules forbid, so the offer has to say whose estimate it is
   * in the same breath as the number.
   */
  it('says it is an estimate and not a published rate', () => {
    const asked = askFor(step('tariffUsdPerKwh'), freshCtx());
    expect(asked).toMatch(/estimate/i);
    expect(asked).toMatch(/not a rate I have read|not a published/i);
  });

  it('asks outright when no region is set yet', () => {
    const asked = askFor(step('tariffUsdPerKwh'), { inputs: null, state: beginInterview() });
    expect(asked).toMatch(/kilowatt hour/i);
    expect(asked).not.toMatch(/estimate/i);
  });

  it('accepts the offer when it is accepted, and writes nothing', () => {
    for (const said of ['keep', 'that is fine', 'ok', 'go with that']) {
      const out = answer('tariffUsdPerKwh', said, freshCtx());
      expect(out.kind, said).toBe('accept');
    }
  });

  it('still takes a number over the offer', () => {
    const out = answer('tariffUsdPerKwh', '12 cents', freshCtx());
    expect(out.kind).toBe('change');
  });

  /*
   * "Not sure" contains "sure", which is an acceptance word. Without the decline guard
   * running first, declining the tariff would have been read as accepting it — a value
   * recorded as chosen by somebody who said they did not know.
   */
  it('reads a decline as a decline even when it contains an acceptance word', () => {
    expect(answer('tariffUsdPerKwh', 'not sure').kind).toBe('skip');
    expect(answer('tariffUsdPerKwh', 'no idea').kind).toBe('skip');
  });
});

describe('understanding an answer', () => {
  /** The changes, when some were heard. Throws loudly rather than returning undefined. */
  const changed = (id: string, said: string, ctx: AskContext = freshCtx()) => {
    const out = answer(id, said, ctx);
    if (out.kind !== 'change') throw new Error(`expected a change for "${said}", got ${out.kind}`);
    return out.changes[0];
  };

  it('takes a region by name', () => {
    const change = changed('region', 'Frankfurt');
    expect(change.key).toBe('region');
    expect(change.value).toBe('frankfurt');
    expect(change.spoken).toContain('Frankfurt');
  });

  it('prefers the longest matching region name', () => {
    expect(changed('region', 'Abu Dhabi').value).toBe('abu-dhabi');
  });

  it('reads a load in megawatts and holds it in kilowatts', () => {
    const out = answer('totalItLoadKw', '48 megawatts');
    if (out.kind !== 'capture') throw new Error('expected a capture');
    expect(out.value).toBe(48_000);
  });

  it('reads a load given in kilowatts as kilowatts', () => {
    const out = answer('totalItLoadKw', '48000 kilowatts');
    if (out.kind !== 'capture') throw new Error('expected a capture');
    expect(out.value).toBe(48_000);
  });

  it('reads a plain number for a year count', () => {
    expect(changed('horizonYears', '20 years').value).toBe(20);
  });

  /*
   * The sentinel rule, in the one place an interview could reintroduce it.
   *
   * An answer with no number in it must not be recorded, because recording it would store
   * a zero and move on — and a zero tariff is free electricity, which is the exact defect
   * the whole nullability change in this repository was made to kill. Rodge has to ask
   * again instead.
   */
  it('asks again when nothing usable was said, rather than storing anything', () => {
    for (const said of ['er', 'mmm', '', 'go on then']) {
      expect(answer('priceUsdPerKwMonth', said).kind, said).toBe('unclear');
    }
  });

  /*
   * A limitation, written down rather than papered over.
   *
   * `parseSpokenNumber` reads a word-number anywhere in the sentence, so a reply that
   * happens to contain one is read as that number: "the one on the left" gives 1. The
   * decline guard catches the evasions people actually say, and nothing here can catch an
   * incidental number inside a genuine attempt at an answer.
   *
   * What makes this acceptable is that the value is written into the field and read back
   * in the transcript, both visible, so a wrong figure is seen rather than silently
   * carried. This test exists so the limitation is a recorded fact with a failing example
   * attached, not a surprise for whoever meets it first.
   */
  it('known limitation: an incidental number word inside a sentence is read as a number', () => {
    const out = answer('priceUsdPerKwMonth', 'the one on the left');
    expect(out.kind).toBe('change');
    if (out.kind === 'change') expect(out.changes.find((c) => c.key === 'priceUsdPerKwMonth')?.value).toBe(1);
  });

  it('takes the price as a lease rate, and writes the pricing basis with it', () => {
    const out = answer('priceUsdPerKwMonth', 'one hundred and sixty five dollars');
    if (out.kind !== 'change') throw new Error('expected a change');
    const by = Object.fromEntries(out.changes.map((c) => [c.key, c.value]));
    expect(by.pricingMode).toBe('price');
    expect(by.priceUsdPerKwMonth).toBe(165);
    expect(by.targetYieldOnCostPct).toBeUndefined();
  });

  it('takes the price as a yield on cost when a percentage or the term is said', () => {
    for (const said of ['twelve percent', '12%', 'a yield on cost of twelve', 'YoC 12']) {
      const out = answer('priceUsdPerKwMonth', said);
      if (out.kind !== 'change') throw new Error(`expected a change for "${said}"`);
      const by = Object.fromEntries(out.changes.map((c) => [c.key, c.value]));
      expect(by.pricingMode, said).toBe('yield');
      expect(by.targetYieldOnCostPct, said).toBe(12);
      expect(by.priceUsdPerKwMonth, said).toBeUndefined();
    }
    // A yield of a hundred percent or more is not a yield anyone agrees; asked again.
    expect(answer('priceUsdPerKwMonth', '150 percent').kind).toBe('unclear');
  });

  it('asks for the price formally, in either form', () => {
    const ask = step('priceUsdPerKwMonth').ask;
    expect(typeof ask === 'string' ? ask : '').toBe('What is the lease rate, in US dollars per kW per month? Or give the target yield on cost, as a percentage.');
  });

  it('asks the city without listing the cities, and lists them only when asked', () => {
    const region = step('region');
    const first = askFor(region, freshCtx());
    expect(first).toBe('In which city is the data centre built?');
    const second = askFor(region, freshCtx(noteAttempt(beginInterview())));
    // No city is volunteered in either wording.
    for (const label of Object.values(REGIONS).map((r) => r.label)) {
      expect(first).not.toContain(label);
      expect(second).not.toContain(label);
    }
    const asked = answer('region', 'which cities do you know?');
    expect(asked.kind).toBe('unclear');
    if (asked.kind === 'unclear') {
      expect(asked.why).toMatch(/^The cities I know are /);
      for (const label of Object.values(REGIONS).map((r) => r.label)) expect(asked.why).toContain(label);
    }
  });

  it('asks the design ambient second, plainly, and writes a figure given in degrees', () => {
    expect(INTERVIEW[1].id).toBe('designDryBulbC');
    const ask = askFor(step('designDryBulbC'), freshCtx());
    expect(ask).toBe('What is the maximum ambient temperature the cooling is designed for, in degrees Celsius?');
    // No figure is volunteered, in either wording.
    expect(ask).not.toMatch(/\d/);
    expect(askFor(step('designDryBulbC'), freshCtx(noteAttempt(beginInterview())))).not.toMatch(/\d/);
    const out = answer('designDryBulbC', 'forty six degrees');
    if (out.kind !== 'change') throw new Error('expected a change');
    expect(out.changes[0]).toMatchObject({ section: 'technical', key: 'designDryBulbC', value: 46 });
  });

  it('says what the horizon means once it is given: construction included, IDC from the build', () => {
    const out = answer('horizonYears', 'twenty five', freshCtx());
    if (out.kind !== 'change') throw new Error('expected a change');
    expect(out.changes[0].value).toBe(25);
    expect(out.note).toBe(horizonNote(25, freshCtx().inputs));
    const i = defaultInputs('dubai');
    expect(horizonNote(25, i)).toBe(
      'The horizon includes construction, because it is counted from contract closing. With a 22-month build, that is about 23 years of operation. Interest during construction depends on the construction period, not the horizon.',
    );
  });

  it('never says "nought": every question and retry says zero', () => {
    for (const s of INTERVIEW) {
      for (const text of [typeof s.ask === 'string' ? s.ask : '', s.retry ?? '']) expect(text, s.id).not.toMatch(/\bnought\b/i);
    }
  });

  it('treats declining as declining, and never as a number', () => {
    for (const said of [
      'skip that one',
      'skip',
      'pass',
      'I do not know',
      "don't know",
      'not sure',
      'leave it for now',
      'whatever you think',
      'move on',
    ]) {
      expect(answer('priceUsdPerKwMonth', said).kind, said).toBe('skip');
    }
  });

  it('does not take a decline as a region either', () => {
    expect(answer('region', 'skip that').kind).toBe('skip');
  });

  it('asks again for a region it does not know', () => {
    expect(answer('region', 'Milton Keynes').kind).toBe('unclear');
  });

  it('reads the answer back with its units, so a mishearing is audible', () => {
    const change = changed('gearingPct', '60 percent');
    // In words rather than in the term — see 'the debt share, asked in plain words'.
    expect(change.spoken).toContain('funded by debt');
    expect(change.spoken).toContain('60');
  });
});

describe('finishing', () => {
  it('names the market it built, and claims no figure it has not seen', () => {
    const inputs = defaultInputs('dubai');
    const line = closingLine(inputs);
    expect(line).toContain('Dubai');
    // The case is read back: the load, its split and the electrical side, which are the
    // person's own figures and the arrangement names.
    expect(line).toContain(`${inputs.technical.itLoadMw} MW of IT`);
    expect(line).toContain(`${inputs.technical.electricalRedundancy} electrical`);
    // No other digit: this module computes nothing, and a closing line that quoted a return
    // would be quoting a number it never had. The read-back figures are struck out first.
    const struck = line
      .replace(/[\d.,]+ (?:MW|kW)/g, '')
      .replace(inputs.technical.electricalRedundancy, '')
      .replace(inputs.technical.mechanicalRedundancy, '');
    expect(struck).not.toMatch(/\d/);
    // And an empty case reads back no load at all rather than a load of nought.
    expect(closingLine(blankInputs())).not.toMatch(/of IT/);
  });

  it('reads an overlap back as spare air against the IT load, not as a bigger hall', () => {
    const inputs = defaultInputs('dubai');
    inputs.technical.itLoadMw = 10;
    inputs.technical.liquidCapacityPct = 70;
    inputs.technical.airCapacityPct = 70;
    const line = closingLine(inputs);
    expect(line).toContain('The IT load is 10 MW; air delivery is built 4 MW beyond the air heat, as spare fan walls for the ramp only');
    expect(line).not.toMatch(/14 MW|140/);
  });

  /*
   * The caller holds `ModelInputs | null` and used to pass `{} as ModelInputs` when it was
   * null — a cast that reads as a value and throws on the first property access. The
   * closing line is the one place that was reached with it.
   */
  it('does not throw when it has no inputs at all', () => {
    expect(() => closingLine(null)).not.toThrow();
    expect(closingLine(null)).toMatch(/the market you gave me/);
  });
});

/*
 * The wiring, not the pieces.
 *
 * Every test above drives the interview module directly. This drives it the way the
 * product does — through `interpret` and `respond` — because that is the seam where a
 * mutation survives twenty passing unit tests: a step that is never routed, an answer
 * read as a question, an apply that never reaches the model.
 */
describe('the interview through the conversation', () => {
  const inputs = defaultInputs('dubai');
  const results = runModel(inputs);
  const at = new Date('2026-10-13T00:00:00Z');

  const say = (session: Session, text: string) =>
    respond(session, interpret(text), results, at, inputs);

  const opening = askFor(INTERVIEW[0], { inputs, state: beginInterview() });

  it('starts on a spoken request to build something', () => {
    for (const asked of [
      'build me a model',
      'build a case',
      'start a new project',
      'walk me through it',
      'help me build a model',
    ]) {
      const out = respond(emptySession(), interpret(asked), results, at, inputs);
      expect(out.session.interview.active, asked).toBe(true);
      expect(out.say, asked).toContain(opening);
    }
  });

  it('does not start on an ordinary question', () => {
    const out = say(emptySession(), 'what is the capex');
    expect(out.session.interview.active).toBe(false);
  });

  it('takes a bare answer that the ordinary grammar would discard', () => {
    let out = say(emptySession(), 'build me a model');
    out = say(out.session, 'Frankfurt');
    expect(out.apply).not.toBeNull();
    expect(out.apply!).toHaveLength(1);
    expect(out.apply![0].key).toBe('region');
    expect(out.apply![0].value).toBe('frankfurt');
    // And it has moved on to the next question rather than repeating itself.
    expect(out.say).toContain('ambient temperature');
  });

  it('reads each answer back as it asks the next question', () => {
    let out = say(emptySession(), 'build me a model');
    out = say(out.session, 'Frankfurt');
    expect(out.say).toContain('Frankfurt');
    out = say(out.session, 'skip');
    out = say(out.session, '48 megawatts');
    expect(out.say).toMatch(/48/);
  });

  /*
   * The whole point of the reorder, through the product's own seam.
   *
   * A total and a share, two utterances, and both halves of the load land in the model —
   * which is the mutation-prone part: the split emits two changes and `apply` had to
   * become a list to carry them. A single-change apply would drop the air side silently.
   */
  it('turns a total and a share into both halves of the load', () => {
    let out = say(emptySession(), 'build me a model');
    out = say(out.session, 'Frankfurt');
    out = say(out.session, 'skip');
    out = say(out.session, '30 megawatts');
    expect(out.apply).toBeNull(); // held, not written
    out = say(out.session, '70 percent');
    expect(out.apply).toBeNull(); // the direct-to-chip share is held too
    expect(out.say).toMatch(/70 percent on liquid cooling, 21 MW\. And how much of the 30 MW is air-cooled\? The rest is 30 percent/);
    out = say(out.session, 'the rest');
    expect(out.apply).not.toBeNull();
    const by = Object.fromEntries(out.apply!.map((c) => [c.key, c.value as number]));
    expect(by.dlcLoadKw).toBe(21_000);
    expect(by.airLoadKw).toBe(9_000);
    expect(out.say).toMatch(/chillers are struck on/i);
  });

  it('asks again, reworded, and applies nothing when it hears no figure', () => {
    let out = say(emptySession(), 'build me a model');
    out = say(out.session, 'Frankfurt');
    out = say(out.session, 'skip');
    const before = out.session.interview.answered.length;
    const firstAsk = out.say;
    out = say(out.session, 'mmm');
    expect(out.apply).toBeNull();
    expect(out.session.interview.answered.length).toBe(before);
    expect(out.session.interview.attempts).toBe(1);
    // Reworded, not repeated. The repeat is what the stalling complaint was.
    expect(out.say).not.toBe(firstAsk);
    expect(out.say).toMatch(/missed that/i);
  });

  it('offers a way out after three misses instead of asking forever', () => {
    let out = say(emptySession(), 'build me a model');
    out = say(out.session, 'Frankfurt');
    out = say(out.session, 'skip');
    for (let i = 0; i < 3; i += 1) out = say(out.session, 'mmm');
    expect(out.session.interview.attempts).toBe(3);
    expect(out.say).toMatch(/skip/i);
  });

  it('moves on without applying anything when a question is declined', () => {
    let out = say(emptySession(), 'build me a model');
    out = say(out.session, 'skip');
    expect(out.apply).toBeNull();
    expect(out.session.interview.answered).toEqual(['region']);
    expect(out.say).toContain('ambient temperature');
  });

  it('can be stopped, and keeps what was already given', () => {
    let out = say(emptySession(), 'build me a model');
    out = say(out.session, 'Frankfurt');
    out = say(out.session, 'no');
    expect(out.session.interview.active).toBe(false);
    expect(out.session.interview.answered).toEqual(['region']);
  });

  it('runs to the end and then closes, rather than asking forever', () => {
    let out = say(emptySession(), 'build me a model');
    for (let i = 0; i < INTERVIEW.length; i += 1) out = say(out.session, 'skip');
    expect(out.session.interview.active).toBe(false);
    expect(out.say).toMatch(/that is me done/i);
    // And the ordinary grammar is reachable again.
    const after = say(out.session, 'what is the capex');
    expect(after.session.interview.active).toBe(false);
  });

  it('writes both sides of every turn down', () => {
    let out = say(emptySession(), 'build me a model');
    out = say(out.session, 'Frankfurt');
    const who = out.session.turns.map((t) => t.who);
    expect(who).toEqual(['you', 'rodge', 'you', 'rodge']);
  });
});

/* A step list is only useful if the product's own filter agrees with it. */
describe('FIELD_STEPS', () => {
  it('holds exactly the steps that write one named field', () => {
    for (const s of FIELD_STEPS) {
      expect(['field', 'offer']).toContain(s.kind ?? 'field');
    }
    expect(FIELD_STEPS.map((s) => s.id)).not.toContain('totalItLoadKw');
    expect(FIELD_STEPS.map((s) => s.id)).not.toContain('dlcSharePct');
    expect(FIELD_STEPS.map((s) => s.id)).not.toContain('airSharePct');
  });
});

/*
 * The split sets cooling capacities that cover the heats it just created.
 *
 * Found by driving the whole interview end to end for a 10 MW Abu Dhabi hall at 70%
 * liquid: it inherited the reference case's 64/36 capacities, which are exact coverage for
 * the REFERENCE case's load split and not for that one, and the result failed
 * `cooling-capacity-vs-deployed` by 800 kW on the air path. A case Rodge had just built,
 * failing Rodge's own engine.
 */
describe('the split covers its own cooling duty', () => {
  const withTotalAndCapture = (kw: number, capturePct: number): AskContext => ({
    inputs: INPUTS,
    state: captureValue(captureValue(recordAnswer(beginInterview(), 'region'), 'totalItLoadKw', kw), 'dlcSharePct', 70),
    capturePct,
  });

  it('writes capacities that exactly cover the heats, and no overlap', () => {
    const out = answerFor(
      step('airSharePct'),
      'the rest',
      convert,
      parseSpokenNumber,
      withTotalAndCapture(10_000, 80),
    );
    if (out.kind !== 'change') throw new Error('expected a change');
    const by = Object.fromEntries(out.changes.map((c) => [c.key, c.value as number]));
    // 7,000 kW of liquid racks at 80% capture: 5,600 to the loop, 1,400 residual + 3,000
    // air racks = 4,400 to air. 56/44 of the 10,000 drawn.
    expect(by.dlcLoadKw).toBe(7_000);
    expect(by.airLoadKw).toBe(3_000);
    expect(by.liquidCapacityPct).toBeCloseTo(56, 1);
    expect(by.airCapacityPct).toBeCloseTo(44, 1);
    // Exact coverage: the two sum to the hall and buy no ramp headroom, which is a real
    // choice about a deployment and not Rodge's to invent.
    expect(by.liquidCapacityPct + by.airCapacityPct).toBeCloseTo(100, 1);
  });

  it('covers the duty at a different capture rate without being told twice', () => {
    const out = answerFor(
      step('airSharePct'),
      '30 percent',
      convert,
      parseSpokenNumber,
      withTotalAndCapture(10_000, 95),
    );
    if (out.kind !== 'change') throw new Error('expected a change');
    const by = Object.fromEntries(out.changes.map((c) => [c.key, c.value as number]));
    // Immersion captures more, so less is left on air: 6,650 / 3,350.
    expect(by.liquidCapacityPct).toBeCloseTo(66.5, 1);
    expect(by.airCapacityPct).toBeCloseTo(33.5, 1);
  });

  /*
   * The capacities are DERIVED from the split, not heard, so reciting them as the person's
   * own figures both misattributes them and buries the two that matter under four clauses.
   * The read-back exists to make a misheard number audible, and that argument only applies
   * to numbers somebody actually said.
   */
  it('does not recite the derived capacities as figures the person gave', () => {
    const out = answerFor(
      step('airSharePct'),
      'the rest',
      convert,
      parseSpokenNumber,
      withTotalAndCapture(10_000, 80),
    );
    if (out.kind !== 'change') throw new Error('expected a change');
    const quiet = out.changes.filter((c) => c.quiet).map((c) => c.key);
    // The technology is a consequence of the split too, written quietly and said once.
    expect(quiet).toEqual(['coolingType', 'liquidCapacityPct', 'airCapacityPct']);
    const spokenAloud = out.changes.filter((c) => !c.quiet).map((c) => c.key);
    expect(spokenAloud).toEqual(['dlcLoadKw', 'airLoadKw']);
    // And the plant is still mentioned, once, in prose.
    expect(out.note).toMatch(/built for up to 70 percent of the IT load on liquid and up to 30 percent on air/i);
  });

  it('still covers the heats when both loads were given outright with no total', () => {
    const noTotal: AskContext = {
      inputs: INPUTS,
      state: captureValue(recordAnswer(beginInterview(), 'region'), 'dlcLoadKw', 7_000),
      capturePct: 80,
    };
    const out = answerFor(step('airSharePct'), '3 megawatts', convert, parseSpokenNumber, noTotal);
    if (out.kind !== 'change') throw new Error('expected a change');
    const by = Object.fromEntries(out.changes.map((c) => [c.key, c.value as number]));
    expect(by.dlcLoadKw).toBe(7_000);
    expect(by.airLoadKw).toBe(3_000);
    expect(by.liquidCapacityPct).toBeCloseTo(56, 1);
    expect(by.airCapacityPct).toBeCloseTo(44, 1);
  });
});

/*
 * Rodge asks for the debt share in words, not in the term.
 *
 * "Gearing" is the right word and the wrong opening: somebody who knows it loses nothing
 * by being asked plainly, and somebody who does not was being asked for a number against
 * a word they would have to look up. It survives in the reword and in the phrase list, so
 * a person who thinks in the term still meets it and can still dictate with it.
 */
describe('the debt share, asked in plain words', () => {
  it('asks without using the term', () => {
    const asked = askFor(step('gearingPct'), freshCtx());
    expect(asked).toMatch(/fund with debt/i);
    expect(asked).not.toMatch(/gearing/i);
  });

  it('names the term on the second pass, for whoever thinks in it', () => {
    const reworded = askFor(step('gearingPct'), freshCtx(noteAttempt(beginInterview())));
    expect(reworded).toMatch(/gearing|loan to cost/i);
  });

  it('reads the answer back in words rather than as the term', () => {
    const out = answerFor(step('gearingPct'), '65 percent', convert, parseSpokenNumber, freshCtx());
    if (out.kind !== 'change') throw new Error('expected a change');
    expect(out.changes[0].spoken).toMatch(/share of the cost funded by debt/i);
    expect(out.changes[0].spoken).toContain('65');
    expect(out.changes[0].spoken).not.toMatch(/gearing/i);
  });

  it('still takes the term, and the plain phrasings, when dictated', () => {
    for (const phrase of [
      'set the gearing to 60 percent',
      'set the debt share to 60 percent',
      'set the share funded by debt to 60 percent',
      'set the loan to cost to 60 percent',
    ]) {
      const heard = interpret(phrase);
      expect(heard.kind, phrase).toBe('instruction');
      if (heard.kind === 'instruction') expect(heard.change.key, phrase).toBe('gearingPct');
    }
  });
});

/*
 * Going back to a question.
 *
 * Roger: "when there is a wrong entry I am not able to ask Rodge to correct it." A
 * re-opened question leaves the answered list with the questions that depended on it, is
 * asked again, and once answered the script's own order resumes where it was.
 */
describe('going back to a question', () => {
  const answeredThrough = (id: string): InterviewState => {
    let state = beginInterview();
    for (const s of INTERVIEW) {
      state = recordAnswer(state, s.id);
      if (s.id === id) break;
    }
    return state;
  };

  it('re-opens the question named, and the interview returns to it', () => {
    const state = revisitStep(answeredThrough('gearingPct'), 'horizonYears');
    expect(currentStep(state)!.id).toBe('horizonYears');
    expect(state.answered).not.toContain('horizonYears');
    expect(state.attempts).toBe(0);
  });

  it('resumes where it was once the re-opened question is answered again', () => {
    let state = revisitStep(answeredThrough('gearingPct'), 'horizonYears');
    state = recordAnswer(state, 'horizonYears');
    expect(currentStep(state)!.id).toBe('interestRatePct');
  });

  it('re-opens the two shares with the total, and the air share with the direct-to-chip share', () => {
    expect(DEPENDANTS.totalItLoadKw).toEqual(['dlcSharePct', 'airSharePct']);
    expect(DEPENDANTS.dlcSharePct).toEqual(['airSharePct']);
    const fromTotal = revisitStep(answeredThrough('gearingPct'), 'totalItLoadKw');
    expect(currentStep(fromTotal)!.id).toBe('totalItLoadKw');
    expect(fromTotal.answered).not.toContain('dlcSharePct');
    expect(fromTotal.answered).not.toContain('airSharePct');
    // Every other answer stands.
    expect(fromTotal.answered).toContain('electricalRedundancy');
    expect(fromTotal.answered).toContain('gearingPct');
    const fromDlc = revisitStep(answeredThrough('gearingPct'), 'dlcSharePct');
    expect(fromDlc.answered).toContain('totalItLoadKw');
    expect(fromDlc.answered).not.toContain('airSharePct');
  });

  it('a question with no dependants re-opens alone', () => {
    const state = revisitStep(answeredThrough('exitYear'), 'debtTenorYears');
    expect(state.answered).toHaveLength(INTERVIEW.length - 1);
    expect(currentStep(state)!.id).toBe('debtTenorYears');
  });

  it('keeps the captured figures, so the old share can be offered', () => {
    let state = captureValue(captureValue(answeredThrough('gearingPct'), 'totalItLoadKw', 30_000), 'dlcSharePct', 80);
    state = revisitStep(state, 'totalItLoadKw');
    expect(state.captured.dlcSharePct).toBe(80);
    state = captureValue(state, 'totalItLoadKw', 40_000);
    state = recordAnswer(state, 'totalItLoadKw');
    const ask = askFor(currentStep(state)!, { inputs: INPUTS, state });
    expect(ask).toMatch(/40 MW is on liquid cooling now/);
    expect(ask).toMatch(/Last time it was 80 percent/);
  });

  it('"keep" on the re-asked direct-to-chip share captures the old share against the new total', () => {
    let state = captureValue(captureValue(beginInterview(), 'totalItLoadKw', 40_000), 'dlcSharePct', 80);
    state = recordAnswer(recordAnswer(state, 'region'), 'totalItLoadKw');
    const out = answer('dlcSharePct', 'keep', { inputs: INPUTS, state });
    expect(out.kind).toBe('capture');
    if (out.kind !== 'capture') return;
    expect(out.value).toBe(80);
    expect(out.spoken).toBe('80 percent on liquid cooling, 32 MW');
  });

  it('"keep" is not an answer to a first-time direct-to-chip question', () => {
    let state = captureValue(beginInterview(), 'totalItLoadKw', 40_000);
    state = recordAnswer(recordAnswer(state, 'region'), 'totalItLoadKw');
    expect(answer('dlcSharePct', 'keep', { inputs: INPUTS, state }).kind).toBe('unclear');
  });

  it('"keep" on the re-asked air share is the rest', () => {
    let state = captureValue(captureValue(beginInterview(), 'totalItLoadKw', 40_000), 'dlcSharePct', 80);
    state = recordAnswer(recordAnswer(recordAnswer(state, 'region'), 'totalItLoadKw'), 'dlcSharePct');
    const out = answer('airSharePct', 'keep', { inputs: INPUTS, state, capturePct: 80 });
    expect(out.kind).toBe('change');
    if (out.kind !== 'change') return;
    expect(out.changes.find((c) => c.key === 'dlcLoadKw')!.value).toBe(32_000);
    expect(out.changes.find((c) => c.key === 'airLoadKw')!.value).toBe(8_000);
  });

  it('a bare "go back" means the question answered last', () => {
    expect(previousStep(answeredThrough('gearingPct'))!.id).toBe('gearingPct');
    expect(previousStep(beginInterview())).toBeNull();
  });

  it('re-opening a finished interview puts it into confirm mode; re-opening a running one does not', () => {
    const finished = answeredThrough('exitYear');
    expect(finished.active).toBe(false);
    const reopened = revisitStep(finished, 'gearingPct');
    expect(reopened.active).toBe(true);
    expect(reopened.confirm).toBe(true);
    expect(revisitStep(answeredThrough('gearingPct'), 'horizonYears').confirm).toBe(false);
    // Confirm mode survives the corrected answer and a second correction.
    const again = revisitStep(recordAnswer(reopened, 'gearingPct'), 'exitYear');
    expect(again.confirm).toBe(true);
  });

  it('remembers which answers took the offered estimate, and forgets it when they are re-opened', () => {
    let state = recordAnswer(beginInterview(), 'region');
    state = recordAnswer(state, 'tariffUsdPerKwh', true);
    state = recordAnswer(state, 'gearingPct', false);
    expect(state.kept).toEqual(['tariffUsdPerKwh']);
    expect(revisitStep(state, 'tariffUsdPerKwh').kept).toEqual([]);
  });

  it('every question answers to at least one spoken name, and every name resolves to its own question', () => {
    for (const s of INTERVIEW) {
      expect(STEP_NAMES[s.id]?.length, s.id).toBeGreaterThan(0);
      expect(STEP_LABELS[s.id], s.id).toBeTruthy();
      expect(stepNamedIn(`go back to the ${STEP_NAMES[s.id][0]}`)?.id, STEP_NAMES[s.id][0]).toBe(s.id);
    }
  });

  it('takes the longest name, so "interest rate" is the rate and "direct-to-chip" reads as said', () => {
    expect(stepNamedIn('change the interest rate')!.id).toBe('interestRatePct');
    expect(stepNamedIn('the direct-to-chip share is wrong')!.id).toBe('dlcSharePct');
    expect(stepNamedIn('go back to the electrical side')!.id).toBe('electricalRedundancy');
    expect(stepNamedIn('go back to the chillers')).toBeNull();
    // A field step also answers to the setting grammar's phrases, supplied by the caller.
    expect(stepNamedIn('change the model horizon', (id) => (id === 'horizonYears' ? ['model horizon'] : []))!.id).toBe('horizonYears');
  });

  it('re-seeds the regional estimates only once the case has been filled, through the injected seeder', () => {
    const reseed = { calls: 0 };
    const ctx = (state: InterviewState): AskContext => ({
      inputs: INPUTS,
      state,
      reseedRegion: () => {
        reseed.calls += 1;
        return { changes: [{ section: 'energy', key: 'tariffUsdPerKwh', value: 0.055, spoken: 'the tariff', quiet: true }], note: 'The tariff now follows Riyadh.' };
      },
    });
    const early = answer('region', 'Riyadh', ctx(revisitStep(answeredThrough('totalItLoadKw'), 'region')));
    expect(early.kind).toBe('change');
    if (early.kind === 'change') expect(early.changes).toHaveLength(1);
    expect(reseed.calls).toBe(0);
    const late = answer('region', 'Riyadh', ctx(revisitStep(answeredThrough('gearingPct'), 'region')));
    expect(late.kind).toBe('change');
    if (late.kind === 'change') {
      expect(late.changes).toHaveLength(2);
      expect(late.note).toBe('The tariff now follows Riyadh.');
    }
    expect(reseed.calls).toBe(1);
  });
});
