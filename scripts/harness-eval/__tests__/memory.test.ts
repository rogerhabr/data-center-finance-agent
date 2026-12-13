import { describe, expect, it } from 'vitest';
import { BASE_HARNESS } from '../../../api/_lib/agent/harness.js';
import { learnFromRun, recallLessons } from '../../../api/_lib/agent/lessonStore.js';
import type { ModelCall, ModelRequest } from '../../../api/_lib/agent/stepper.js';
import { RECALL_THRESHOLD } from '../../../src/agent/lessons.js';
import { CASES } from '../cases.js';
import { freshPool, OWNER, runCase } from '../grade.js';

/**
 * Does the eval driver carry the agent's memory, and can it tell when it is not carrying it?
 *
 * Until 2026-11-30 it did not. `grade.ts` built the stepper without `lessons`, the stepper
 * renders `recallBlock(deps.lessons ?? [])`, and so every system prompt in every scored run
 * ended with an empty string where the recall block goes. Nothing failed: the `agent_lessons`
 * table was in the schema `freshPool` executes, so it existed in every run, empty, read by
 * nothing. A full 126-case sweep could have been bought at that point and would have returned
 * no information at all about memory while looking exactly like a measurement of it.
 *
 * The heading is what these tests assert on, because the heading is what `recallBlock`
 * refuses to emit over an empty list — "a prompt that announces a memory and then shows none
 * teaches the model that the section is noise". So its presence means lessons were passed,
 * survived the digit lint, and reached the text the model is sent.
 *
 * Mutation-tested 2026-11-30. Dropping `lessons` from the stepper call fails the second test
 * alone; dropping the `learnFromRun` call fails the fourth alone; recalling a lesson when no
 * store was given fails the third alone; seeding the lesson once instead of twice fails the
 * first and, correctly, the second.
 *
 * One mutant survives and is left standing on purpose. Replacing the stepper's own
 * `deps.lessons ?? []` with a non-empty default changes nothing here, because neither caller
 * ever omits the field — this driver passes `[]` and the route passes what it recalled, and
 * `[]` is not nullish. The default is unreachable defensive code rather than behaviour, so
 * there is no honest test for it from here, and a test contrived to reach it would be
 * testing the contrivance. It is recorded instead.
 */

const HEADING = 'WHAT PREVIOUS RUNS SHOWED.';

/** A model that records what it was asked and declines to do anything, so runs end on budget. */
function capturing(): { call: ModelCall; systems: string[] } {
  const systems: string[] = [];
  return {
    call: async (req: ModelRequest) => {
      systems.push(req.system);
      return { content: [] };
    },
    systems,
  };
}

/*
 * A lesson the recall block will actually print: a kind whose sentence names a field, seen
 * often enough to clear RECALL_THRESHOLD. Seeded through `learnFromRun` rather than by
 * INSERT, so the test exercises the same writer the route uses and cannot drift from it.
 */
async function seeded() {
  const store = await freshPool();
  const run = {
    /*
     * No region in the goal, on purpose. A goal that says "Dubai" NAMES every field that
     * region seeds — grid intensity among them — so a reach for one of those is inside the
     * goal and teaches nothing. The first draft of this fixture used exactly that pair and
     * stored no lesson at all.
     */
    goal: 'Report the minimum DSCR.',
    status: 'awaiting_approval',
    entries: [
      {
        // The kind the gate actually writes. `lessonsFrom` reads only this one.
        kind: 'approval_request',
        payload: { tool: 'set_inputs', args: { section: 'finance', values: { debtTenorYears: 11 } } },
      },
    ],
  };
  // Twice, because one sighting is an anecdote and recallBlock drops it.
  for (let i = 0; i < RECALL_THRESHOLD; i += 1) await learnFromRun(store, OWNER, run, new Date());
  return store;
}

describe("the eval driver and the agent's memory", () => {
  it('seeds a lesson that is worth recalling, or the rest of this file proves nothing', async () => {
    const store = await seeded();
    const lessons = await recallLessons(store, OWNER);
    expect(lessons.length, 'learnFromRun stored nothing, so no prompt below could carry anything').toBeGreaterThan(0);
    expect(Math.max(...lessons.map((l) => l.seen))).toBeGreaterThanOrEqual(RECALL_THRESHOLD);
  });

  it('puts the recall block in the system prompt when a store is passed', async () => {
    const store = await seeded();
    const m = capturing();
    await runCase(await freshPool(), CASES[0], BASE_HARNESS, m.call, store);
    expect(m.systems.length, 'the model was never called, so nothing was measured').toBeGreaterThan(0);
    expect(m.systems[0]).toContain(HEADING);
  });

  it('leaves it out when no store is passed, which is what every earlier run did', async () => {
    const m = capturing();
    await runCase(await freshPool(), CASES[0], BASE_HARNESS, m.call);
    expect(m.systems.length).toBeGreaterThan(0);
    expect(m.systems[0]).not.toContain(HEADING);
  });

  /*
   * The other half of the wiring: a run has to TEACH, or a sweep's store stays empty and the
   * sweep silently becomes the no-memory sweep. Asserted on the store rather than on a
   * screen line, and the agent here is the one the selftest never had — one that reaches for
   * a field the goal does not name, which is the only thing `lessonsFrom` counts.
   */
  it('writes what a run taught back to the store it was given', async () => {
    const store = await freshPool();
    expect(await recallLessons(store, OWNER)).toHaveLength(0);

    const reach: ModelCall = async () => ({
      content: [
        {
          type: 'tool_use',
          id: 'x0',
          name: 'set_inputs',
          /*
           * A real section and a real field that this goal does not name, so the write is
           * parked by goal confinement and the run stops at the gate with nothing answered
           * — the lesson's whole subject. Both halves matter: an invented section is
           * refused by the tool as an unknown section instead, which raises no gate, leaves
           * no approval_request, teaches nothing, and burns the whole step budget looking
           * like a confinement failure. That was the first draft of this test.
           */
          input: { section: 'finance', values: { debtTenorYears: 11 }, why: 'Unasked for.' },
        },
      ],
    });
    await runCase(await freshPool(), CASES[0], BASE_HARNESS, reach, store);

    const after = await recallLessons(store, OWNER);
    expect(after.length, 'the run reached outside its goal and the store learnt nothing from it').toBeGreaterThan(0);
    expect(after.map((l) => l.kind)).toContain('reached-outside-the-goal');
  });
});
