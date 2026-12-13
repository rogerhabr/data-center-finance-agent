import { describe, expect, it } from 'vitest';
import { defaultInputs, withDerivedInputs } from '../../../../src/engine/defaults.js';
import type { ModelInputs } from '../../../../src/engine/types.js';
import type { ModelCall } from '../stepper.js';
import {
  INTAKE_SYSTEM,
  MAX_RETRIES,
  OPENING_PROMPT,
  impossibleFor,
  intake,
  refuseWrite,
  stillNeeded,
  writableBlock,
} from '../converseIntake.js';

/**
 * One turn of the rebuilt intake.
 *
 * The model is scripted, as everywhere else in this repository: what is under test is the
 * machinery around it, never what a model happened to say today. Three properties carry
 * the rebuild, and each failed in the version this replaces — a turn may say a figure it
 * was given, may not say one it invented, and may not declare itself finished on a case
 * that is not.
 */

/** A model that returns each scripted reply in turn, and records what it was asked. */
function scripted(...replies: unknown[]): { call: ModelCall; asked: string[]; systems: string[] } {
  const asked: string[] = [];
  const systems: string[] = [];
  let i = 0;
  const call: ModelCall = async (req) => {
    systems.push(req.system ?? '');
    const last = req.messages[req.messages.length - 1];
    asked.push(typeof last?.content === 'string' ? last.content : '');
    const reply = replies[Math.min(i, replies.length - 1)];
    i += 1;
    return { content: [{ type: 'text', text: typeof reply === 'string' ? reply : JSON.stringify(reply) }] };
  };
  return { call, asked, systems };
}

const dubai = (): ModelInputs => {
  const base = defaultInputs('dubai');
  return withDerivedInputs({
    ...base,
    technical: { ...base.technical, dlcLoadKw: 0, airLoadKw: 0 },
  });
};

const run = (
  model: { call: ModelCall },
  over: { said?: string; told?: string[]; scenario?: ModelInputs } = {},
) =>
  intake(model, {
    said: over.said ?? 'hello',
    scenario: over.scenario ?? dubai(),
    transcript: [],
    told: over.told ?? [],
  });

describe('taking down what was said', () => {
  it('takes several fields from one sentence and records what it was told', async () => {
    const scenario = dubai();
    const r = await run(
      scripted({
        say: 'Dubai, forty megawatts, mostly liquid. What is it called?',
        writes: [
          { section: 'technical', key: 'region', value: 'dubai' },
          { section: 'technical', key: 'dlcLoadKw', value: 36_000 },
          { section: 'technical', key: 'airLoadKw', value: 4_000 },
        ],
        ready: false,
      }),
      { said: 'Dubai, 40 megawatts, mostly liquid cooled', scenario },
    );

    expect(r.kind).toBe('turn');
    if (r.kind !== 'turn') return;
    expect(scenario.technical.dlcLoadKw).toBe(36_000);
    // The ledger's record: three paths now stated by the person, not merely populated.
    expect(r.told).toEqual(
      expect.arrayContaining(['technical.region', 'technical.dlcLoadKw', 'technical.airLoadKw']),
    );
  });

  it('says a figure it was just given, which the version before this could not', async () => {
    // The sentence the digit ban made impossible. It is the read-back, and it is the only
    // way a misheard figure is ever caught.
    const r = await run(
      scripted({
        say: 'Forty megawatts, all of it liquid. Noted.',
        writes: [{ section: 'technical', key: 'dlcLoadKw', value: 40_000 }],
        ready: false,
      }),
      { said: '40 megawatts, all liquid' },
    );
    expect(r.kind).toBe('turn');
    if (r.kind !== 'turn') return;
    expect(r.say).toContain('Forty megawatts');
  });
});

