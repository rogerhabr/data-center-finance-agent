/**
 * One yield after every test, everywhere.
 *
 * THE FAILURE THIS FIXES. `verify` fails with every test passing: 163 files, 2,895 tests,
 * all green, and one `[vitest-worker]: Timeout calling "onTaskUpdate"` which exits 1. The
 * reporter's RPC has a 60 second deadline, and vitest does NOT yield the event loop at a
 * test boundary - so what starves it is the total SYNCHRONOUS RUN OF A FILE, never the
 * length of any one test.
 *
 * 726205d fixed this once by yielding inside the heavy corpus loops. That bounded the loops
 * and left the boundaries, which is why it came back the moment a file grew: measured on
 * 29 December 2026, no single test in `interview.test.ts` runs longer than 3.4 seconds and
 * the FILE runs 70.6 - and it is not even the worst. Locally:
 *
 *   workbook.test.ts      76.4s
 *   interview.test.ts     70.6s
 *   driver.test.ts        44.1s
 *   agentHandoffs.test.ts 32.7s
 *   debtSizing.test.ts    27.5s
 *
 * CI is slower than this machine, so more of that list is over the line there than here.
 *
 * WHY HERE RATHER THAN IN THE FILES. Patching the five would have worked today and left the
 * sixth to be written next week, failing the same way, looking like a flake, and costing
 * somebody the same afternoon to find. A `setupFiles` hook applies to every test file there
 * is and every one there will be. It costs one event-loop tick per test - about three
 * thousand ticks across the suite, which is nothing beside the eleven minutes it runs for -
 * and it bounds the block to a single test rather than a whole file.
 *
 * It is a LIVENESS fix, not a correctness one: nothing is asserted differently, and a real
 * hang is still caught by `testTimeout`.
 */
import { setImmediate } from 'node:timers/promises';
import { afterEach } from 'vitest';

afterEach(() => setImmediate());
