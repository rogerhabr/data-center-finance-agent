import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * The closed campaign, checked rather than asserted.
 *
 * The campaign's bound is the one claim in this repository that is stated in a
 * commit message and a document rather than computed by anything. That makes it
 * exactly the kind of number this project does not trust: `docs/sdlc/05-deploy.md`
 * exists because three earlier campaigns were reported at 86,000, 8,000 and zero
 * scored cases, each against a different engine, and nobody noticed until somebody
 * read the records side by side.
 *
 * The closing bound is also a SUM of two runs, which is a second reason to check it.
 * Adding two denominators is legitimate only if the two runs measured the same
 * population — identical engine fingerprint, identical generator version, disjoint
 * seed ranges — and "legitimate only if" is a test, not a sentence in a document.
 *
 * So this reads the run records off disk and recomputes everything the document
 * claims. It fails if somebody edits a figure in the prose without the record
 * behind it, and it fails if the two runs ever stop being combinable.
 */

interface Run {
  ran: number;
  skipped: number;
  scored: number;
  failing: number;
  offset: number;
  engine: string;
  generator: number;
  mutate: boolean;
  mode: string;
}

const read = (name: string): Run =>
  JSON.parse(readFileSync(`docs/sdlc/${name}`, 'utf8')) as Run;

const MAIN = 'fuzz-campaign-closed-engine-12a84392-run2.json';
const TOPUP = 'fuzz-campaign-closed-engine-12a84392-run3-offset.json';

/** The engine the closing bound belongs to. A campaign without one means nothing. */
const ENGINE = '12a84392662f3fbd';
const GENERATOR = 8;

describe('the closed campaign', () => {
  const main = read(MAIN);
  const topup = read(TOPUP);

  it('measured the engine the bound is claimed for', () => {
    for (const [name, run] of [
      [MAIN, main],
      [TOPUP, topup],
    ] as const) {
      expect(run.engine, name).toBe(ENGINE);
      expect(run.generator, name).toBe(GENERATOR);
      // A mutation run is a different experiment and must never be summed in: it
      // deliberately corrupts the engine, so its cases are not this population.
      expect(run.mutate, name).toBe(false);
      expect(run.mode, name).toBe('engine');
    }
  });

  it('ran over disjoint seed ranges, so the denominators can be added', () => {
    const mainLast = main.offset + main.ran - 1;
    const topupFirst = topup.offset;
    expect(main.offset).toBe(1);
    expect(mainLast).toBe(3_280_859);
    expect(topupFirst).toBeGreaterThan(mainLast);
    expect(topup.offset + topup.ran - 1).toBe(3_285_859);
  });

  it('found no failing case in either run', () => {
    expect(main.failing).toBe(0);
    expect(topup.failing).toBe(0);
  });

  it('scored what the records say, and the skipped cases reconcile', () => {
    // scored + skipped must equal ran, or one of the three is being reported from
    // somewhere other than the run. This is the denominator check the fuzz output
    // itself exists to make, applied to the stored record.
    for (const [name, run] of [
      [MAIN, main],
      [TOPUP, topup],
    ] as const) {
      expect(run.scored + run.skipped, name).toBe(run.ran);
      expect(run.scored, name).toBeGreaterThan(0);
    }
    expect(main.scored).toBe(2_999_981);
    expect(topup.scored).toBe(4_581);
  });

  /*
   * The headline, recomputed. Rule of three: with zero observed failures in n
   * trials, the 95% upper bound on the rate is 3/n.
   */
  it('supports a bound below 1 in a million, by arithmetic rather than by assertion', () => {
    const scored = main.scored + topup.scored;
    const failing = main.failing + topup.failing;
    expect(scored).toBe(3_004_562);
    expect(failing).toBe(0);

    const bound = 3 / scored;
    expect(bound).toBeLessThan(1e-6);
    expect(Math.floor(1 / bound)).toBe(1_001_520);
  });

  /*
   * And the thing that made this a chase, recorded so nobody repeats it.
   *
   * Neither full run reached 3,000,000 scored on its own: the first landed at
   * 2,998,639 and the second at 2,999,981, nineteen short. The seed count a target
   * needs is computed from the refusal rate observed in the previous run, and the
   * refusal rate is only known after the fact, so the estimate lands on the boundary
   * every time. Two 80-minute runs bought 1,361 then 19 cases. A five-thousand-seed
   * offset run bought 4,581 in seven seconds.
   */
  it('needed the offset run, because neither full run cleared the target alone', () => {
    expect(main.scored).toBeLessThan(3_000_000);
    expect(3 / main.scored).toBeGreaterThan(1e-6);
    expect(topup.scored).toBeGreaterThan(0);

    /*
     * The refusal rates agree, measured against sampling noise rather than a
     * threshold somebody liked the look of.
     *
     * The first draft of this assertion demanded the two rates agree within a tenth
     * of a percentage point and failed at 0.18, which was the assertion being wrong
     * rather than the runs disagreeing: a 5,000-case sample simply cannot pin a rate
     * that tightly. At p = 0.0856 and n = 5,000 one standard error is 0.40 points, so
     * 0.18 is half of one. Three standard errors is the band to hold it to, and it is
     * computed here rather than written in, so it stays correct if the offset run is
     * ever re-measured at a different size.
     *
     * The figure that IS tight is the one between the two full runs: 8.5605% against
     * 8.5611%, six ten-thousandths of a point apart over 3.28M cases each. That is
     * why the shortfall was small and persistent instead of erratic — the rate is
     * stable, the seed count needed is derived from it, and the derivation lands on
     * the boundary every time.
     */
    const mainRate = main.skipped / main.ran;
    const topupRate = topup.skipped / topup.ran;
    const standardError = Math.sqrt((mainRate * (1 - mainRate)) / topup.ran);
    expect(Math.abs(mainRate - topupRate)).toBeLessThan(3 * standardError);
  });
});