describe('a figure nobody gave it', () => {
  it('is asked for again rather than shown, and the second reply stands', async () => {
    const model = scripted(
      // An annual revenue arrived at by arithmetic: the exact thing the digit ban existed
      // to stop, and it still does not get through.
      { say: 'That is about $67.7 million a year.', writes: [], ready: false },
      { say: 'Noted. How is it cooled?', writes: [], ready: false },
    );
    const r = await run(model, { said: 'forty megawatts' });

    expect(r.kind).toBe('turn');
    if (r.kind !== 'turn') return;
    expect(r.say).toBe('Noted. How is it cooled?');
    // Two calls, and the second one carried the correction — a retry that did not say
    // what was wrong would produce the same turn again.
    expect(model.asked).toHaveLength(2);
    expect(model.asked[1]).toContain('67.7');
  });

  it('gives up after a bounded number of tries rather than spinning', async () => {
    const model = scripted({ say: 'About $67.7 million a year.', writes: [], ready: false });
    const r = await run(model, { said: 'forty megawatts' });
    expect(r.kind).toBe('refused');
    expect(model.asked.length).toBe(MAX_RETRIES + 1);
  });

  it('never writes a field from a turn that was thrown away', async () => {
    // The write and the sentence stand or fall together. A turn whose prose was refused
    // must not leave its figures in the case, or a rejected turn silently edits the model.
    const scenario = dubai();
    const model = scripted({
      say: 'About $67.7 million a year.',
      writes: [{ section: 'technical', key: 'dlcLoadKw', value: 40_000 }],
      ready: false,
    });
    const r = await run(model, { said: 'forty megawatts', scenario });
    expect(r.kind).toBe('refused');
    expect(scenario.technical.dlcLoadKw).toBe(0);
  });
});

describe('a write the engine cannot hold', () => {
  it('is handed back to the model, not shown to the person as a dead end', async () => {
    const model = scripted(
      { say: 'Noted.', writes: [{ section: 'technical', key: 'notAField', value: 1 }], ready: false },
      { say: 'Noted. Where is it?', writes: [], ready: false },
    );
    const r = await run(model);
    expect(r.kind).toBe('turn');
    expect(model.asked[1]).toContain('notAField');
  });

  it('refuses a share above a hundred', () => {
    expect(refuseWrite({ section: 'finance', key: 'gearingPct', value: 300 })).toContain('share');
    expect(impossibleFor('%', 300)).toContain('above a hundred');
  });
});

describe('finishing', () => {
  it('is refused when the model claims it on a case that is not ready', async () => {
    // The model's word is not the test. On a case with no load and no revenue basis,
    // "ready" is a cost estimate claiming to be a valuation.
    const r = await run(
      scripted({ say: 'That is everything I need.', writes: [], ready: true }),
      { told: ['technical.region'] },
    );
    expect(r.kind).toBe('turn');
    if (r.kind !== 'turn') return;
    expect(r.ready).toBe(false);
  });

  it('is allowed once the essentials are genuinely there', async () => {
    const base = defaultInputs('dubai');
    const scenario = withDerivedInputs({
      ...base,
      technical: { ...base.technical, dlcLoadKw: 40_000 },
      commercial: { ...base.commercial, priceUsdPerKwMonth: 140 },
    });
    const r = await run(scripted({ say: 'That is enough to run it.', writes: [], ready: true }), {
      scenario,
      told: ['technical.region', 'technical.dlcLoadKw', 'commercial.priceUsdPerKwMonth'],
    });
    expect(r.kind).toBe('turn');
    if (r.kind !== 'turn') return;
    expect(r.ready).toBe(true);
  });

  it('does not finish on its own while the model is still going', async () => {
    const base = defaultInputs('dubai');
    const scenario = withDerivedInputs({
      ...base,
      technical: { ...base.technical, dlcLoadKw: 40_000 },
      commercial: { ...base.commercial, priceUsdPerKwMonth: 140 },
    });
    const r = await run(scripted({ say: 'And the land?', writes: [], ready: false }), {
      scenario,
      told: ['technical.region', 'technical.dlcLoadKw', 'commercial.priceUsdPerKwMonth'],
    });
    expect(r.kind).toBe('turn');
    if (r.kind !== 'turn') return;
    expect(r.ready).toBe(false);
  });
});

