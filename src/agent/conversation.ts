/*
 * What a person's words mean to a run that is already under way.
 *
 * The agent behind this conversation is not a chat model with a finance flavour. It is a
 * durable run: it plans, sets inputs on a real scenario, calls the engine, and ends with a
 * conclusion whose every figure is a reference into a result the engine actually produced.
 * All of that already exists. What did not exist is a way to talk to it, and this module is
 * the whole of the decision that a front door has to make — given what somebody just typed
 * and what the run is doing, which of the four things do we send?
 *
 * It is deliberately deterministic. Routing an utterance through a second model to decide
 * whether it is a goal, a steer or an approval would put an unaccountable guess in front of
 * a gate, and the agent itself is already the thing that understands language. So the rule
 * is positional: with no run, words are the goal; with a run in flight, words are a steer;
 * at a gate, words are an answer to the question the gate asked.
 *
 * The one place that needs care is the gate, and it needs care in one direction only.
 */

/** The run states a front door has to tell apart. The store's own, mirrored loosely on purpose. */
export type RunState = 'queued' | 'running' | 'awaiting_approval' | 'done' | 'failed' | 'cancelled';

/** A run in one of these cannot be stepped again, so the next thing said starts a new one. */
const SETTLED: readonly RunState[] = ['done', 'failed', 'cancelled'];

/**
 * A run at a gate cannot be stepped at all — the store claims only a queued or running run —
 * so a steer sent now is queued and read later, and saying otherwise to the reader would be
 * a lie about whether anything is happening.
 */
const AT_A_GATE: RunState = 'awaiting_approval';

export type Turn =
  /** No run, or the last one has settled: these words are the goal of a new one. */
  | { kind: 'start'; goal: string }
  /** A run is working: these words go into it as steering. */
  | { kind: 'steer'; text: string }
  /**
   * A gate is open and these words answer it. `then` carries an instruction that came with a
   * refusal, to be sent as steering once the gate is closed; it is always null on an approval.
   */
  | { kind: 'decide'; approve: boolean; then: string | null }
  /** Nothing to send, and why — so the caller can say so rather than appear to have acted. */
  | { kind: 'nothing'; why: string };

/**
 * Normalised for matching against the closed sets below: case, punctuation and spacing carry
 * no meaning in "Yes, please!" and stripping them is what lets one short list cover the ways
 * people actually say it.
 */
function plainly(utterance: string): string {
  return utterance
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Every way of saying yes that carries nothing else. Closed on purpose; see `turnFor`. */
const ASSENT: ReadonlySet<string> = new Set([
  'y', 'yes', 'yes please', 'yep', 'yeah', 'yup', 'ok', 'okay', 'ok then', 'okay then',
  'sure', 'go ahead', 'go on', 'do it', 'please do', 'approve', 'approved', 'agreed',
  'fine', 'proceed', 'continue', 'carry on', 'thats fine', 'sounds good', 'yes do it',
  'yes go ahead', 'confirm', 'confirmed', 'accept', 'accepted',
]);

/** Every way of saying no that carries nothing else. */
const REFUSAL: ReadonlySet<string> = new Set([
  'n', 'no', 'nope', 'nah', 'no thanks', 'no thank you', 'dont', 'do not', 'dont do that',
  'stop', 'reject', 'rejected', 'decline', 'declined', 'cancel', 'abort', 'leave it',
  'leave it alone', 'no dont', 'refuse',
]);

/**
 * A refusal leading a longer sentence: "no, make it 60 MW instead".
 *
 * Matched against the raw text, not the normalised form, because the remainder has to be
 * handed on as the person wrote it — so the apostrophe in "don't" and every dash people
 * separate a clause with have to be spelt out here rather than normalised away.
 */
const LEADING_REFUSAL = /^(no|nope|nah|don'?t|do not|stop|reject|decline|cancel|abort)\b[\s,;:.\u2010-\u2015-]*/i;

export function isBareAssent(utterance: string): boolean {
  return ASSENT.has(plainly(utterance));
}

export function isBareRefusal(utterance: string): boolean {
  return REFUSAL.has(plainly(utterance));
}

/**
 * What to send, given what was typed and what the run is doing.
 *
 * **Why only a bare yes is a yes.** A gate parks a change the agent was not entitled to make
 * and asks for it. "Yes" closes the gate and applies the change. "Yes, but make it 60 MW"
 * also closes it — and if that counted as assent, the instruction riding along would be
 * thrown away and the original change applied instead, which is the opposite of what was
 * asked and is not visible afterwards. So assent must be the whole utterance or it is not
 * assent, and anything carrying more is steering, which the agent reads and answers.
 *
 * **Why a refusal may carry an instruction.** Declining is the safe direction: the parked
 * change is dropped either way, so acting on "no, do this instead" cannot apply something
 * unasked. It is also how people answer a proposal they do not like, and splitting it into
 * a refusal and a steer loses nothing and surprises nobody. Approval stays strict precisely
 * because it is the irreversible half.
 */
export function turnFor(utterance: string, state: RunState | null): Turn {
  const text = utterance.trim();
  if (!text) return { kind: 'nothing', why: 'nothing was said' };

  if (state === null || SETTLED.includes(state)) {
    return { kind: 'start', goal: text };
  }

  if (state === AT_A_GATE) {
    if (isBareAssent(text)) return { kind: 'decide', approve: true, then: null };
    if (isBareRefusal(text)) return { kind: 'decide', approve: false, then: null };
    const led = LEADING_REFUSAL.exec(text);
    if (led) {
      const rest = text.slice(led[0].length).trim();
      if (rest) return { kind: 'decide', approve: false, then: rest };
    }
    return { kind: 'steer', text };
  }

  return { kind: 'steer', text };
}

/**
 * What the reader is owed after a turn that only queued something.
 *
 * A steer sent to a run at a gate is queued and not read until the gate is closed, and the
 * run shows no sign of having received it. Said plainly here rather than left to be inferred
 * from a conversation that appears to have stalled.
 */
export function queuedButWaiting(state: RunState | null): boolean {
  return state === AT_A_GATE;
}
