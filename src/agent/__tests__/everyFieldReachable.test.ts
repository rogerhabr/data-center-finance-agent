import { describe, expect, it } from 'vitest';
import { ASKABLE } from '../fieldMap.js';
import { parseNamedWrite } from '../parse.js';

/*
 * EVERY FIELD IS REACHABLE BY ITS OWN NAME, AND NO FIELD'S NAME REACHES ANOTHER.
 *
 * WHAT THIS DOES NOT CATCH, said first because the obvious reading of it is wrong. It would NOT
 * have caught #144, and I checked rather than assumed: reverting `settable.ts` to the version with
 * that defect leaves all three assertions below passing. There, `criteria.maxGearingPct` WAS
 * reachable by the one phrase it claimed, "max gearing". The defect was that it claimed too few -
 * "gearing cap" was not among them, so that sentence fell through to the shorter "gearing" and
 * wrote `finance.gearingPct` instead. A missing synonym is not visible to any static check: you
 * cannot enumerate the words somebody might use.
 *
 * Nor is the containment structure itself a signal. Measured: 56 pairs where one field's phrase
 * contains another's, nearly all of them correct and resolved properly by the length sort -
 * "electrical redundancy" contains "electrical", and should. An allowlist of those would be 56
 * lines of noise that still would not have flagged the gearing pair as the dangerous one.
 *
 * WHAT IT DOES CATCH is narrower and still worth having. For each askable field it says a phrase
 * the field CLAIMS, plus a value, and requires the write to land on that field:
 *
 *   unreachable - no claimed phrase reaches it. The field cannot be set by naming it at all.
 *   shadowed    - a claimed phrase lands on a DIFFERENT field, so naming this field writes a figure
 *                 somewhere nobody asked for.
 *
 * Either would be a real defect, and the second is the one that writes wrong figures quietly. The
 * sweep is clean today - 113 of 116 fields, 0 and 0 - and this pins it there, so a field added with
 * a name that collides with an existing one fails in the commit that adds it.
 *
 * The three left out are `text` fields, which have no value to probe with. Said out loud rather
 * than quietly dropped from the denominator, because a count that excludes things without saying so
 * is the exact defect shape this project keeps having to fix.
 *
 * The defence against #144's actual class is not a static check. It is driving the conversation and
 * listening to what comes back, and the miss ledger, which turns a phrase somebody really used into
 * a golden case.
 */

/** A value this kind of field will accept, for probing. Text fields have none. */
function probeValue(field: (typeof ASKABLE)[number]): string | null {
  if (field.kind === 'number') return 'of 2';
  if (field.kind === 'boolean') return 'yes';
  if (field.kind === 'option') return Object.values(field.options ?? {})[0]?.[0] ?? null;
  return null;
}

const SAYABLE = ASKABLE.filter((f) => probeValue(f) !== null);

describe('the map can be navigated by name', () => {
  it('sweeps all but the text fields, and says how many it left out', () => {
    const left = ASKABLE.length - SAYABLE.length;
    expect(SAYABLE.length).toBeGreaterThan(100);
    expect(ASKABLE.filter((f) => probeValue(f) === null).every((f) => f.kind === 'text')).toBe(true);
    expect(left, 'only text fields are unprobeable').toBeLessThanOrEqual(5);
  });

  it('reaches every field by at least one of its own phrases', () => {
    const unreachable = SAYABLE.filter(
      (f) => !f.phrases.some((p) => parseNamedWrite(`${p} ${probeValue(f)}`)?.field.path === f.path),
    ).map((f) => `${f.path} — ${JSON.stringify(f.phrases)}`);
    expect(unreachable, 'these cannot be set by naming them').toEqual([]);
  });

  /*
   * The serious half. A phrase belonging to this field that writes to another field means naming
   * this field puts a figure somewhere nobody asked for - exactly "gearing cap of 60" writing the
   * gearing. Reported with the destination, because the pair is what explains it.
   */
  it('never lets a field\'s own phrase write to a different field', () => {
    const shadowed: string[] = [];
    for (const f of SAYABLE) {
      for (const p of f.phrases) {
        const to = parseNamedWrite(`${p} ${probeValue(f)}`)?.field.path;
        if (to !== undefined && to !== f.path) shadowed.push(`${f.path}: "${p}" writes ${to}`);
      }
    }
    expect(shadowed, 'naming the field on the left writes the field on the right').toEqual([]);
  });
});
