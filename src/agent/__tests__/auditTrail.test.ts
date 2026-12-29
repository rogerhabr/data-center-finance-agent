import { describe, expect, it } from 'vitest';
import { hydrate } from '../../state.js';
import { TRAIL_CAP, actionsOf, sendTrail } from '../auditTrail.js';
import { openInterview, respond } from '../interview.js';

/**
 * The audit trail: what the agent DID, sent where it cannot rewrite it.
 *
 * Two properties carry this module, and both are about what it must NOT do: it must never
 * send an utterance, and it must never let a failure reach the conversation.
 */
const caseFor = () => hydrate({ technical: { region: 'dubai' } } as never);

function drive(): ReturnType<typeof openInterview> extends { state: infer S } ? S : never {
  let { state } = openInterview(caseFor());
  for (const said of ['9000', '18 months', '65%']) {
    state = respond(state, said).state;
  }
  return state as never;
}

describe('what the trail sends', () => {
  it('reports a write as a path and a value', () => {
    const state = drive();
    const actions = actionsOf('c1', state, 0, 21);
    expect(actions.length).toBe(state.writes.length);
    for (const a of actions) {
      expect(a.kind).toBe('write');
      expect(typeof a.path).toBe('string');
      expect(a.region).toBe('dubai');
    }
  });

  /*
   * THE LOAD-BEARING TEST. The table promises it holds no spoken sentence, and a promise kept
   * only by the server's shaping is a promise the next caller can break. Nothing this module
   * produces may carry what anybody said, under any key.
   */
  it('sends no utterance, under any key', () => {
    let { state } = openInterview(caseFor());
    const said = 'as high as the bank will go, say nine thousand';
    state = respond(state, said).state;
    state = respond(state, '9000').state;
    const serialised = JSON.stringify(actionsOf('c1', state, 0, 21));
    expect(serialised).not.toContain('as high as the bank');
    expect(serialised).not.toContain('spoken');
    expect(serialised).not.toContain('said');
  });

  it('reports only what is new, so a turn does not resend the conversation', () => {
    const state = drive();
    const all = actionsOf('c1', state, 0, 21);
    const rest = actionsOf('c1', state, all.length - 1, 21);
    expect(rest).toHaveLength(1);
    expect(rest[0].turn).toBe(all.length - 1);
  });

  /* A retry has to land on the row the first attempt would have, or a turn counts twice. */
  it('numbers a turn by the write, so a retry is the same row', () => {
    const state = drive();
    const first = actionsOf('c1', state, 0, 21);
    const again = actionsOf('c1', state, 0, 21);
    expect(again.map((a) => a.turn)).toEqual(first.map((a) => a.turn));
  });

  /*
   * WHY THE COUNT HAS TO TRAVEL WITH THE CONVERSATION ID.
   *
   * `since` is per-conversation, and nothing in the signature says so. Hand a fresh
   * conversation the previous one's total and its opening writes are not reported - no error,
   * no gap in the sequence the server can see, just missing rows. In the panel the count lives
   * inside the same object as the id so the two cannot be set apart; this is the behaviour that
   * makes that necessary, pinned where it can be read.
   */
  it('loses the opening writes if a new conversation inherits an old count', () => {
    const state = drive();
    const carried = actionsOf('c2', state, state.writes.length, 21);
    expect(carried).toHaveLength(0);
    expect(actionsOf('c2', state, 0, 21)).toHaveLength(state.writes.length);
  });

  it('never offers the server more than it will take', () => {
    const state = drive();
    expect(actionsOf('c1', state, 0, 21).length).toBeLessThanOrEqual(TRAIL_CAP);
  });
});

describe('what the trail does when it cannot send', () => {
  const one = [{ convoId: 'c1', turn: 0, kind: 'write' as const, path: 'finance.gearingPct', value: 65 }];

  /*
   * THE OTHER LOAD-BEARING TEST. A function that must not throw is only proved by handing it
   * something that throws. Offline, blocked, aborted: the conversation is unaffected.
   */
  it('swallows a fetch that throws', async () => {
    const thrower = (() => {
      throw new Error('offline');
    }) as unknown as typeof fetch;
    await expect(sendTrail(one, 'token', thrower)).resolves.toBe(false);
  });

  it('swallows a rejected promise', async () => {
    const rejecter = (() => Promise.reject(new Error('aborted'))) as unknown as typeof fetch;
    await expect(sendTrail(one, 'token', rejecter)).resolves.toBe(false);
  });

  it('reports a refusal as not written, rather than as success', async () => {
    const refuse = (() => Promise.resolve({ ok: false, status: 401 })) as unknown as typeof fetch;
    await expect(sendTrail(one, 'token', refuse)).resolves.toBe(false);
  });

  /* Signed out is the ordinary case, not an error: no token, nothing sent, no request made. */
  it('sends nothing at all without a token', async () => {
    let called = 0;
    const count = (() => {
      called += 1;
      return Promise.resolve({ ok: true });
    }) as unknown as typeof fetch;
    await expect(sendTrail(one, null, count)).resolves.toBe(false);
    await expect(sendTrail([], 'token', count)).resolves.toBe(false);
    expect(called).toBe(0);
  });

  it('says it was written when the server took it', async () => {
    const ok = (() => Promise.resolve({ ok: true })) as unknown as typeof fetch;
    await expect(sendTrail(one, 'token', ok)).resolves.toBe(true);
  });

  it('posts to the action, with the token, carrying only the actions', async () => {
    let seen: { url: string; init: RequestInit } | null = null;
    const spy = ((url: string, init: RequestInit) => {
      seen = { url, init };
      return Promise.resolve({ ok: true });
    }) as unknown as typeof fetch;
    await sendTrail(one, 'tok', spy);
    expect(seen!.url).toBe('/api/agent/conversation');
    expect((seen!.init.headers as Record<string, string>).authorization).toBe('Bearer tok');
    expect(JSON.parse(seen!.init.body as string)).toEqual({ actions: one });
  });
});
