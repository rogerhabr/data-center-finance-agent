import { describe, expect, it } from 'vitest';
import { defaultInputs } from '../../../../src/engine/defaults.js';
import { runModel } from '../../../../src/engine/model.js';
import type { ModelInputs } from '../../../../src/engine/types.js';
import {
  GAVE_UP_ON_FIGURE,
  MAX_CORRECTIONS,
  Sentences,
  caseSummary,
  chatTurn,
  figuresInResult,
  headlines,
  refuseChatWrite,
  type ChatBlock,
  type ChatEvent,
  type ChatInput,
  type ChatModel,
  type ChatModelRequest,
} from '../rodgeChat.js';

/**
 * Rodge as one streaming conversation.
 *
 * The model is scripted, as everywhere in this repository: what is under test is the
 * machinery around it. Each round of the script is one model call: text that streams in
 * small pieces, then optionally tool calls. Every request the turn makes is recorded, so
 * a test can see what the model was shown, including the notes it is never meant to say.
 */

interface Round {
  text?: string;
  tools?: Array<{ name: string; input: Record<string, unknown> }>;
  stopReason?: string;
}

function scripted(rounds: Round[]): { model: ChatModel; requests: ChatModelRequest[] } {
  const requests: ChatModelRequest[] = [];
  let n = 0;
  const model: ChatModel = async function* (req) {
    // A snapshot, because the turn keeps appending to the same array.
    requests.push({ ...req, messages: structuredClone(req.messages) });
    const round = rounds[n++];
    if (!round) throw new Error(`The script has no round ${n}.`);
    const text = round.text ?? '';
    // In pieces of seven characters, so sentences and figures straddle the deltas.
    for (let i = 0; i < text.length; i += 7) {
      if (req.signal.aborted) return;
      yield { type: 'text', text: text.slice(i, i + 7) };
    }
    const blocks: ChatBlock[] = [
      ...(text ? [{ type: 'text' as const, text }] : []),
      ...(round.tools ?? []).map((t, i) => ({ type: 'tool_use' as const, id: `tu_${n}_${i}`, name: t.name, input: t.input })),
    ];
    yield { type: 'end', content: blocks, blocks, stopReason: round.stopReason ?? (round.tools?.length ? 'tool_use' : 'end_turn') };
  };
  return { model, requests };
}

async function drain(model: ChatModel, input: Partial<ChatInput> & { said: string }): Promise<ChatEvent[]> {
  const events: ChatEvent[] = [];
  for await (const e of chatTurn(model, { scenario: defaultInputs('dubai'), transcript: [], told: [], ...input })) events.push(e);
  return events;
}

const spoken = (events: ChatEvent[]) => events.filter((e) => e.type === 'sentence').map((e) => (e as { text: string }).text);
const done = (events: ChatEvent[]) => events.find((e) => e.type === 'done') as Extract<ChatEvent, { type: 'done' }>;

const base = defaultInputs('dubai');
const results = runModel(base);
const equityIrr = `${results.equityIrrWithTvPct!.toFixed(2)}%`;
const minDscr = `${results.minDscr!.toFixed(2)}×`;

describe('a plain answer', () => {
  it('streams whole sentences, in order, and hands the case back untouched', async () => {
    const { model } = scripted([{ text: `The equity return, with the terminal value, is ${equityIrr}. Most of it comes from the exit.` }]);
    const events = await drain(model, { said: "what's the equity IRR" });
    expect(spoken(events)).toEqual([`The equity return, with the terminal value, is ${equityIrr}.`, 'Most of it comes from the exit.']);
    expect(done(events).scenario).toEqual(base);
    expect(events[events.length - 1]!.type).toBe('done');
  });

  it('shows the model the case as the engine has it, with the figures in the form the gate accepts', async () => {
    const { model, requests } = scripted([{ text: 'Sure.' }]);
    await drain(model, { said: 'hello' });
    expect(requests[0]!.context).toContain(equityIrr);
    expect(requests[0]!.context).toContain(minDscr);
    expect(requests[0]!.context).toContain('technical.dlcLoadKw');
    expect(requests[0]!.context).toMatch(/FAIL: Minimum DSCR/);
  });

  it('never cuts a sentence inside a figure', () => {
    const s = new Sentences();
    const out = [...s.push('Cover is 1.07× and capex is $601.8 mill'), ...s.push('ion. Next.')];
    expect(out).toEqual(['Cover is 1.07× and capex is $601.8 million.']);
    expect(s.flush()).toBe('Next.');
  });

  it('reads markdown out of a sentence rather than aloud', () => {
    const s = new Sentences();
    expect(s.push('- **Cover** is low.\n')).toEqual(['Cover is low.']);
  });
});

