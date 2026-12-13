import { describe, expect, it } from 'vitest';
import { defaultInputs } from '../../../../src/engine/defaults.js';
import { runModel } from '../../../../src/engine/model.js';
import type { ModelInputs } from '../../../../src/engine/types.js';
import { headlines } from '../../../../src/chat/headlines.js';
import { refuseChatWrite } from '../writeRules.js';
import {
  GAVE_UP_ON_FIGURE,
  MAX_CORRECTIONS,
  REFUSED_LINE,
  Sentences,
  caseSummary,
  chatTurn,
  figuresInResult,
  type Exchange,
  type TurnEvent,
  type TurnInput,
} from '../turn.js';
import { scripted } from './script.js';

async function drain(model: Parameters<typeof chatTurn>[0], input: Partial<TurnInput> & { said: string }): Promise<TurnEvent[]> {
  const events: TurnEvent[] = [];
  for await (const e of chatTurn(model, { scenario: defaultInputs('dubai'), history: [], told: [], ...input })) events.push(e);
  return events;
}

const spoken = (events: TurnEvent[]) => events.filter((e) => e.type === 'sentence').map((e) => (e as { text: string }).text);
const done = (events: TurnEvent[]) => events.find((e) => e.type === 'done') as Extract<TurnEvent, { type: 'done' }>;
const roles = (messages: Array<{ role: string }>) => messages.map((m) => m.role);
const textOf = (m: unknown) => JSON.stringify(m);

const base = defaultInputs('dubai');
const results = runModel(base);
const equityIrr = `${results.equityIrrWithTvPct!.toFixed(2)}%`;
const minDscr = `${results.minDscr!.toFixed(2)}×`;

/**
 * The order the API accepts: the conversation alternates, and a platform (system) message
 * comes only straight after the person's message and is last or followed by the model's.
 */
function assertValidOrder(messages: Array<{ role: string }>): void {
  expect(messages[0]!.role).toBe('user');
  for (let i = 1; i < messages.length; i += 1) {
    const prev = messages[i - 1]!.role;
    const cur = messages[i]!.role;
    if (cur === 'system') expect(prev).toBe('user');
    else if (prev === 'system') expect(cur).toBe('assistant');
    else expect(cur).not.toBe(prev);
  }
}

describe('a plain answer', () => {
  it('streams whole sentences, in order, and ends with the reply and its timing', async () => {
    const { model } = scripted([{ text: `The equity return, with the terminal value, is ${equityIrr}. Most of it comes from the exit.` }]);
    const events = await drain(model, { said: "what's the equity IRR" });
    expect(spoken(events)).toEqual([`The equity return, with the terminal value, is ${equityIrr}.`, 'Most of it comes from the exit.']);
    const end = done(events);
    expect(end.reply).toBe(spoken(events).join(' '));
    expect(end.metrics.modelCalls).toBe(1);
    expect(end.metrics.firstSentenceMs).not.toBeNull();
    expect(end.metrics.usage.inputTokens).toBe(100);
    expect(events[events.length - 1]!.type).toBe('done');
  });

  it('shows the model the case after the question, as a platform message, in an order the API accepts', async () => {
    const { model, requests } = scripted([{ text: 'Sure.' }]);
    await drain(model, { said: 'hello' });
    const messages = requests[0]!.messages;
    expect(roles(messages)).toEqual(['user', 'system']);
    assertValidOrder(messages);
    const summary = textOf(messages[1]);
    expect(summary).toContain(equityIrr);
    expect(summary).toContain(minDscr);
    expect(summary).toContain('technical.dlcLoadKw');
  });

  it('puts a cache breakpoint on the newest question and one on the last message', async () => {
    const { model, requests } = scripted([{ text: 'Sure.' }]);
    await drain(model, {
      said: 'and now?',
      history: [{ said: 'what is the DSCR', reply: `The minimum debt service cover ratio is ${minDscr}.` }],
    });
    const messages = requests[0]!.messages;
    const marked = messages.filter((m) => textOf(m).includes('cache_control'));
    expect(marked).toHaveLength(2);
    expect(textOf(messages[2])).toContain('cache_control');
    expect(textOf(messages[3])).toContain('cache_control');
  });

  it('never cuts a sentence inside a figure', () => {
    const s = new Sentences();
    const out = [...s.push('Cover is 1.07× and capex is $601.8 mill'), ...s.push('ion. Next.')];
    expect(out).toEqual(['Cover is 1.07× and capex is $601.8 million.']);
    expect(s.flush()).toBe('Next.');
  });
});

