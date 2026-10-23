import { blankInputs, withDerivedInputs } from '../../engine/defaults.js';
import { writeField } from '../../engine/ledger.js';
import { runModel } from '../../engine/model.js';
import type { ModelInputs } from '../../engine/types.js';
import { idleInterview } from '../interview.js';
import { interpret, respond, type Reply, type Session } from '../voice.js';

/**
 * Roger's Kuwait City session, 2026-10-16, as a fixture: the utterances exactly as the
 * recogniser delivered them, and a driver that replays them through the parser applying
 * what Rodge writes, as the app does. Kept out of the test file so a script can replay it
 * too. See kuwaitSession.test.ts for what it exposed.
 */

export const SESSION: readonly string[] = [
  'build me a model',
  'Kuwait City',
  '6.5 megawatt',
  '70%',
  '70%',
  'for an over 3',
  'keep',
  '7 7 years',
  '200 and 5 Dollars per kilowatt',
  '100%',
  '7 years',
  '100%',
  'Keep keep it',
  '80%',
  'hello',
  'pavata',
  '6.5%',
  'seven years',
  '15%',
  'Facebook',
  'go back',
  '15%',
  '7 years',
  '7 years',
  'go back to the exit here',
  '7 years',
  'yes',
  'can you tell me what is the topics',
  'done',
  'architecture',
  'go to cast bases',
];

/**
 * The same session as it runs now. The design ambient is asked second and was not a
 * question then, so it is skipped here. Stage 6 holds the second "70%" — 140 percent of the IT
 * load in cooling delivery — for a yes; Roger meant it, so the yes is given and every later
 * line answers the question it answered then.
 */
export const NOW: readonly string[] = [...SESSION.slice(0, 2), 'skip', ...SESSION.slice(2, 5), 'yes', ...SESSION.slice(5)];

export interface Replayed {
  inputs: ModelInputs;
  session: Session;
  replies: Reply[];
}

/** Drive lines through the parser, applying what Rodge writes, as the app does. */
export function replay(lines: readonly string[]): Replayed {
  let inputs = withDerivedInputs(blankInputs());
  let session: Session = { pending: null, turns: [], interview: idleInterview() };
  const replies: Reply[] = [];
  for (const line of lines) {
    const reply = respond(session, interpret(line), runModel(inputs), new Date('2026-10-16T12:00:00Z'), inputs);
    session = reply.session;
    for (const c of reply.apply ?? []) inputs = writeField(inputs, c.section as never, c.key as never, c.value as never, c.origin);
    replies.push(reply);
  }
  return { inputs, session, replies };
}
