import { describe, expect, it } from 'vitest';
import { proposalFrom, proposedBy, quoteIsFromAPerson, type ProposalContext } from '../propose.js';

/**
 * The agent proposing a knowledge entry — the one path from the agent into anything durable.
 *
 * Everything here is about what the agent CANNOT do. It cannot file shared knowledge, it
 * cannot declare a basis, and above all it cannot file a figure nobody wrote down: the
 * quote has to occur, word for word, in what a person typed in this run. That last one is
 * the whole reason the tool is safe to have, so most of this file is attempts to get a
 * remembered number past it.
 */

const GOAL = 'Price the Kuwait hall. MEW have quoted us 0.0165 USD per kWh for the large-load tariff, fixed to 2028.';
const STEER = 'One more thing: the lenders here will not go past 70% gearing on a merchant tail.';

const ctx = (over: Partial<ProposalContext> = {}): ProposalContext => ({
  modelId: 'case-7',
  client: 'ABC Holdings',
  human: [GOAL, STEER],
  ...over,
});

const figure = (over: Record<string, unknown> = {}) => ({
  kind: 'figure',
  title: 'MEW large-load tariff',
  region: 'kuwait-city',
  path: 'energy.tariffUsdPerKwh',
  value: 0.0165,
  unit: 'USD per kWh',
  validUntil: '2028-01-01',
  source: {
    from: 'MEW, via the owner',
    description: 'Quoted in the run goal',
    format: 'note',
    receivedAt: '2026-10-21',
    quote: 'MEW have quoted us 0.0165 USD per kWh for the large-load tariff',
  },
  ...over,
});

const problems = (args: Record<string, unknown>, c = ctx()): string[] => {
  const p = proposalFrom(args, c);
  return p.ok ? [] : p.problems;
};

describe('what the agent is not allowed to decide', () => {
  it('files under the case\'s client, from the case, never shared', () => {
    const p = proposalFrom(figure(), ctx());
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    expect(p.draft.scope).toEqual({ kind: 'client', client: 'ABC Holdings' });
    expect(p.draft.origin).toEqual({ kind: 'case', modelId: 'case-7' });
  });

  /*
   * The scope is not read from the arguments at all, so there is no value the model can
   * pass that reaches the shared layer. Asserted by passing the arguments that would do it
   * if it were read: a model that had been told the field name would send exactly these.
   */
  it('ignores a scope the model tries to set', () => {
    const p = proposalFrom(figure({ scope: { kind: 'shared' }, origin: { kind: 'direct' }, client: 'someone else' }), ctx());
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    expect(p.draft.scope).toEqual({ kind: 'client', client: 'ABC Holdings' });
    expect(p.draft.origin.kind).toBe('case');
  });

  it('files it as an estimate whatever basis is passed', () => {
    for (const basis of ['published', 'derived', undefined]) {
      const p = proposalFrom(figure({ basis }), ctx());
      expect(p.ok).toBe(true);
      if (p.ok) expect(p.draft.basis).toBe('estimated');
    }
  });

  it('attributes it to the agent and its run, not to the owner', () => {
    const by = proposedBy('run-9', 'roger@example.com');
    expect(by).toContain('agent');
    expect(by).toContain('run-9');
    // The owner is named, because the approver needs to know whose run it was — but not
    // in a way that reads as the owner having written it.
    expect(by).toContain('roger@example.com');
    expect(by.startsWith('roger@example.com')).toBe(false);
  });
});

