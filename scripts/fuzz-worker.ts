import { generateCase, GENERATOR_VERSION } from '../src/engine/fuzz/generate.js';
import { checkInvariants, type Violation } from '../src/engine/fuzz/invariants.js';
import {
  checkSizing,
  checkSizingContext,
  sizingContextFor,
} from '../src/engine/fuzz/sizingInvariants.js';
import { runModel } from '../src/engine/model.js';
import { runChecks } from '../src/engine/checks.js';
import { adviseInputs } from '../src/engine/advice.js';

/**
 * One contiguous block of seeds, as its own process.
 *
 * A process rather than a worker thread because the engine is written with
 * extensionless TypeScript imports, which `tsx` resolves when it owns the entry
 * point but node's ESM loader does not resolve inside a spawned worker. Processes
 * also isolate a crash to one block instead of taking the campaign down.
 *
 * Prints one JSON line on stdout, which the parent parses. Nothing else may be
 * printed here or the parent cannot read it.
 */

const arg = (name: string, fallback: string): string => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};

const from = Number(arg('from', '1'));
const to = Number(arg('to', '1000'));
const mutate = process.argv.includes('--mutate');
/**
 * Sizing mode: check the debt the model sized, rather than the figures it computed.
 *
 * A mode of its own rather than extra invariants in the main sweep, because sizing
 * costs sixteen model runs a case — it would put a 3.2M campaign out of reach, and it
 * would blur two denominators into one, so the rate would be over cases that measured
 * two quite different things.
 */
const sizing = process.argv.includes('--sizing');

const found: Array<Violation & { seed: string }> = [];
let ran = 0;
let skipped = 0;

for (let s = from; s < to; s += 1) {
  try {
    const c = generateCase(BigInt(s));

    /**
     * Cases the product itself refuses are not part of the denominator.
     *
     * `adviseInputs` raises `stop` for inputs the app will not let a user
     * advance past -- a PUE of zero, a rack density of zero, a horizon of
     * nothing. The engine's output for those is the honest consequence of an
     * impossible input, and counting it as an error would measure the
     * generator's willingness to produce nonsense rather than the engine's
     * accuracy. The count is reported so the exclusion stays visible.
     */
    if (adviseInputs(c.inputs).some((a) => a.level === 'stop')) {
      skipped += 1;
      ran += 1;
      continue;
    }

    const results = runModel(c.inputs);
    // Advisory, and not asserted on — but an exception in it is a defect like
    // any other, which is why it runs inside the try.
    runChecks(c.inputs, results);

    let violations = sizing ? checkSizing(c.inputs) : checkInvariants(c.inputs, results);
    if (mutate && s % 1000 === 0) {
      // Deliberate corruption, so a campaign can prove the checker still sees one.
      if (sizing) {
        /*
         * The corruption goes into the context, because there is no result to spoil:
         * sizing reads inputs and computes the rest, so any valid input gives a correct
         * answer. Claiming a sized case at 95% when the covenant supports far less is a
         * breach S1 must report.
         */
        const ctx = sizingContextFor(c.inputs);
        const overGeared = {
          ...c.inputs,
          finance: { ...c.inputs.finance, gearingPct: 95 },
        };
        violations = checkSizingContext({
          ...ctx,
          sized: () => overGeared,
          sizedResults: () => runModel(overGeared),
        });
      } else {
        violations = checkInvariants(c.inputs, { ...results, effectivePue: 0.5 });
      }
    }
    for (const v of violations) found.push({ seed: String(s), ...v });
  } catch (error) {
    const e = error as Error;
    found.push({
      seed: String(s),
      id: 'THROW',
      detail: `${e?.name ?? 'Error'}: ${String(e?.message ?? error).slice(0, 220)}`,
    });
  }
  ran += 1;
}

process.stdout.write(JSON.stringify({ ran, skipped, found, generator: GENERATOR_VERSION }));
