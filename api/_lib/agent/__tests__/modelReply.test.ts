import { describe, expect, it } from 'vitest';
import { describeReply, emptyBecause, textFrom, unreadableBecause, wasCutShort } from '../modelReply.js';
import type { ModelReply } from '../stepper.js';

/*
 * Telling a reply that was wrong from one that merely stopped.
 *
 * The distinction is the whole point of this module: both arrive as text that will not
 * parse, and only `stopReason` says which happened. Reporting the wrong one sends whoever
 * reads the error hunting through a schema that was never at fault.
 */
const reply = (text: string, stopReason?: string): ModelReply => ({
  content: [{ type: 'text', text }],
  stopReason,
});

describe('textFrom', () => {
  it('joins every text block in order and ignores the rest', () => {
    expect(
      textFrom({
        content: [
          { type: 'text', text: '  {"a":' },
          { type: 'tool_use', id: 't1', name: 'x', input: {} },
          { type: 'text', text: '1}  ' },
        ],
      }),
    ).toBe('{"a":1}');
  });

  it('is empty when the model said nothing', () => {
    expect(textFrom({ content: [] })).toBe('');
  });
});

describe('wasCutShort', () => {
  it('is true only when the ceiling stopped it', () => {
    expect(wasCutShort(reply('x', 'max_tokens'))).toBe(true);
    expect(wasCutShort(reply('x', 'end_turn'))).toBe(false);
    expect(wasCutShort(reply('x'))).toBe(false);
  });
});

describe('unreadableBecause', () => {
  it('blames the ceiling when the ceiling is to blame', () => {
    expect(unreadableBecause(reply('{"requirements":[{"ref":"R-0', 'max_tokens'))).toBe(
      'the reply was cut short before it was complete',
    );
  });

  it('blames the shape when the model finished and still got it wrong', () => {
    expect(unreadableBecause(reply('sorry, I cannot', 'end_turn'))).toBe('the reply was not the agreed shape');
  });
});

describe('emptyBecause', () => {
  it('blames the ceiling when nothing came back because the ceiling was reached first', () => {
    expect(emptyBecause({ content: [], stopReason: 'max_tokens' })).toBe(
      'the reply was cut short before it was complete',
    );
  });

  it('says the model returned nothing when it simply did', () => {
    expect(emptyBecause({ content: [], stopReason: 'end_turn' })).toBe('the model returned nothing');
  });
});

describe('describeReply', () => {
  it('accounts for the reply without quoting any of it', () => {
    const line = describeReply({
      content: [{ type: 'text', text: 'All halls shall be located in the United Arab Emirates.' }],
      stopReason: 'max_tokens',
      usage: { inputTokens: 12_000, outputTokens: 4_000, cacheReadTokens: 0, cacheCreationTokens: 0 },
    });
    expect(line).toBe('stop=max_tokens blocks=1 chars=55 in=12000 out=4000');
    // The document is under NDA and the reply quotes it: the log carries numbers only.
    expect(line).not.toContain('halls');
    expect(line).not.toContain('Emirates');
  });

  it('still reports what it can when the caller had no usage', () => {
    expect(describeReply({ content: [] })).toBe('stop=none blocks=0 chars=0');
  });
});