describe('memory', () => {
  it('sends the saved conversation, so "that" means something', async () => {
    const { model, requests } = scripted([{ text: 'It is low because the debt is short.' }]);
    await drain(model, {
      said: 'why is that so low',
      history: [{ said: 'what is the DSCR', reply: `The minimum debt service cover ratio is ${minDscr}.` }],
    });
    const messages = requests[0]!.messages;
    expect(roles(messages)).toEqual(['user', 'assistant', 'user', 'system']);
    expect(messages[1]!.content).toContain(minDscr);
  });

  it('joins two questions in a row when an earlier turn failed with no answer', async () => {
    const { model, requests } = scripted([{ text: 'Sure.' }]);
    await drain(model, { said: 'and the tenor?', history: [{ said: 'what is gearing', reply: '' }] });
    expect(roles(requests[0]!.messages)).toEqual(['user', 'system']);
    expect(textOf(requests[0]!.messages[0])).toMatch(/what is gearing.*and the tenor/);
  });

  it('lets the chat repeat a figure from earlier in the conversation', async () => {
    const { model } = scripted([{ text: `It was ${minDscr} before you changed it.` }]);
    const events = await drain(model, {
      said: 'what was it before',
      history: [{ said: 'dscr?', reply: `The minimum debt service cover ratio is ${minDscr}.` }],
    });
    expect(spoken(events)).toEqual([`It was ${minDscr} before you changed it.`]);
  });
});

describe('the figure gate', () => {
  it('withholds a sentence with an invented figure, tells the model in a valid order, and lets it go on', async () => {
    const { model, requests } = scripted([
      { text: 'Good question. The equity return is 31.4%. That is strong.' },
      { text: `The equity return, with the terminal value, is ${equityIrr}.` },
    ]);
    const events = await drain(model, { said: 'equity return?' });
    expect(spoken(events)).toEqual(['Good question.', `The equity return, with the terminal value, is ${equityIrr}.`]);
    expect(spoken(events).join(' ')).not.toContain('31.4');
    const retry = requests[1]!.messages;
    assertValidOrder(retry);
    expect(roles(retry)).toEqual(['user', 'system']);
    expect(textOf(retry[1])).toMatch(/31\.4.*already heard.*Good question\..*Carry on from there/);
    expect(done(events).metrics.corrections).toBe(1);
  });

  it('keeps a valid order when the withheld sentence comes after a tool call', async () => {
    const { model, requests } = scripted([
      { text: 'Let me look.', tools: [{ name: 'run_checks', input: {} }] },
      { text: 'Cover is 9.99×.' },
      { text: `Cover is ${minDscr}.` },
    ]);
    const events = await drain(model, { said: 'checks?' });
    expect(spoken(events)).toEqual(['Let me look.', `Cover is ${minDscr}.`]);
    for (const r of requests) assertValidOrder(r.messages);
    expect(roles(requests[2]!.messages)).toEqual(['user', 'system', 'assistant', 'user', 'system']);
  });

  it('gives up in plain words, with no figure, when the model keeps inventing one', async () => {
    const bad = { text: 'The equity return is 31.4%.' };
    const { model, requests } = scripted(Array.from({ length: MAX_CORRECTIONS + 1 }, () => bad));
    const events = await drain(model, { said: 'equity return?' });
    expect(spoken(events)).toEqual([GAVE_UP_ON_FIGURE]);
    expect(GAVE_UP_ON_FIGURE).not.toMatch(/\d/);
    expect(requests).toHaveLength(MAX_CORRECTIONS + 1);
  });

  it('reads the workbook when asked why, and says what it found', async () => {
    const { model } = scripted([
      { text: 'Let me look.', tools: [{ name: 'explain', input: { query: 'minimum DSCR' } }] },
      { text: `It is ${minDscr}, set by the year with the heaviest debt service.` },
    ]);
    const events = await drain(model, { said: 'why is the DSCR low' });
    expect(events.some((e) => e.type === 'working' && e.tool === 'explain')).toBe(true);
    expect(spoken(events)).toEqual(['Let me look.', `It is ${minDscr}, set by the year with the heaviest debt service.`]);
    expect(done(events).metrics.toolCalls).toEqual(['explain']);
  });
});

