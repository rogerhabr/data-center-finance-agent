import { describe, expect, it } from 'vitest';
import { defaultInputs } from '../../engine/defaults.js';
import { openInterview, respond } from '../interview.js';
import { namedFieldFor, parseNamedWrite } from '../parse.js';

/*
 * A FIGURE OFFERED TO ONE FIELD IS NOT OFFERED TO ANOTHER.
 *
 * Sweeping the phrase table on 30 Dec 2026, "set the electrical redundancy to 2" resolved to
 * cost.electricalUsdPerMw and wrote $2/MW against a $3.94M reference.
 *
 * The cause was not a longest-match failure, which is what it looked like. The hits ARE sorted
 * longest-first and `electrical redundancy` matched first and correctly - 2 is simply not one of
 * N, N+1, 2N. Each hit that cannot read the value falls through to the next, and the next was
 * `electrical`, which belongs to the electrical cost rate. Valid values were never affected.
 *
 * A cost rate wrong LOW is the direction that does not announce itself: returns improve and
 * nothing downstream objects.
 */
describe('a name that fails to read does not hand the value on', () => {
  it('refuses the figure rather than writing it to a field whose name sits inside the one said', () => {
    expect(parseNamedWrite('set the electrical redundancy to 2')).toBeNull();
    expect(parseNamedWrite('set the mechanical redundancy to 2')).toBeNull();
  });

  /* The valid values are the control: they always worked and must keep working. */
  it('still reads the values that field actually takes', () => {
    for (const [said, want] of [
      ['set the electrical redundancy to n plus one', 'N+1'],
      ['set the electrical redundancy to 2n', '2N'],
      ['make the electrical redundancy n+1', 'N+1'],
    ] as const) {
      const got = parseNamedWrite(said);
      expect(got?.field.path, said).toBe('technical.electricalRedundancy');
      expect(got?.parsed.value, said).toBe(want);
    }
  });

  /* Containment only. A phrase that merely shares a word is still tried, or the fallthrough that
   * makes "the tenor is twelve years" work would be gone with it. */
  it('leaves the cost rates reachable by their own names', () => {
    expect(parseNamedWrite('set the electrical cost to 3940000')?.field.path).toBe('cost.electricalUsdPerMw');
    expect(parseNamedWrite('set the mechanical cost to 3100000')?.field.path).toBe('cost.mechanicalUsdPerMw');
  });

  it('knows which field was named even when the value will not read', () => {
    expect(namedFieldFor('set the electrical redundancy to 2')?.path).toBe('technical.electricalRedundancy');
    expect(namedFieldFor('the weather in dubai')).toBeNull();
  });

  /*
   * The conversation half. Without this the utterance fell through to the answer path and the 2
   * was offered to whatever question was standing - the same mis-write by a longer route.
   */
  it('answers about the field the person named, not the one being asked', () => {
    const { state } = openInterview(defaultInputs('dubai'));
    const asked = state.question?.field.path;
    const turn = respond(state, 'set the electrical redundancy to 2');
    const said = turn.lines.map((l) => l.text).join(' ');
    expect(said, 'the reply must be about the redundancy').toMatch(/redundancy/i);
    expect(said, 'and say what that field would take').toMatch(/N\+1|one of/i);
    expect(turn.state.writes, 'nothing is written').toHaveLength(0);
    expect(turn.state.question?.field.path, 'the standing question still stands').toBe(asked);
  });
});
