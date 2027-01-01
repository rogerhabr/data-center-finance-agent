import { beforeEach, describe, expect, it, vi } from 'vitest';

/* The bearer is the sign-in; here there is none to perform, so it is a constant. */
vi.mock('../../auth/msal.js', () => ({ silentApiToken: async () => 'token' }));

import { composeLine, composeStatus, resetComposeStatus, shortReason } from '../voiceRemote.js';

const reply = (status: number, body: unknown) =>
  (async () => ({ ok: status < 400, status, json: async () => body })) as unknown as typeof fetch;

const request = { role: 'engine' as const, text: 'Three things remain.', history: [] };

describe('the composer status', () => {
  beforeEach(() => resetComposeStatus());

  it('counts a composed line', async () => {
    const out = await composeLine(request, reply(200, { spoken: 'Three remain.', reason: null, ms: 400 }));
    expect(out).toBe('Three remain.');
    expect(composeStatus()).toEqual({ composed: 1, failed: 0, lastFailure: null });
  });
  it('counts a server that answered with no line, and keeps the reason short', async () => {
    const out = await composeLine(request, reply(200, {
      spoken: null,
      reason: '400 {"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API."}}',
      ms: 175,
    }));
    expect(out).toBeNull();
    expect(composeStatus()).toEqual({ composed: 0, failed: 1, lastFailure: 'no API credit' });
  });
  it('counts a refused request by its status', async () => {
    await composeLine(request, reply(503, { spoken: null, reason: 'no model key on the server', ms: 0 }));
    expect(composeStatus().lastFailure).toBe('no key on server');
    await composeLine(request, reply(502, 'not json'));
    expect(composeStatus()).toEqual({ composed: 0, failed: 2, lastFailure: 'http 502' });
  });
  it('counts a network failure', async () => {
    const out = await composeLine(request, (async () => { throw new Error('Failed to fetch'); }) as unknown as typeof fetch);
    expect(out).toBeNull();
    expect(composeStatus().lastFailure).toBe('Failed to fetch');
  });
});

describe('a reason in a few words', () => {
  it('names the known failures and truncates the rest', () => {
    expect(shortReason('429 Too Many Requests')).toBe('rate limited');
    expect(shortReason('The operation was aborted')).toBe('timed out');
    expect(shortReason(null, 500)).toBe('http 500');
    expect(shortReason('{"message":"Something specific went wrong on the model side"}')).toBe('Something specific went wrong on the model side');
    expect(shortReason('')).toBe('unknown');
  });
});
