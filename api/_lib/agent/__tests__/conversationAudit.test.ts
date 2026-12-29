import { describe, expect, it } from 'vitest';
import { MAX_ACTIONS, shapeActions } from '../conversationAudit.js';

/**
 * The one claim this table makes about itself: it holds no spoken sentence.
 *
 * The browser can put anything in the request body, so the claim is only worth something if
 * the server rebuilds every field rather than passing it through. These tests are what make
 * that claim provable rather than merely written down.
 */
describe('what the server will store', () => {
  const ok = { convoId: 'c1', turn: 0, kind: 'write', path: 'finance.gearingPct', value: 65 };

  it('keeps the action', () => {
    expect(shapeActions([ok])).toEqual([{
      convoId: 'c1', turn: 0, kind: 'write', path: 'finance.gearingPct', value: 65,
      owedBefore: null, owedAfter: null, region: null,
    }]);
  });

  /* THE LOAD-BEARING TEST. Anything the body carries beyond the shape is dropped, not stored. */
  it('drops every field it was not promised, however it is named', () => {
    const [shaped] = shapeActions([{
      ...ok,
      said: 'as high as the bank will go',
      spoken: '65%',
      utterance: 'whatever the hall can take',
      transcript: 'a whole conversation',
      notes: 'free text',
    }]);
    const serialised = JSON.stringify(shaped);
    expect(serialised).not.toContain('as high as the bank');
    expect(serialised).not.toContain('whatever the hall');
    expect(serialised).not.toContain('a whole conversation');
    expect(Object.keys(shaped).sort()).toEqual(
      ['convoId', 'kind', 'owedAfter', 'owedBefore', 'path', 'region', 'turn', 'value'],
    );
  });

  /* An object or an array in `value` would be a way to smuggle prose into a value column. */
  it('refuses a value that is not something the engine could hold', () => {
    expect(shapeActions([{ ...ok, value: { said: 'a sentence' } }])[0].value).toBeNull();
    expect(shapeActions([{ ...ok, value: ['a', 'sentence'] }])[0].value).toBeNull();
    expect(shapeActions([{ ...ok, value: true }])[0].value).toBe(true);
    expect(shapeActions([{ ...ok, value: 'n-plus-one' }])[0].value).toBe('n-plus-one');
  });

  /* A long string in a short column is a sentence trying to get in. */
  it('cuts a value and a path to their stated lengths', () => {
    const long = 'x'.repeat(500);
    const [shaped] = shapeActions([{ ...ok, value: long, path: long }]);
    expect((shaped.value as string).length).toBe(64);
    expect(shaped.path?.length).toBe(120);
  });

  it('refuses an action it cannot identify', () => {
    expect(() => shapeActions([{ ...ok, kind: 'transcript' }])).toThrow(/kind/);
    expect(() => shapeActions([{ ...ok, convoId: '' }])).toThrow(/conversation id/);
    expect(() => shapeActions([{ ...ok, turn: -1 }])).toThrow(/turn/);
    expect(() => shapeActions([{ ...ok, turn: 'first' }])).toThrow(/turn/);
    expect(() => shapeActions([null])).toThrow(/kind/);
  });

  it('refuses more than it will take in one append', () => {
    expect(() => shapeActions(Array.from({ length: MAX_ACTIONS + 1 }, () => ok))).toThrow(/Too many/);
    expect(shapeActions(Array.from({ length: MAX_ACTIONS }, () => ok))).toHaveLength(MAX_ACTIONS);
  });
});

/**
 * Append-only is a property of the code, so it is asserted against the code.
 *
 * Every other store in this codebase has an update and a delete. This one must not grow one
 * quietly: a reviewer who adds `UPDATE conversation_audit` to fix a wrong row has removed the
 * only reason the table exists, and would have no test telling them so.
 */
describe('append-only by construction', () => {
  it('has no update and no delete anywhere in the module', async () => {
    const { readFileSync } = await import('node:fs');
    const source = readFileSync(new URL('../conversationAudit.ts', import.meta.url), 'utf8');
    const sql = source.toUpperCase();
    expect(sql).not.toContain('UPDATE CONVERSATION_AUDIT');
    expect(sql).not.toContain('DELETE FROM');
    expect(sql).not.toContain('TRUNCATE');
    expect(sql).toContain('INSERT INTO CONVERSATION_AUDIT');
  });
});