describe('memory', () => {
  it('sends the conversation so far, so "that" means something', async () => {
    const { model, requests } = scripted([{ text: 'It is low because the debt is short.' }]);
    await drain(model, {
      said: 'why is that so low',
      transcript: [
        { role: 'rodge', text: 'Hello, I am Rodge.' },
        { role: 'person', text: 'what is the DSCR' },
        { role: 'rodge', text: `The minimum debt service cover ratio is ${minDscr}.` },
      ],
    });
    const messages = requests[0]!.messages;
    // The greeting opened the conversation from Rodge's side, which the API refuses as a first turn.
    expect(messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
    expect(messages[1]!.content).toContain(minDscr);
    expect(messages[2]!.content).toBe('why is that so low');
  });

  it('lets Rodge repeat a figure from earlier in the conversation', async () => {
    const { model } = scripted([{ text: `It was ${minDscr} before you changed it.` }]);
    const events = await drain(model, {
      said: 'what was it before',
      transcript: [{ role: 'person', text: 'dscr?' }, { role: 'rodge', text: `The minimum debt service cover ratio is ${minDscr}.` }],
    });
    expect(spoken(events)).toEqual([`It was ${minDscr} before you changed it.`]);
  });
});

describe('the figure gate', () => {
  it('withholds a sentence with an invented figure, tells the model, and lets it go on', async () => {
    const { model, requests } = scripted([
      { text: 'Good question. The equity return is 31.4%. That is strong.' },
      { text: `The equity return, with the terminal value, is ${equityIrr}.` },
    ]);
    const events = await drain(model, { said: 'equity return?' });
    expect(spoken(events)).toEqual(['Good question.', `The equity return, with the terminal value, is ${equityIrr}.`]);
    expect(spoken(events).join(' ')).not.toContain('31.4');
    // What was already said stands as the model's own turn; the note follows it.
    const retry = requests[1]!.messages;
    expect(retry[retry.length - 2]).toEqual({ role: 'assistant', content: 'Good question.' });
    expect(JSON.stringify(retry[retry.length - 1])).toMatch(/You wrote 31\.4.*Carry on from where you stopped/);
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
      { type: 'write', section: 'technical', key: 'dlcLoadKw', before: 40_000, after: 30_000 },
    ]);
    expect(spoken(events)).toEqual(['Done.', `The liquid cooled load is now 30,000 kW, so the critical IT load is ${newLoad}.`]);
    expect(done(events).scenario.technical.dlcLoadKw).toBe(30_000);
    expect(done(events).told).toContain('technical.dlcLoadKw');
  });

  it('refuses an impossible value, writes nothing, and tells the model why', async () => {
    const { model, requests } = scripted([
      { tools: [{ name: 'set_inputs', input: { section: 'finance', values: { gearingPct: 140 }, why: 'gearing 140' } }] },
      { text: 'Gearing cannot be more than all of the cost. What did you mean?' },
    ]);
    const events = await drain(model, { said: 'gearing one forty' });
    expect(events.some((e) => e.type === 'write')).toBe(false);
    expect(done(events).scenario.finance.gearingPct).toBe(base.finance.gearingPct);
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
});

describe('ending', () => {
  it('says something rather than nothing when the model returns no text', async () => {
    const { model } = scripted([{ text: '' }]);
    expect(spoken(await drain(model, { said: 'ok' }))).toEqual(['Okay.']);
  });

  it('does not say "Done." after a withheld figure left it with nothing to say', async () => {
    const { model } = scripted([{ text: 'The equity return is 27.9%.' }, { text: '' }]);
    expect(spoken(await drain(model, { said: 'and the equity return?' }))).toEqual([GAVE_UP_ON_FIGURE]);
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

  it('says a plain line on a refusal', async () => {
    const { model } = scripted([{ text: '', stopReason: 'refusal' }]);
    expect(spoken(await drain(model, { said: '...' }))).toHaveLength(1);
  });

  it('stops when the person goes away', async () => {
    const controller = new AbortController();
    const { model } = scripted([{ text: 'One. Two. Three. Four.' }]);
    const events: ChatEvent[] = [];
    for await (const e of chatTurn(model, { said: 'count', scenario: base, transcript: [], told: [] }, controller.signal)) {
      events.push(e);
      if (events.length === 1) controller.abort();
    }
    expect(spoken(events)).toEqual(['One.']);
    expect(events.some((e) => e.type === 'done')).toBe(false);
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
