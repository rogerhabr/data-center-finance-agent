import { describe, expect, it } from 'vitest';
import { createEchoGuard, isBargeCommand, overlapRatio } from '../echo.js';

/** A clock the test drives, so the tail window is exercised rather than waited out. */
function at(start = 1_000_000) {
  let now = start;
  return { now: () => now, tick: (ms: number) => (now += ms) };
}

describe('isBargeCommand', () => {
  it('recognises the ways people say be quiet', () => {
    for (const said of ['stop', 'Stop!', 'wait', 'hold on', 'enough', 'never mind', 'shush']) {
      expect(isBargeCommand(said), said).toBe(true);
    }
  });

  it('does not take a sentence for a command because it opens with one', () => {
    expect(isBargeCommand('stop the run and set the load to 60 MW')).toBe(false);
    expect(isBargeCommand('wait until the covenant clears before gearing it')).toBe(false);
  });

  it('is empty-safe', () => {
    expect(isBargeCommand('')).toBe(false);
    expect(isBargeCommand('   ')).toBe(false);
  });
});

describe('overlapRatio', () => {
  it('is one where every word was being said', () => {
    expect(overlapRatio('the load is fifty megawatts', 'the load is fifty megawatts at the meter')).toBe(1);
  });

  /* What matters is which side of the 0.6 threshold it lands on, not the figure itself. */
  it('falls below the echo threshold as the reader contributes words of their own', () => {
    expect(overlapRatio('make it sixty megawatts', 'the load is fifty megawatts at the meter')).toBeLessThan(0.6);
    expect(overlapRatio('what happens if we gear it harder', 'the load is fifty megawatts')).toBeLessThan(0.6);
  });

  it('matches a figure however either side spelt it', () => {
    expect(overlapRatio('one point four five times', '1.45 times')).toBe(1);
    expect(overlapRatio('1.45 times', 'one point four five times')).toBe(1);
    expect(overlapRatio('fifty megawatts', '50 megawatts')).toBe(1);
  });

  it('matches an acronym the agent spells out against the word the recogniser returns', () => {
    expect(overlapRatio('minimum dscr', 'Minimum D S C R')).toBe(1);
    expect(overlapRatio('effective pue falls', 'Effective P U E falls')).toBe(1);
  });

  it('ignores case and punctuation, as the typed path does', () => {
    expect(overlapRatio('Fifty, megawatts!', 'fifty megawatts')).toBe(1);
  });

  it('is zero on nothing heard', () => {
    expect(overlapRatio('', 'anything')).toBe(0);
  });
});

describe('createEchoGuard', () => {
  it('treats the agent’s own sentence as echo while it is being said', () => {
    const guard = createEchoGuard();
    guard.spoke('Minimum D S C R falls from 1.45 times to 1.12 times.');
    expect(guard.isEcho('minimum dscr falls from one point four five times')).toBe(true);
  });

  it('lets an interruption through that brings its own words', () => {
    const guard = createEchoGuard();
    guard.spoke('Minimum D S C R falls from 1.45 times to 1.12 times.');
    expect(guard.isEcho('make it sixty megawatts instead')).toBe(false);
  });

  /*
   * The rule that cannot be got wrong: a gate answer is never swallowed. These are checked
   * against the same closed sets the typed path uses, so one surface cannot drift from the
   * other on what counts as an answer.
   */
  it('never suppresses a bare yes or no, whatever is being said', () => {
    const guard = createEchoGuard();
    guard.spoke('Yes, no, approve, decline — every one of these words is being said aloud.');
    for (const answer of ['yes', 'no', 'Yes.', 'nope', 'go ahead', 'approve', 'decline']) {
      expect(guard.isEcho(answer), answer).toBe(false);
    }
  });

  it('never suppresses a command to stop, even when the agent is saying that word', () => {
    const guard = createEchoGuard();
    guard.spoke('The run will stop and wait for you.');
    expect(guard.isEcho('stop')).toBe(false);
    expect(guard.isEcho('wait')).toBe(false);
  });

  /*
   * The price of treating every figure as one token, and the reason it is worth paying: the
   * reader's commonest interruption is a different number, which would otherwise look exactly
   * like the number the agent had just finished saying.
   */
  it('lets a short change of figure through, though it matches word for word', () => {
    const guard = createEchoGuard();
    guard.spoke('The load is fifty megawatts at the meter.');
    expect(guard.isEcho('sixty megawatts')).toBe(false);
    expect(guard.isEcho('make it sixty')).toBe(false);
  });

  it('still catches a long sentence of the agent’s own, figures and acronyms included', () => {
    const guard = createEchoGuard();
    guard.spoke('Minimum D S C R falls from 1.45 times to 1.12 times.');
    expect(guard.isEcho('minimum dscr falls from one point four five times to one point one two times')).toBe(true);
    expect(guard.isEcho('minimum dscr falls from 1.45 times')).toBe(true);
  });

  it('says nothing is echo before anything has been spoken', () => {
    const guard = createEchoGuard();
    expect(guard.isEcho('the load is fifty megawatts')).toBe(false);
  });

  it('keeps catching the echo for a moment after the sentence ends', () => {
    const clock = at();
    const guard = createEchoGuard(clock.now);
    guard.spoke('The load is fifty megawatts at the meter.');
    guard.finished();
    clock.tick(1500);
    expect(guard.isEcho('the load is fifty megawatts')).toBe(true);
  });

  it('stops catching it once the lag could not explain it', () => {
    const clock = at();
    const guard = createEchoGuard(clock.now);
    guard.spoke('The load is fifty megawatts at the meter.');
    guard.finished();
    clock.tick(4000);
    expect(guard.isEcho('the load is fifty megawatts')).toBe(false);
  });

  it('remembers across the sentences of one answer', () => {
    const guard = createEchoGuard();
    guard.spoke('Running the engine.');
    guard.spoke('Minimum D S C R falls to 1.12 times.');
    expect(guard.isEcho('running the engine')).toBe(true);
    expect(guard.isEcho('minimum dscr falls to one point one two times')).toBe(true);
  });

  /*
   * Without this the guard becomes a gag: a run speaks a line per step, and overlap against
   * several hundred words of accumulated finance vocabulary approaches one for anything a
   * reader might say about the case.
   */
  it('drops speech too old to still be echoing, rather than hoarding it', () => {
    const clock = at();
    const guard = createEchoGuard(clock.now);
    guard.spoke('The load is fifty megawatts at the meter.');
    guard.finished();
    clock.tick(10_000);
    guard.spoke('Running the engine.');
    expect(guard.isEcho('the load is fifty megawatts')).toBe(false);
    expect(guard.isEcho('running the engine')).toBe(true);
  });

  it('keeps what it remembers bounded over a long run', () => {
    const guard = createEchoGuard();
    for (let i = 0; i < 200; i += 1) guard.spoke(`Step ${i}: running the engine and the checks.`);
    expect(guard.isEcho('what price holds a twelve per cent equity return')).toBe(false);
  });

  it('forgets when the slate is cleared', () => {
    const guard = createEchoGuard();
    guard.spoke('The load is fifty megawatts.');
    guard.clear();
    expect(guard.isEcho('the load is fifty megawatts')).toBe(false);
  });
});
