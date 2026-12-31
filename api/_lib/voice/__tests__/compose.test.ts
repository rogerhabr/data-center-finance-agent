import { describe, expect, it } from 'vitest';
import { compose, type Ask } from '../compose.js';
import { BRIEF, sourceOf, turnPrompt } from '../brief.js';

const INPUT = {
  role: 'gate' as const,
  text: "It's what settles the return. It touches one other thing too. Where does the electrical land, per MW?",
  history: ['engine: That cleared 3 things.', 'person: 206.25'],
};

const answering = (reply: string): Ask => async () => reply;

describe('compose', () => {
  it('hands the brief and the turn to the model and admits a clean line', async () => {
    let seen: { system: string; prompt: string } | null = null;
    const ask: Ask = async (system, prompt) => {
      seen = { system, prompt };
      return 'Same reason as before, the return. Where does the electrical land, a megawatt?';
    };
    const out = await compose(INPUT, ask);
    expect(out.spoken).toBe('Same reason as before, the return. Where does the electrical land, a megawatt?');
    expect(out.reason).toBeNull();
    expect(seen!.system).toBe(BRIEF);
    expect(seen!.prompt).toBe(turnPrompt(INPUT));
    expect(seen!.prompt).toContain('PREVIOUSLY SAID:\n- engine: That cleared 3 things.\n- person: 206.25');
  });
  it('strips the quotes a model wraps a line in before judging it', async () => {
    const out = await compose(INPUT, answering('"Where does the electrical land, a megawatt?"'));
    expect(out.spoken).toBe('Where does the electrical land, a megawatt?');
  });
  it('refuses a line the guard refuses, and says why and what was said', async () => {
    const out = await compose(INPUT, answering('It moves 4 things. Where does the electrical land, a megawatt?'));
    expect(out.spoken).toBeNull();
    expect(out.reason).toMatch(/^refused \(figure not on screen: 4\): It moves 4 things/);
  });
  it('turns a model error into a null line rather than a throw', async () => {
    const out = await compose(INPUT, async () => { throw new Error('overloaded'); });
    expect(out).toMatchObject({ spoken: null, reason: 'overloaded' });
  });
  it('gives up at the budget and says so', async () => {
    const slow: Ask = (_s, _p, signal) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('aborted')));
    });
    const out = await compose(INPUT, slow, 30);
    expect(out.spoken).toBeNull();
    expect(out.reason).toBe('timeout');
    expect(out.ms).toBeGreaterThanOrEqual(25);
  });
  it("lets an acknowledgement repeat the person's own figure and nothing else", () => {
    const ack = { role: 'agent' as const, text: 'Okay, $206.25/kW-month.', history: ['gate: What is the price?', 'person: 206.25 dollars'] };
    expect(sourceOf(ack)).toContain('person: 206.25 dollars');
    const gate = { ...ack, role: 'gate' as const };
    expect(sourceOf(gate)).not.toContain('person:');
  });
});
