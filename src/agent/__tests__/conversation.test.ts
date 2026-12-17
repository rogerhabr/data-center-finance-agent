import { describe, expect, it } from 'vitest';
import { isBareAssent, isBareRefusal, queuedButWaiting, turnFor, type RunState } from '../conversation.js';

describe('where the words go', () => {
  it('makes the first thing said the goal of a new run', () => {
    expect(turnFor('Model a 50 MW hall in Dubai at 140 kW a rack', null))
      .toEqual({ kind: 'start', goal: 'Model a 50 MW hall in Dubai at 140 kW a rack' });
  });

  it('starts a new run after the last one settled, on every settled state', () => {
    for (const state of ['done', 'failed', 'cancelled'] as RunState[]) {
      expect(turnFor('now try it at 60 MW', state).kind).toBe('start');
    }
  });

  it('steers a run that is working', () => {
    for (const state of ['queued', 'running'] as RunState[]) {
      expect(turnFor('use the Vera Rubin rack power instead', state))
        .toEqual({ kind: 'steer', text: 'use the Vera Rubin rack power instead' });
    }
  });

  it('says nothing was said rather than sending an empty turn', () => {
    expect(turnFor('   ', 'running')).toEqual({ kind: 'nothing', why: 'nothing was said' });
    expect(turnFor('', null).kind).toBe('nothing');
  });

  it('trims what it sends', () => {
    expect(turnFor('  raise the tariff  ', 'running')).toEqual({ kind: 'steer', text: 'raise the tariff' });
  });
});

describe('answering a gate', () => {
  it('reads a bare yes as approval, however it is written', () => {
    for (const yes of ['yes', 'Yes', 'YES!', 'yes, please', 'go ahead', 'Do it.', 'approve', 'ok then']) {
      expect(turnFor(yes, 'awaiting_approval')).toEqual({ kind: 'decide', approve: true, then: null });
    }
  });

  it('reads a bare no as refusal', () => {
    for (const no of ['no', 'No.', 'nope', 'no thanks', 'reject', 'leave it']) {
      expect(turnFor(no, 'awaiting_approval')).toEqual({ kind: 'decide', approve: false, then: null });
    }
  });

  /*
   * The case this module exists for. Approving "yes, but make it 60 MW" would apply the
   * parked change and silently discard the instruction that came with it.
   */
  it('never reads assent carrying an instruction as approval', () => {
    for (const mixed of [
      'yes, but make it 60 MW',
      'ok but use the Vera Rubin figure',
      'go ahead and also raise the tariff',
      'yes if the covenant still clears',
    ]) {
      expect(turnFor(mixed, 'awaiting_approval')).toEqual({ kind: 'steer', text: mixed });
    }
  });

  it('declines and carries the instruction when a refusal leads a sentence', () => {
    expect(turnFor('no, make it 60 MW instead', 'awaiting_approval'))
      .toEqual({ kind: 'decide', approve: false, then: 'make it 60 MW instead' });
    expect(turnFor("don't — use the published tariff", 'awaiting_approval'))
      .toEqual({ kind: 'decide', approve: false, then: 'use the published tariff' });
  });

  it('never carries an instruction on an approval', () => {
    for (const state of ['awaiting_approval'] as RunState[]) {
      for (const utterance of ['yes', 'go ahead', 'yes, but make it 60 MW']) {
        const turn = turnFor(utterance, state);
        if (turn.kind === 'decide' && turn.approve) expect(turn.then).toBeNull();
      }
    }
  });

  it('steers a question asked at a gate rather than guessing an answer', () => {
    expect(turnFor('what would that change?', 'awaiting_approval'))
      .toEqual({ kind: 'steer', text: 'what would that change?' });
  });

  it('does not read a word that merely contains no, such as "nothing"', () => {
    expect(turnFor('nothing else, thanks', 'awaiting_approval').kind).toBe('steer');
    expect(isBareRefusal('nothing')).toBe(false);
  });

  it('reads assent and refusal only as whole utterances', () => {
    expect(isBareAssent('yes')).toBe(true);
    expect(isBareAssent('yes and raise the tariff')).toBe(false);
    expect(isBareRefusal('no')).toBe(true);
    expect(isBareRefusal('no because the tariff is wrong')).toBe(false);
  });
});

describe('what the reader is told', () => {
  it('says a steer at a gate is queued and not yet read', () => {
    expect(queuedButWaiting('awaiting_approval')).toBe(true);
  });

  it('says nothing of the sort while the run is actually working', () => {
    for (const state of ['queued', 'running', 'done', null] as (RunState | null)[]) {
      expect(queuedButWaiting(state)).toBe(false);
    }
  });
});
