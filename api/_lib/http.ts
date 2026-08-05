import type { VercelRequest, VercelResponse } from '@vercel/node';
import { AuthError } from './auth.js';

/** Largest accepted model payload. A case is a few tens of KB; this is slack. */
export const MAX_BODY_BYTES = 2_000_000;

export function json(res: VercelResponse, status: number, body: unknown): void {
  res.status(status).setHeader('Content-Type', 'application/json; charset=utf-8');
  res.send(JSON.stringify(body));
}

/**
 * Wraps a handler so an AuthError becomes its own status and anything else
 * becomes a 500 without leaking a stack trace to the caller. The detail still
 * reaches the platform log, where it is useful and not public.
 */
export function handler(
  fn: (req: VercelRequest, res: VercelResponse) => Promise<void>,
): (req: VercelRequest, res: VercelResponse) => Promise<void> {
  return async (req, res) => {
    // No caching anywhere: every response is scoped to one signed-in person.
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    try {
      await fn(req, res);
    } catch (error) {
      if (error instanceof AuthError) {
        json(res, error.status, { error: error.message });
        return;
      }
      console.error('[api]', error);
      json(res, 500, { error: 'Request failed.' });
    }
  };
}

export function methodNotAllowed(res: VercelResponse, allowed: string[]): void {
  res.setHeader('Allow', allowed.join(', '));
  json(res, 405, { error: 'Method not allowed.' });
}

/** Parses a JSON body, guarding size and shape rather than trusting either. */
export function readJsonBody(req: VercelRequest): Record<string, unknown> {
  const body = req.body;
  if (body == null) return {};
  const asString = typeof body === 'string' ? body : JSON.stringify(body);
  if (asString.length > MAX_BODY_BYTES) {
    throw new AuthError(413, 'Payload too large.');
  }
  if (typeof body === 'string') {
    try {
      const parsed: unknown = JSON.parse(body);
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
    } catch {
      throw new AuthError(400, 'Body is not valid JSON.');
    }
  }
  return typeof body === 'object' ? (body as Record<string, unknown>) : {};
}