describe('what the model is shown', () => {
  it('carries the outstanding needs, and drops them as they are answered', async () => {
    const model = scripted({ say: 'Noted.', writes: [], ready: false });
    await run(model, { told: [] });
    expect(model.systems[0]).toContain('where the site is');
    expect(model.systems[0]).toContain('[essential]');

    const later = scripted({ say: 'Noted.', writes: [], ready: false });
    await run(later, { told: ['technical.region'] });
    expect(later.systems[0]).not.toContain('where the site is');
  });

  it('no longer bans digits, and says the figures are checked instead', () => {
    // The instruction that produced the stall, gone — and replaced rather than dropped.
    expect(INTAKE_SYSTEM).not.toContain('MAY NOT WRITE A NUMBER');
    expect(INTAKE_SYSTEM).toMatch(/only figures you were just given or that the case already holds/i);
  });

  it('shows the spine with its values and the rest by name only', () => {
    const block = writableBlock(dubai());
    expect(block).toContain('technical.dlcLoadKw');
    expect(block).toContain('now:');
    // A hundred fields with their current values is a schema dump; the long tail is
    // reachable without being pasted into every turn.
    expect(block).toContain('Also writable');
    expect(block.split('now:').length - 1).toBeLessThan(30);
  });
});

describe('what is still outstanding, for the screen', () => {
  it('names topics in words, not field paths', () => {
    const left = stillNeeded(dubai(), ['technical.region']);
    expect(left.join(' ')).toContain('IT load');
    expect(left.join(' ')).not.toContain('technical.');
  });
});

describe('reading a figure back', () => {
  it('is required of every turn that records one', async () => {
    /*
     * The guard that replaced the composer hold.
     *
     * A spoken answer carrying a figure used to stop and wait for a keypress, because the
     * recogniser confuses forty and fourteen and a figure nobody read is the thing this
     * project exists to prevent. The conversation now carries that check instead, which
     * only works if the instruction is actually there — so it is pinned here rather than
     * left to whoever edits the prompt next.
     */
    expect(INTAKE_SYSTEM).toMatch(/ALWAYS READ A FIGURE BACK IN THE TURN YOU RECORD IT/);
    expect(INTAKE_SYSTEM).toMatch(/forty and fourteen/i);
    // And said in passing rather than as a question of its own, or every turn becomes a
    // confirmation prompt and the conversation is a form again by another route.
    expect(INTAKE_SYSTEM).toMatch(/never "I have recorded/i);
  });

  it('lets a turn say the figure it just wrote', async () => {
    // The mechanism behind the guard: writes land on the staged case before the prose is
    // checked, so a read-back of what was just recorded founds itself. Without this
    // ordering the instruction above would produce a refusal on every numeric turn.
    const scenario = dubai();
    const r = await run(
      scripted({
        say: 'Fifteen megawatts in Abu Dhabi. Is it liquid cooled?',
        writes: [{ section: 'technical', key: 'dlcLoadKw', value: 15_000 }],
        ready: false,
      }),
      { said: 'we are building a 15 megawatt data centre in Abu Dhabi', scenario },
    );
    expect(r.kind).toBe('turn');
    if (r.kind !== 'turn') return;
    expect(r.say).toContain('Fifteen megawatts');
    expect(scenario.technical.dlcLoadKw).toBe(15_000);
  });
});

describe('a second turn, as the browser now sends it', () => {
  it('opens on the person, then reads its own question, then the answer', async () => {
    const seen: Array<{ messages: Array<{ role: string; content: unknown }>; quick?: boolean }> = [];
    const call: ModelCall = async (req) => {
      seen.push({ messages: req.messages as never, quick: req.quick });
      return { content: [{ type: 'text', text: JSON.stringify({ say: 'Noted. Liquid cooled?', writes: [], ready: false }) }] };
    };
    const r = await intake(
      { call },
      {
        said: 'Dubai, forty megawatts',
        scenario: dubai(),
        transcript: [{ role: 'rodge', text: 'Where is the site?' }],
        told: [],
      },
    );
    expect(r.kind).toBe('turn');
    expect(seen[0]!.messages).toEqual([
      { role: 'user', content: OPENING_PROMPT },
      { role: 'assistant', content: 'Where is the site?' },
      { role: 'user', content: 'Dubai, forty megawatts' },
    ]);
  });

  it('asks for a quick turn, because somebody is waiting at the field', async () => {
    let quick: boolean | undefined;
    const call: ModelCall = async (req) => {
      quick = req.quick;
      return { content: [{ type: 'text', text: JSON.stringify({ say: 'Where is the site?', writes: [], ready: false }) }] };
    };
    await run({ call }, { said: '' });
    expect(quick).toBe(true);
  });
});
