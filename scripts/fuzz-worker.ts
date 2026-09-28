import { generateCase } from '../src/engine/fuzz/generate';
import { checkInvariants, type Violation } from '../src/engine/fuzz/invariants';
import { runModel } from '../src/engine/model';
import { runChecks } from '../src/engine/checks';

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

const found: Array<Violation & { seed: string }> = [];
let ran = 0;

for (let s = from; s < to; s += 1) {
  try {
    const c = generateCase(BigInt(s));
    const results = runModel(c.inputs);
    // Advisory, and not asserted on — but an exception in it is a defect like
    // any other, which is why it runs inside the try.
    runChecks(c.inputs, results);

    let violations = checkInvariants(c.inputs, results);
    if (mutate && s % 1000 === 0) {
      // Deliberate corruption, so a campaign can prove the checker still sees one.
      violations = checkInvariants(c.inputs, { ...results, effectivePue: 0.5 });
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

process.stdout.write(JSON.stringify({ ran, found }));
