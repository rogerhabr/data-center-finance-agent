import { describe, expect, it } from 'vitest';
import { defaultInputs } from '../../engine/defaults.js';
import { parseNamedWrite } from '../parse.js';
import { adviseInputs } from '../../engine/advice.js';

/*
 * THE PHRASES THE INTERFACE PUTS IN FRONT OF PEOPLE MUST PARSE.
 *
 * Driving a conversation on 30 Dec 2026, "no wait, make that twelve thousand on the liquid side"
 * set nothing - the figure went against the field being ASKED rather than the one NAMED - while
 * the miss line promises "just name another input and I'll set that instead".
 *
 * What makes it a defect rather than a missing synonym is that the app SAYS "on the air side"
 * itself, in the guard under the field. Teaching somebody a phrase and then not understanding it
 * is worse than never using the phrase: they cannot tell which of the two is wrong, so they stop
 * trusting both.
 */
describe("phrases the app uses about itself", () => {
  const dubai = () => defaultInputs('dubai');

  it('reads the load split the way the guard writes it', () => {
    for (const [said, path] of [
      ['make that twelve thousand on the liquid side', 'technical.dlcLoadKw'],
      ['twelve thousand on the liquid side', 'technical.dlcLoadKw'],
      ['a thousand on the air side', 'technical.airLoadKw'],
      ['set the air side to fifteen hundred', 'technical.airLoadKw'],
    ] as const) {
      const got = parseNamedWrite(said);
      expect(got?.field.path, `${JSON.stringify(said)} named nothing`).toBe(path);
    }
  });

  /*
   * The guard's own sentence, verbatim from advice.ts, is the source this is pinned against - so
   * if somebody rewords the guard, this test is where the phrase table is reminded to follow.
   */
  it('still matches the exact words the guard uses', () => {
    const i = dubai();
    const guard = adviseInputs({ ...i, technical: { ...i.technical, dlcLoadKw: 0, airLoadKw: 0 } })
      .find((a) => a.key === 'dlcLoadKw')?.message;
    expect(guard, 'the DLC load guard has gone').toBeDefined();
    expect(guard).toMatch(/air side/);
    expect(parseNamedWrite('nine thousand on the air side')?.field.path).toBe('technical.airLoadKw');
  });

  it('does not confuse the two sides', () => {
    expect(parseNamedWrite('twelve thousand on the liquid side')?.field.path).toBe('technical.dlcLoadKw');
    expect(parseNamedWrite('twelve thousand on the air side')?.field.path).toBe('technical.airLoadKw');
  });

  it('leaves the phrases that already worked alone', () => {
    for (const said of ['set the liquid load to twelve thousand', 'make the dlc load twelve thousand', 'set the air load to a thousand']) {
      expect(parseNamedWrite(said), said).toBeTruthy();
    }
  });
});