describe('nothing is filed that nobody wrote', () => {
  it('accepts a passage copied from the goal', () => {
    expect(problems(figure())).toEqual([]);
  });

  it('accepts a passage copied from a steer', () => {
    const statement = {
      kind: 'statement',
      title: 'Gearing ceiling',
      region: 'kuwait-city',
      statement: 'Lenders cap gearing at seventy percent where there is a merchant tail.',
      validUntil: '2027-10-01',
      source: {
        from: 'The owner',
        description: 'Said in a steer',
        format: 'note',
        receivedAt: '2026-10-21',
        quote: 'the lenders here will not go past 70% gearing on a merchant tail',
      },
    };
    expect(problems(statement)).toEqual([]);
  });

  it('refuses a paraphrase, however faithful', () => {
    const q = 'MEW quoted 0.0165 USD/kWh for large loads';
    expect(quoteIsFromAPerson(q, [GOAL])).toBe(false);
    expect(problems(figure({ source: { ...figure().source, quote: q } })).join(' ')).toMatch(/not in anything a person wrote/);
  });

  /*
   * The case the whole gate exists for: a figure the model knows from training, dressed as
   * a quotation. The text is plausible, the citation looks like a citation, and nobody in
   * this run ever said it.
   */
  it('refuses a figure the model remembered rather than read', () => {
    const invented = figure({
      value: 0.029,
      source: {
        from: 'Kahramaa tariff schedule',
        description: 'Industrial tariff table',
        format: 'document',
        receivedAt: '2026-01-01',
        quote: 'Industrial consumers are charged 0.029 USD per kWh under the 2026 schedule',
      },
    });
    expect(problems(invented).join(' ')).toMatch(/not in anything a person wrote/);
  });

  it('refuses a figure that is not in its own quote, even when the quote is real', () => {
    // The passage is verbatim from the goal; the value is not the one in it.
    const wrong = figure({ value: 0.0185 });
    expect(problems(wrong).join(' ')).toMatch(/does not appear in the passage/);
  });

  it('refuses a quote too short to be a passage', () => {
    expect(quoteIsFromAPerson('0.0165 USD', [GOAL])).toBe(false);
    expect(quoteIsFromAPerson('70% gearing', [STEER])).toBe(false);
    // Four words is a passage; three is a token someone could find anywhere.
    expect(quoteIsFromAPerson('not go past 70% gearing', [STEER])).toBe(true);
  });

  it('refuses a missing quote outright', () => {
    const { quote, ...rest } = figure().source as Record<string, unknown>;
    expect(quote).toBeTruthy();
    expect(problems(figure({ source: rest })).join(' ')).toMatch(/Quote the passage/);
  });

  /*
   * Forgiving about typography and nothing else. A model re-typing a person's sentence
   * changes the quote marks, the dash and the spacing; it must not be refused for that,
   * and it must still be refused for changing a word.
   */
  it('reads through case, spacing, curly quotes and dashes', () => {
    const said = 'The client’s board set a 14% hurdle — fixed for the first phase.';
    expect(quoteIsFromAPerson("the client's board set a 14% hurdle - fixed", [said])).toBe(true);
    expect(quoteIsFromAPerson('The  CLIENT’S board   set a 14% hurdle', [said])).toBe(true);
    expect(quoteIsFromAPerson("the client's board set a 15% hurdle - fixed", [said])).toBe(false);
  });

  it('searches every person-written turn, and nothing else', () => {
    expect(quoteIsFromAPerson('not go past 70% gearing', [GOAL])).toBe(false);
    expect(quoteIsFromAPerson('not go past 70% gearing', [GOAL, STEER])).toBe(true);
    expect(quoteIsFromAPerson('not go past 70% gearing', [])).toBe(false);
  });
});

describe('a proposal with nowhere to go', () => {
  it('refuses when the run is on no case', () => {
    expect(problems(figure(), ctx({ modelId: null })).join(' ')).toMatch(/not on a case/);
  });

  it('refuses when the case has no client named, rather than filing it as shared', () => {
    for (const client of [null, '', '   ']) {
      expect(problems(figure(), ctx({ client })).join(' ')).toMatch(/no client named/);
    }
  });
});

describe('what it asks for explicitly', () => {
  it('will not take a region by default, because "every region" is an answer', () => {
    const { region, ...rest } = figure();
    expect(region).toBeTruthy();
    expect(problems(rest).join(' ')).toMatch(/Name the region/);
    const p = proposalFrom(figure({ region: null }), ctx());
    expect(p.ok).toBe(true);
    if (p.ok) expect(p.draft.region).toBeNull();
  });

  it('refuses anything that is neither a figure nor a statement', () => {
    expect(problems(figure({ kind: 'guess' })).join(' ')).toMatch(/figure or a statement/);
  });

  it('reports every problem at once, so a retry is not a guessing game', () => {
    const bad = { kind: 'figure', title: '', value: 0.5, source: { quote: 'two words' } };
    expect(problems(bad, ctx({ modelId: null })).length).toBeGreaterThan(2);
  });
});
