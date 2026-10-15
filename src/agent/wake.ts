/**
 * When is somebody talking TO Rodge, rather than near him?
 *
 * The microphone used to open on a click and close after one sentence. That is the
 * cheapest possible privacy position and it is the wrong one for the job: somebody
 * sizing a hall has their hands on a keyboard and a drawing, and making them reach
 * for a button before every question is what stops a voice assistant being used.
 *
 * So the mic can now be held open for a session. The cost of that is real and this
 * file is the thing that bounds it.
 *
 * **The constraint that shaped the design.** A keyword cannot open the microphone,
 * because hearing the keyword requires the microphone to be open already. There is no
 * arrangement of software that escapes that, and the browser additionally refuses to
 * open a microphone without a user gesture. So opening is always a click. What a
 * keyword CAN do is close it, and keep a session usable hands-free in between — which
 * is the part that was actually being asked for.
 *
 * **Three states, and what is heard in each.**
 *
 * - `off` — the microphone is closed. Nothing is heard by anything.
 * - `armed` — the microphone is open, and an utterance is acted on ONLY if it
 *   addresses Rodge with something that sounds like a request. Everything else is
 *   discarded the instant it is transcribed: not shown, not stored, not put in the
 *   transcript, not sent anywhere.
 * - `engaged` — Rodge is in conversation, so follow-ups need no further addressing.
 *
 * **What a false wake can and cannot do.** It can put a sentence through `interpret`,
 * which will almost always come back `nothing`. It cannot change the model: an
 * instruction is read back and held pending, and nothing is applied without a separate
 * spoken confirmation. That is what makes it safe to be generous about mis-hearings
 * below, rather than having to choose between a name that never triggers and a model
 * that edits itself.
 */

/**
 * What "Rodge" actually comes back as.
 *
 * Browser speech recognition is matching against a language model of ordinary English,
 * and "Rodge" is not in it. In practice it arrives as a near neighbour, so matching the
 * spelling alone would make the wake word fail most of the time and look like a bug in
 * the microphone rather than in the grammar.
 *
 * These are the neighbours that are both plausible from the phonemes and rare enough in
 * data-centre and project-finance speech to be safe. Deliberately NOT included: "dodge",
 * "lodge", "roach", "garage" — all reachable from the same sounds and all ordinary words
 * that could turn up in a sentence about a building.
 */
const NAMES = ['rodge', 'rodger', 'roger', 'rog', 'ridge', 'rouge', 'raj'] as const;

/** `rodge`, `roger`, … as a whole word, anywhere in the sentence. */
const ADDRESS = new RegExp(`\\b(?:${NAMES.join('|')})\\b`, 'i');

/**
 * Does this sound like a request, rather than a mention?
 *
 * The brief was "any sentence containing Rodge and a request-tone", and the second half
 * is what keeps "I was on a call with Roger yesterday" from waking anything. A request
 * is a question or an imperative, so this is the question words, the modals, and the
 * verbs this product's own grammar already understands.
 */
