// What happens when the model refuses this deployment's key.
//
// It happened, in production, and it cost three rounds to find. The screen said "There is
// no model configured for this deployment", which was wrong; then, once the sign-in was
// fixed, "Request failed.", which was true and useless. The key had been invalid the whole
// time and nothing on either screen said so.
//
// `handler` turns an ordinary error into a 500 and those two words on purpose — internal
// detail is not the caller's business. A refused credential is the exception: nobody using
// the product can act on it, the operator is the only one who can, and saying so leaks
// nothing as long as the variable is named and the value is not.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthError } from '../../auth.js';
import { MODEL_KEY_ENV } from '../../modelKey.js';
import { anthropicCall } from '../anthropic.js';

const reply = (status: number, body: unknown) =>
  vi.fn(async () =>
    new Response(typeof body === 'string' ? body : JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    }),
  );

const ask = () =>
  anthropicCall('sk-not-a-real-key')({ system: 'you are a test', messages: [{ role: 'user', content: 'hello' }] });

afterEach(() => vi.unstubAllGlobals());

describe('a key the model refuses', () => {
  it('is reported as itself, with the variable to replace', async () => {
    vi.stubGlobal(
      'fetch',
      reply(401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }),
    );
    await expect(ask()).rejects.toBeInstanceOf(AuthError);
    await expect(ask()).rejects.toMatchObject({ status: 502 });
    // The operator has to know which variable, or the message is just a different way of
    // saying nothing.
    await expect(ask()).rejects.toThrow(new RegExp(MODEL_KEY_ENV[0]));
  });

  it('says plainly that the person at the screen cannot fix it', async () => {
    vi.stubGlobal('fetch', reply(403, { error: { message: 'forbidden' } }));
    await expect(ask()).rejects.toThrow(/nothing on this screen can fix it/i);
  });

  it('never puts the key in the message', async () => {
    vi.stubGlobal('fetch', reply(401, { error: { message: 'invalid x-api-key' } }));
    await expect(ask()).rejects.not.toThrow(/sk-not-a-real-key/);
  });
});

describe('every other failure', () => {
  it('stays an ordinary error, so the generic handler hides the detail', async () => {
    // A bad tool schema or a malformed transcript is internal and is not narrated to the
    // caller. Widening the exception above to every status would have published those.
    vi.stubGlobal('fetch', reply(400, { error: { message: 'messages: invalid role' } }));
    const failure = await ask().catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(Error);
    expect(failure).not.toBeInstanceOf(AuthError);
    // The reason is kept for the platform log, where it is useful and not public.
    expect((failure as Error).message).toContain('invalid role');
  });

  it('keeps a server-side failure ordinary too, because retrying is the answer there', async () => {
    vi.stubGlobal('fetch', reply(529, 'overloaded'));
    await expect(ask()).rejects.not.toBeInstanceOf(AuthError);
  });
});

describe('a quick turn', () => {
  const bodyOf = async (req: Parameters<ReturnType<typeof anthropicCall>>[0]) => {
    const fetchMock = vi.fn(async (_input: string | URL | Request, _init?: RequestInit) =>
      new Response(JSON.stringify({ content: [{ type: 'text', text: '{}' }], stop_reason: 'end_turn' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    await anthropicCall('sk-not-a-real-key')(req);
    return JSON.parse(String(fetchMock.mock.calls[0]![1]!.body)) as Record<string, unknown>;
  };

  it('asks for no reasoning pass and low effort', async () => {
    const body = await bodyOf({ system: 's', messages: [{ role: 'user', content: 'hi' }], quick: true });
    expect(body.thinking).toEqual({ type: 'between_tools' });
    expect(body.output_config).toEqual({ effort: 'low' });
  });

  it('keeps a structured format alongside the effort', async () => {
    const format = { type: 'json_schema', schema: { type: 'object' } };
    const body = await bodyOf({ system: 's', messages: [{ role: 'user', content: 'hi' }], quick: true, outputFormat: format });
    expect(body.output_config).toEqual({ format, effort: 'low' });
  });

  it('leaves an ordinary call exactly as it was', async () => {
    const body = await bodyOf({ system: 's', messages: [{ role: 'user', content: 'hi' }] });
    expect(body.thinking).toBeUndefined();
    expect(body.output_config).toBeUndefined();
  });
});