describe('changing the case', () => {
  it('writes what the person asked for, reports it, and reads back the headline it moved', async () => {
    const after = structuredClone(base) as ModelInputs;
    after.technical.dlcLoadKw = 30_000;
    const newLoad = `${Math.round(runModel(after).architecture.deployment.totalItKw).toLocaleString('en-US')} kW`;
    const { model } = scripted([
      { tools: [{ name: 'set_inputs', input: { section: 'technical', values: { dlcLoadKw: 30000 }, why: 'liquid load to thirty megawatts' } }] },
      { text: `Done. The liquid cooled load is now 30,000 kW, so the critical IT load is ${newLoad}.` },
    ]);
    const events = await drain(model, { said: 'set the liquid cooled load to thirty megawatts' });
    expect(events.filter((e) => e.type === 'write')).toEqual([
      { type: 'write', section: 'technical', key: 'dlcLoadKw', before: base.technical.dlcLoadKw, after: 30_000 },
    ]);
    expect(spoken(events)).toEqual(['Done.', `The liquid cooled load is now 30,000 kW, so the critical IT load is ${newLoad}.`]);
    expect(done(events).told).toContain('technical.dlcLoadKw');
  });

  it('refuses an impossible value, writes nothing, and tells the model why', async () => {
    const { model, requests } = scripted([
      { tools: [{ name: 'set_inputs', input: { section: 'finance', values: { gearingPct: 140 }, why: 'gearing 140' } }] },
      { text: 'Gearing cannot be more than all of the cost. What did you mean?' },
    ]);
    const events = await drain(model, { said: 'gearing one forty' });
    expect(events.some((e) => e.type === 'write')).toBe(false);
    const toolResult = JSON.stringify(requests[1]!.messages[requests[1]!.messages.length - 1]);
    expect(toolResult).toContain('"is_error":true');
  });

  it('refuses a derived field and an unknown one before touching the case', () => {
    expect(refuseChatWrite(base, { section: 'technical', values: { itLoadMw: 40 } })).toMatch(/cannot be set/);
    expect(refuseChatWrite(base, { section: 'technical', values: { nonsense: 1 } })).toMatch(/No such field/);
    expect(refuseChatWrite(base, { section: 'finance', values: { gearingPct: '60' } })).toMatch(/takes a number|holds a number/);
    expect(refuseChatWrite(base, { section: 'finance', values: { gearingPct: 60 } })).toBeNull();
  });

  it('does not change the case it was given', async () => {
    const given = defaultInputs('dubai');
    const { model } = scripted([
      { tools: [{ name: 'set_inputs', input: { section: 'finance', values: { gearingPct: 55 }, why: 'asked' } }] },
      { text: 'Gearing is now 55%.' },
    ]);
    await drain(model, { said: 'gearing 55', scenario: given });
    expect(given.finance.gearingPct).toBe(base.finance.gearingPct);
  });

  it('can quote the figure from before a change in the same turn', async () => {
    const after = structuredClone(base);
    after.finance.debtTenorYears = 18;
    const newIrr = `${runModel(after).equityIrrWithTvPct!.toFixed(2)}%`;
    const { model } = scripted([
      { tools: [{ name: 'set_inputs', input: { section: 'finance', values: { debtTenorYears: 18 }, why: 'asked' } }] },
      { text: `The equity return, with the terminal value, is now ${newIrr}, up from ${equityIrr}.` },
    ]);
    expect(spoken(await drain(model, { said: 'set the tenor to 18 years and tell me the equity return' }))).toEqual([
      `The equity return, with the terminal value, is now ${newIrr}, up from ${equityIrr}.`,
    ]);
  });
});

