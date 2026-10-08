/**
 * Launching Chromium for the browser audits, on this sandbox and anywhere else.
 *
 * Every audit used to call `chromium.launch({ executablePath: '/opt/pw-browsers/chromium' })`
 * with that path written out. It is the right path in this container and exists nowhere
 * else, so the audits could only ever run here — which is part of why none of them was in
 * CI. Resolving the browser instead of asserting where it lives is what lets the same
 * command run on a developer's machine and on a runner.
 *
 * `playwright` is a devDependency. It was not, for a long time: the audits imported it and
 * nothing declared it, so it survived only as an ad-hoc install and `npm install` removed
 * it — which is exactly what happened mid-merge, and all three audits stopped with
 * ERR_MODULE_NOT_FOUND. A tool three audits import is a dependency of the project.
 */
import { existsSync } from 'node:fs';
import { chromium } from 'playwright';

/**
 * Where Chromium is, in preference order.
 *
 * The pre-installed browser in this container first, because it is already there and
 * `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1` means nothing will fetch another. Then whatever
 * Playwright resolves for itself, which is the normal case on a runner after
 * `npx playwright install chromium`.
 */
const SANDBOX_CHROMIUM = '/opt/pw-browsers/chromium';

export async function launchChromium(options = {}) {
  const executablePath = existsSync(SANDBOX_CHROMIUM) ? SANDBOX_CHROMIUM : undefined;
  // Printed, because an audit that silently ran against a different browser than the
  // one you think it did is an audit you cannot reason about.
  console.log(`chromium    ${executablePath ?? 'playwright-managed'}`);
  try {
    return await chromium.launch({ ...options, executablePath });
  } catch (error) {
    // A launch failure here is nearly always a missing browser rather than a bad flag,
    // and the default message does not say what to run. Saying it saves the next person
    // the twenty minutes it cost to find out.
    throw new Error(
      `could not launch Chromium${executablePath ? ` from ${executablePath}` : ''}: ${error.message}\n` +
        'On a machine without one, install it with: npx playwright install chromium\n' +
        'In this container it is pre-installed at /opt/pw-browsers/chromium and ' +
        'PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 stops npm from fetching another.',
    );
  }
}