const REQUEST =
  /\b(what|what'?s|which|how|why|when|where|who|is|are|was|were|do|does|did|can|could|would|should|will|shall|tell|show|give|set|make|change|use|populate|put|update|build|start|open|run|explain|read|list|add|price|size|check|compare|help|go|take|walk|fill|create|new|model)\b/i;

/**
 * A request tone strong enough to stand without a comma.
 *
 * Question words and imperative verbs only — no copulas and no auxiliaries. The
 * difference matters because `REQUEST` alone cannot tell "Rodge was the gearing 60"
 * from "Roger was in the meeting": both are the name, then "was". A wh-word or an
 * imperative verb is a request whatever the punctuation does, and a bare "is" or "was"
 * is not.
 */
const STRONG_REQUEST =
  /\b(what|what'?s|which|how|why|when|where|who|tell|show|give|set|make|change|use|populate|put|update|build|start|open|run|explain|read|list|add|price|size|check|compare|help|take|walk|fill|create)\b/i;

/** A question mark is a request tone on its own, whatever the words are. */
const QUESTION_MARK = /\?\s*$/;

/**
 * Phrases that close the microphone.
 *
 * Addressing Rodge is optional here on purpose. "Stop listening" has exactly one
 * meaning and a user who wants the microphone shut should not have to get the name
 * recognised first — that is the one command where a missed match has a cost the user
 * cares about, so it is the one command matched loosely.
 */
/*
 * The microphone commands only. "That's all", "we're done" and "nothing else" used to
 * close the microphone here, silently; they are what somebody says when they have
 * finished, and finishing is a conversation ("which stage shall I open?"), not a switch.
 * They go to the grammar now, as `done`.
 */
const CLOSE =
  /\b(stand down|stop listening|stop the mic|close the mic|mute the mic|mute yourself|go to sleep|sleep now|dismissed)\b/i;

/** Leading address and its punctuation, so the request can be read on its own. */
const LEADING_ADDRESS = new RegExp(`^\\s*(?:ok(?:ay)?|hey|hi|hello|yo)?\\s*(?:${NAMES.join('|')})\\b[\\s,.:;!-]*`, 'i');
/**
 * The same leading address, but only when it is set off by punctuation.
 *
 * A comma after the name is what marks a vocative in writing, and the recogniser does
 * produce it when the speaker pauses. When it is there the address is unambiguous and
 * any request tone will do; when it is absent the sentence has to earn it with a
 * `STRONG_REQUEST` word, because "Roger is in the meeting" and "Rodge is the capex
 * right" are the same shape otherwise.
 */
const LEADING_ADDRESS_SET_OFF = new RegExp(`^\\s*(?:ok(?:ay)?|hey|hi|hello|yo)?\\s*(?:${NAMES.join('|')})\\b\\s*[,.:;!-]`, 'i');
/** A trailing "…, Rodge" or "…, Rodge?" — the same address at the other end. */
const TRAILING_ADDRESS = new RegExp(`[\\s,]*\\b(?:${NAMES.join('|')})\\b\\s*([?.!]?)\\s*$`, 'i');

/**
 * The greetings that may precede the name, exported so the equivalence below is checkable.
 */
export const GREETINGS = ['ok', 'okay', 'hey', 'hi', 'hello', 'yo'] as const;

/** The name list, exported for the same reason. */
export const WAKE_NAMES = NAMES;

/**
 * Does this word carry a request tone? Exported so a test can prove a property the
 * implementation quietly depends on.
 *
 * Testing the tone against the stripped request rather than the whole utterance is only
 * safe while no name and no greeting is itself a tone word — otherwise the address would
 * satisfy the test it is supposed to be removed from. Mutation testing could not tell the
 * two apart, correctly, because under the current lists they are identical. That makes it
 * an equivalent mutant rather than a gap, and the way to keep it equivalent is to assert
 * the property instead of the behaviour.
 */
export function carriesRequestTone(word: string): boolean {
  return REQUEST.test(word) || STRONG_REQUEST.test(word);
}

export interface Wake {
  /** The sentence with the address taken off, which is what Rodge should answer. */
  request: string;
  /** True when the address was the whole utterance, so there is nothing to answer yet. */
  bare: boolean;
}

/** True when this utterance means "close the microphone", whoever it was aimed at. */
export function closesSession(said: string): boolean {
  return CLOSE.test(said);
}

/** True when the sentence names Rodge, however the recogniser spelled him. */
export function addressesRodge(said: string): boolean {
  return ADDRESS.test(said);
}

/**
 * Is this utterance addressed to Rodge as a request, and if so, what is the request?
 *
 * Returns null for everything else, which in the armed state means the utterance is
 * dropped without being shown, stored or acted on.
 *
 * The bare case — "Rodge?" with nothing after it — is a wake with no request in it. It
 * returns `bare: true` rather than null so the caller can answer it the way a person
 * would, by saying yes and waiting, instead of discarding somebody who correctly called
 * for attention and then paused.
 */
export function wakeIn(said: string): Wake | null {
  const text = said.trim();
  if (!text) return null;

  /*
   * There is no `ADDRESS.test` early-out here, and that is deliberate.
   *
   * There was one, and it was redundant: both vocative patterns below contain the name
   * list, so an utterance that does not name him fails the position check anyway.
   * Mutation testing is what showed it — deleting the guard broke nothing, because the
   * check beneath it was already doing the work. A guard that cannot fail on its own is
   * not a safety net, it is a second place to edit when the name list changes.
   */

  /*
   * The name has to be in VOCATIVE position — first or last — not merely present.
   *
   * This is the rule that separates addressing from mentioning, and it is grammar
   * rather than a heuristic: English puts a vocative at one end of the clause. "Rodge,
   * what is the capex" and "what is the capex, Rodge" address him; "I was on a call
   * with Roger yesterday" and "a message from Roger is attached" do not, and no amount
   * of inspecting the rest of those sentences would tell them apart.
   *
   * Position was not the first attempt. The first attempt stripped the address and
   * tested the request tone on what was left, which works when something is actually
   * stripped and does nothing when the name is mid-sentence — so the full sentence was
   * tested and an incidental "is" or "was" woke it. Both of those sentences are in the
   * tests for that reason.
   */
  const lead = text.replace(LEADING_ADDRESS, '');
  const addressedFirst = lead !== text;
  const tail = text.replace(TRAILING_ADDRESS, '$1');
  const addressedLast = tail !== text;
  if (!addressedFirst && !addressedLast) return null;

  const stripped = (addressedFirst ? lead.replace(TRAILING_ADDRESS, '$1') : tail).trim();

  // "Rodge?" or "Rodge" alone: an address and nothing else.
  if (stripped === '' || /^[?.!,\s]*$/.test(stripped)) return { request: '', bare: true };

  /*
   * How hard the request has to work depends on how clearly he was addressed.
   *
   * Set off by a comma, or named at the end of the sentence, and the vocative is not in
   * doubt — any request tone will do. Named at the start with no punctuation and it is
   * doubt itself, so the sentence needs a wh-word or an imperative verb. Without this
   * split, "Roger was in the meeting" and "Roger is in the meeting" both woke him.
   */
  const unambiguous = addressedLast || LEADING_ADDRESS_SET_OFF.test(text);
  const tone = unambiguous ? REQUEST : STRONG_REQUEST;

  // The tone is tested on what is LEFT once the address is off, so the name itself can
  // never be what satisfies it.
  if (!tone.test(stripped) && !QUESTION_MARK.test(stripped)) return null;

  return { request: stripped, bare: false };
}