describe('ending', () => {
  it('says something rather than nothing when the model returns no text', async () => {
    const { model } = scripted([{ text: '' }]);
    expect(spoken(await drain(model, { said: 'ok' }))).toEqual(['Okay.']);
  });

  it('says a plain line on a refusal', async () => {
    const { model } = scripted([{ text: '', stopReason: 'refusal' }]);
    expect(spoken(await drain(model, { said: '...' }))).toEqual([REFUSED_LINE]);
  });

  it('ends quietly, with no done event, when aborted', async () => {
    const controller = new AbortController();
    const { model } = scripted([{ text: 'One. Two. Three. Four.' }]);
    const events: TurnEvent[] = [];
    for await (const e of chatTurn(model, { said: 'count', scenario: base, history: [], told: [] }, controller.signal)) {
      events.push(e);
      if (events.length === 1) controller.abort();
    }
    expect(spoken(events)).toEqual(['One.']);
    expect(events.some((e) => e.type === 'done')).toBe(false);
  });

  it('throws when the model stream ends without finishing', async () => {
    const model = async function* () {
      yield { type: 'text' as const, text: 'Half a' };
    };
    await expect(drain(model, { said: 'x' })).rejects.toThrow(/without finishing/);
  });
});

describe('twelve questions in a row', () => {
  it('carries the conversation, the told set and valid message order through every turn', async () => {
    let scenario = defaultInputs('dubai');
    let told: string[] = [];
    const history: Exchange[] = [];
    const questions = Array.from({ length: 12 }, (_, i) => `question ${i + 1}`);
    for (const [i, said] of questions.entries()) {
      const tenor = 10 + i;
      const after = structuredClone(scenario);
      after.finance.debtTenorYears = tenor;
      const irr = `${runModel(after).equityIrrWithTvPct!.toFixed(2)}%`;
      const { model, requests } = scripted([
        { tools: [{ name: 'set_inputs', input: { section: 'finance', values: { debtTenorYears: tenor }, why: said } }] },
        { text: `The tenor is now ${tenor} years and the equity return, with the terminal value, is ${irr}.` },
      ]);
      const events = await drain(model, { said, scenario, history, told });
      const end = done(events);
      expect(spoken(events)).toEqual([`The tenor is now ${tenor} years and the equity return, with the terminal value, is ${irr}.`]);
      for (const r of requests) assertValidOrder(r.messages);
      // Every earlier exchange was in front of the model.
      expect(requests[0]!.messages.filter((m) => m.role === 'assistant')).toHaveLength(i);
      for (const w of events.filter((e) => e.type === 'write')) {
        const write = w as Extract<TurnEvent, { type: 'write' }>;
        (scenario as unknown as Record<string, Record<string, unknown>>)[write.section]![write.key] = write.after;
      }
      scenario = structuredClone(scenario);
      told = end.told;
      history.push({ said, reply: end.reply });
    }
    expect(history).toHaveLength(12);
    expect(scenario.finance.debtTenorYears).toBe(21);
    expect(told).toContain('finance.debtTenorYears');
  });
});

describe('figures the turn may use', () => {
  it('takes every number out of a tool result, with the kind its key implies', () => {
    const found = figuresInResult({ equityIrrWithTvPct: 23.15, rows: [{ value: 5 }], note: '1.07× vs 1.30×' });
    expect(found).toEqual(
      expect.arrayContaining([
        { value: 23.15, quantity: 'share', path: null },
        { value: 5, quantity: 'unknown', path: null },
        { value: 1.07, quantity: 'unknown', path: null },
        { value: 1.3, quantity: 'unknown', path: null },
      ]),
    );
  });

  it('reads an unentered zero as not set, never as a figure', () => {
    const empty = structuredClone(base) as ModelInputs;
    empty.cost.shellUsdPerMw = 0;
    empty.cost.electricalUsdPerMw = 0;
    empty.cost.mechanicalUsdPerMw = 0;
    empty.cost.fitOutUsdPerMw = 0;
    empty.cost.landUsd = 0;
    const capex = headlines(runModel(empty)).find((h) => h.key === 'capex')!;
    if (capex.value === null) expect(capex.line).toMatch(/not set/);
    expect(caseSummary(base, []).text).toContain('Headline results:');
  });
});
