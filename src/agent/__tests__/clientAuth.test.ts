// Whether a call to Rodge carries the sign-in, and what a refusal is called.
//
// Both of these shipped wrong, together, and the pair is why they survived. The agent
// client attached no Authorization header while every agent route demands one, so every
// request from a signed-in deployment was answered 401 — and the client reported a 401 as
// "there is no model configured for this deployment", which is a statement about the
// server rather than the session. Rodge did not work in production, and the message sent
// two separate investigations looking for an absent API key that was there all along.
//
// Nothing caught it because nothing could: locally there is no sign-in and no API, so the
// authenticated path is never exercised. These stub both ends.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../auth/msal.js', () => ({
  authConfigured: true,
  apiToken: vi.fn(async () => 'a-test-token'),
}));

const { httpClient, RodgeUnavailable } = await import('../client.js');
const { apiToken } = await import('../../auth/msal.js');

const request = {
  said: 'a campus in Dubai',
  scenario: {} as never,
  transcript: [],
  told: [],
};

/*
 * The parameters are declared rather than inferred, and that is not decoration: a mock
 * written `vi.fn(async () => ...)` has an empty-tuple call signature, so reading
 * `mock.calls[0][1]` to see what headers went is a type error rather than an assertion.
 */
const respondWith = (status: number, body: unknown = {}) =>
  vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    }),
  );

/** The headers a recorded call actually sent. */
const headersOf = (init: RequestInit | undefined): Record<string, string> =>
  (init?.headers ?? {}) as Record<string, string>;

let fetchMock: ReturnType<typeof respondWith>;

beforeEach(() => {
  vi.mocked(apiToken).mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('a call to Rodge carries the sign-in', () => {
  it('sends the bearer token the agent routes read', async () => {
    fetchMock = respondWith(200, { result: { kind: 'turn', say: 'Noted.', writes: [], told: [], ready: false }, scenario: {} });
    vi.stubGlobal('fetch', fetchMock);

    await httpClient.intake(request);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [path, init] = fetchMock.mock.calls[0]!;
    expect(path).toBe('/api/agent/intake');
    const headers = headersOf(init);
    // The assertion the production failure turned on. Without it the route's very first
    // line, `authenticate(req.headers.authorization)`, refuses the request.
    expect(headers.Authorization).toBe('Bearer a-test-token');
    expect(headers['content-type']).toBe('application/json');
  });

  it('asks for a token on every call rather than caching a stale one here', async () => {
    fetchMock = respondWith(200, { result: { kind: 'turn', say: 'Noted.', writes: [], told: [], ready: false }, scenario: {} });
    vi.stubGlobal('fetch', fetchMock);
    await httpClient.intake(request);
    await httpClient.intake(request);
    // MSAL caches and renews; a second cache here would be the one that goes stale.
    expect(apiToken).toHaveBeenCalledTimes(2);
  });

  it('still makes the call when no token can be got, so the route gives the refusal', async () => {
    vi.mocked(apiToken).mockRejectedValueOnce(new Error('Not signed in.'));
    fetchMock = respondWith(401, {});
    vi.stubGlobal('fetch', fetchMock);

    await expect(httpClient.intake(request)).rejects.toBeInstanceOf(RodgeUnavailable);
    // One refusal, from the side that knows why. Failing here instead would invent a
    // second reason for the same thing.
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(headersOf(fetchMock.mock.calls[0]![1]).Authorization).toBeUndefined();
  });
});

describe('what a refusal is called', () => {
  it('does not report a rejected sign-in as a deployment with no model', async () => {
    // The mislabel. Callers print "there is no model configured for this deployment"
    // whenever `unconfigured` is true, discarding the message, so this flag is the whole
    // of what the person is told.
    fetchMock = respondWith(401, {});
    vi.stubGlobal('fetch', fetchMock);

    await expect(httpClient.intake(request)).rejects.toMatchObject({
      unconfigured: false,
    });
    await expect(httpClient.intake(request)).rejects.toThrow(/sign-in|sign out/i);
  });

  it('still reports a deployment with no model as exactly that', async () => {
    // The other half: narrowing the 401 must not take the real case with it. 501 is the
    // route's answer when no model key is configured.
    fetchMock = respondWith(501, { error: 'No model is configured for this deployment.' });
    vi.stubGlobal('fetch', fetchMock);

    await expect(httpClient.intake(request)).rejects.toMatchObject({ unconfigured: true });
  });

  it('reports an ordinary failure as neither', async () => {
    fetchMock = respondWith(500, { error: 'deadlock detected' });
    vi.stubGlobal('fetch', fetchMock);

    await expect(httpClient.intake(request)).rejects.toMatchObject({ unconfigured: false });
    await expect(httpClient.intake(request)).rejects.toThrow(/deadlock/);
  });
});

describe('the deadline is the server\'s, not the sign-in\'s', () => {
  it('sends the request even when the token renewal stalls, without a token', async () => {
    vi.useFakeTimers();
    try {
      // A silent renewal that never settles, as a hidden frame does when the browser stalls it.
      vi.mocked(apiToken).mockImplementationOnce(() => new Promise<string>(() => undefined));
      fetchMock = respondWith(200, { result: { kind: 'turn', say: 'Noted.', writes: [], told: [], ready: false }, scenario: {} });
      vi.stubGlobal('fetch', fetchMock);

      const pending = httpClient.intake(request);
      await vi.advanceTimersByTimeAsync(10_000);
      await pending;

      // It used to go out already aborted, or not at all, and blame the server.
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(headersOf(fetchMock.mock.calls[0]![1]).Authorization).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it('gives a turn of the brief longer than eight seconds to answer', async () => {
    vi.useFakeTimers();
    try {
      const fetchSlow = vi.fn((_input: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
          setTimeout(
            () =>
              resolve(
                new Response(JSON.stringify({ result: { kind: 'turn', say: 'Noted.', writes: [], told: [], ready: false }, scenario: {} }), {
                  status: 200,
                  headers: { 'content-type': 'application/json' },
                }),
              ),
            12_000,
          );
        }),
      );
      vi.stubGlobal('fetch', fetchSlow);
      const pending = httpClient.intake(request);
      await vi.advanceTimersByTimeAsync(12_000);
      // Twelve seconds: past the old eight, inside the new limit. It answers.
      await expect(pending).resolves.toMatchObject({ result: { say: 'Noted.' } });
    } finally {
      vi.useRealTimers();
    }
  });
});
