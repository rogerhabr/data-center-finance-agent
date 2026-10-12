import type { VercelRequest, VercelResponse } from '@vercel/node';
import p6 from '../_lib/connectors/p6.js';
import procore from '../_lib/connectors/procore.js';
import { json } from '../_lib/http.js';

/**
 * Every connector, behind one function.
 *
 * Vercel's Hobby plan deploys at most twelve serverless functions and this
 * project sits exactly on that ceiling — the nightly audit was once the
 * thirteenth and the deployment built, then failed at "Deploying outputs".
 * `api/cron/[job].ts` already collapsed the scheduled jobs for that reason;
 * this does the same for the connectors, which frees the slot the agent run
 * loop needs.
 *
 * The paths the browser calls are unchanged: /api/connectors/p6 and
 * /api/connectors/procore both still resolve here, so src/connectors.ts needs
 * no edit. Each connector keeps its own module, its own credentials and its own
 * auth check — this only routes.
 */
const CONNECTORS: Record<string, (req: VercelRequest, res: VercelResponse) => Promise<void>> = {
  p6,
  procore,
};

export default async function connectors(
  req: VercelRequest,
  res: VercelResponse,
): Promise<void> {
  const name = typeof req.query.connector === 'string' ? req.query.connector : '';
  const connector = CONNECTORS[name];
  if (!connector) {
    json(res, 404, { error: 'Not found.' });
    return;
  }
  await connector(req, res);
}
