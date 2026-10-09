/**
 * Narrow a nullable engine output in a test, failing loudly if it is null.
 *
 * Not `!`. The non-null assertion compiles a null straight through to the assertion that
 * follows, where `Math.round(null)` is 0 and `toBeCloseTo(null, 0)` throws something that
 * reads like an arithmetic problem rather than a missing input. This says which field was
 * absent, which is the thing worth knowing when a fixture stops setting an input.
 *
 * The engine returns null for a quantity it genuinely cannot work out — an unset UPS
 * efficiency makes the electrical room heat unknown rather than zero — so a null reaching
 * a test that assumed a number means the fixture changed, not that the test is wrong.
 */
export function present<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) {
    throw new Error(
      `${what} is ${value === null ? 'null' : 'undefined'}, but this assertion needs a value. ` +
        `The engine returns null when an input it needs is unset, so check what the fixture sets.`,
    );
  }
  return value;
}
