import type { VercelRequest, VercelResponse } from '@vercel/node';
import benchmarks from '../_lib/cron/benchmarks.js';
import audits from '../_lib/cron/audits.js';
import { json } from '../_lib/http.js';

/**
 * Every scheduled job, behind one function.
 *
 * Vercel's Hobby plan deploys at most twelve serverless functions, and the
 * nightly audit was the thirteenth — the deployment built and then failed at
 * "Deploying outputs". One dynamic route keeps the cron paths in vercel.json
 * unchanged (/api/cron/benchmarks, /api/cron/audits) while counting once. Each
 * job keeps its own module and its own CRON_SECRET check.
 */
const JOBS: Record<string, (req: VercelRequest, res: VercelResponse) => Promise<void>> = {
  benchmarks,
  audits,
};

export default async function cron(req: VercelRequest, res: VercelResponse): Promise<void> {
  const job = typeof req.query.job === 'string' ? JOBS[req.query.job] : undefined;
  if (!job) {
    json(res, 404, { error: 'Not found.' });
    return;
  }
  await job(req, res);
}
