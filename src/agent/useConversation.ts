import { useCallback, useRef, useState } from 'react';
import type { ModelInputs, ModelResults } from '../engine/types.js';
import { useVoice, type VoiceControls } from './useVoice.js';
import type { ConversationKnowledge } from '../knowledge/apply.js';
import { httpClient, RodgeUnavailable, type ConverseOutcome, type ConverseRequest } from './client.js';
import { askFor, currentStep } from './interview.js';
import { helpLine, type NavigateTarget } from './explain.js';
import { answerWorkbook, asksValue, type WorkbookAnswer } from './workbookAnswers.js';
import type { WorkbookIndex } from '../excel/index.js';
import {
  METRICS,
  actOnConverse,
  emptySession,
  interpret,
  respond,
  settableByKey,
  settleHandoff,
  unreadableLine,
  type Change,
  type Reply,
  type Session,
} from './voice.js';

/**
 * The conversation, wired to the model.
 *
 * `voice.ts` decides what a sentence means and what may be said back; `useVoice` owns the
 * microphone and the speaker; this joins the two to the case on screen. It lives in `App`
 * rather than inside the Rodge panel for one reason: the corner mark has to turn red while
 * the microphone is live, and the mark is in `App`. A voice session owned by the panel
 * would leave the mark unable to show the one state it most needs to.
 *
 * An applied change goes through the same `patch` every field on every stage uses, so a
 * spoken instruction and a typed one are indistinguishable downstream — including to
 * autosave, the version history and the provenance audit. There is no voice-only path into
 * the model, which is what keeps the number of ways to change a case at one.
 */

export interface Conversation {
  voice: VoiceControls;
  session: Session;
  /**
   * Put a sentence to Rodge, however it arrived.
   *
   * The same entry point for speech and for the typed box, so the grammar cannot drift
   * between them and so a reader on Firefox — which has no speech recognition — gets
   * exactly the same conversation in writing.
   */
  submit: (said: string) => void;
  /**
   * Whether this deployment has a language model behind Rodge, as far as the session has
   * found out: unknown until the first sentence the parser could not read is tried.
   */
  model: 'unknown' | 'absent' | 'present';
  /** Apply or drop a pending change by hand, for anyone who would rather click. */
  confirmPending: () => void;
  dropPending: () => void;
  clear: () => void;
}

export interface ConversationDeps {
  /** The case as it stands. Read at the moment a question is asked, never cached. */
  results: () => ModelResults;
  /**
   * The inputs, for the one thing the results cannot say: whether the case is empty.
   *
   * An empty model answers every question with a zero, and each of those zeros is an
   * absence wearing the clothes of a measurement. With the inputs in hand Rodge says the
   * case is empty, once, which is both honest and more useful.
   */
  inputs: () => ModelInputs;
  /** Writes one field, exactly as a form field does. */
  apply: (change: Change) => void;
  /**
   * An utterance this grammar could not answer.
   *
   * Handed on rather than guessed at. Today that means it is shown as something Rodge
   * could not take locally and offered to the agent, which needs an API key; it is never
   * answered with a number, because the only figures that may be spoken are the ones the
   * engine produced.
   */
  onHandoff: (said: string) => void;
  /** The person asked to go somewhere: the projects page or a stage. The app moves. */
  onNavigate?: (target: NavigateTarget) => void;
  /** The person said they are done and named where to go: the app closes the panel. */
  onClose?: () => void;
  /**
   * One turn of language, for the sentence the parser refused.
   *
   * Injected so the whole hybrid can be driven in a test with no network and no key, and
   * so a deployment without one degrades to the parser rather than to silence. Defaults to
   * the HTTP client.
   */
  converse?: (request: ConverseRequest) => Promise<ConverseOutcome>;
  /** Approved knowledge for the open case's client and the shared base, read when a sentence is answered. */
  knowledge?: () => ConversationKnowledge | undefined;
}

/**
 * The figures a spoken answer may cite, from the registry that already defines them.
 *
 * Derived from METRICS rather than listed again, so a metric added for the local grammar
 * is citable by the language layer in the same change. A second list would drift, and the
 * drift would show up as the model being told it may not mention something Rodge answers
 * locally.
 */
const CITABLE = METRICS.map((m) => ({ path: m.path, label: m.key, format: m.format }));

export function useConversation({
  results,
  inputs,
  apply,
  onHandoff,
  onNavigate,
  onClose,
  converse = httpClient.converse,
  knowledge,
}: ConversationDeps): Conversation {
  const [session, setSession] = useState<Session>(emptySession);
  const [model, setModel] = useState<'unknown' | 'absent' | 'present'>('unknown');

  /*
   * The session, readable from inside the recogniser's callback.
   *
   * `onHeard` is installed on a `SpeechRecognition` object that outlives any one render,
   * so reading `session` from the closure would read whatever it was when the microphone
   * opened — and a confirmation would then find no pending change, because the instruction
   * that created it happened after. This ref is what makes "set the gearing to sixty five
   * … yes" work across two utterances.
   */
  const current = useRef(session);
  current.current = session;

  const speak = useRef<(text: string) => void>(() => undefined);
  const settle = useRef<() => void>(() => undefined);


  /**
   * Settle a handed-off sentence: the answer replaces the turn the parser already wrote for
   * it, rather than adding a second. See `settleHandoff`.
   */
  const rodgeSettles = useCallback((placeholder: string | null, text: string, pending: Change | null = null) => {
    const next = settleHandoff(current.current, placeholder, text, pending, new Date().toISOString());
    current.current = next;
    setSession(next);
    speak.current(text);
  }, []);

  /**
   * The same help line is never said twice running. `unreadableLine` swaps in the short
   * one when the last thing Rodge said was the long one — the bound that turns a loop of
   * no-answer into two turns and a way out.
   */
  const bounded = useCallback((text: string) => {
    const last = [...current.current.turns].reverse().find((t) => t.who === 'rodge')?.text ?? null;
    return text === helpLine() ? unreadableLine(last) : text;
  }, []);

  /** Once per session: this deployment has no model, said in plain words before the fallback. */
  const toldNoModel = useRef(false);
  const noModelNote = useCallback((error: unknown): string => {
    const noModel = error instanceof RodgeUnavailable && /no model/i.test(error.message);
    if (noModel) setModel('absent');
    if (!noModel || toldNoModel.current) return '';
    toldNoModel.current = true;
    return 'One thing to know: this deployment has no language model configured, so I can only take plain figures, the questions I know by name, and the terms in the help. ';
  }, []);

  /**
   * Hand a sentence to the panel, and say so.
   *
   * The panel used to open in silence. On screen that read as Rodge having gone away to
   * think and never come back — the mark stayed on "thinking" because nothing was spoken
   * to clear it — when what had happened was a decision that the sentence was the
   * agent's to answer, not the grammar's. A person says that in one line. No figure in
   * it, so there is nothing here the model could have invented.
   */
  const handOff = useCallback(
    (said: string, placeholder: string | null) => {
      rodgeSettles(placeholder, "That one is past what I can do by voice — I have put it in the panel for you.");
      onHandoff(said);
    },
    [onHandoff, rodgeSettles],
  );

  /*
   * The workbook, indexed, for questions about it.
   *
   * Built from the same writer the Export stage downloads through, so the formula Rodge
   * reads out is the one in the file. The writer is a lazy chunk (it carries ExcelJS), so
   * the first question waits for it; the index is then kept for as long as the results it
   * was built from are the current ones, and rebuilt when they change.
   */
  const indexed = useRef<{ of: ModelResults; index: WorkbookIndex } | null>(null);
  const workbookIndex = useCallback(async (): Promise<WorkbookIndex> => {
    const now = results();
    if (indexed.current && indexed.current.of === now) return indexed.current.index;
    const [{ buildWorkbook }, { indexWorkbook }, { runChecks }] = await Promise.all([
      import('../excel/workbook.js'),
      import('../excel/index.js'),
      import('../engine/checks.js'),
    ]);
    const index = indexWorkbook(buildWorkbook(inputs(), now, runChecks(inputs(), now)));
    indexed.current = { of: now, index };
    return index;
  }, [inputs, results]);

  const fromWorkbook = useCallback(
    async (said: string): Promise<WorkbookAnswer> => {
      const index = await workbookIndex();
      return answerWorkbook(index, said, { inputs: inputs(), defaultYear: Math.max(1, results().stabilisedYear), depth: 1 });
    },
    [inputs, results, workbookIndex],
  );

  /** The language layer, then the panel: the two steps a sentence takes once the grammar and the workbook have passed on it. */
  const converseOrHandOff = useCallback(
    (reply: Reply) => {
      if (reply.handoff) {
        const step = currentStep(reply.session.interview);
        const field = step ? settableByKey(step.id) : undefined;
        const asked = step ? askFor(step, { inputs: inputs(), state: reply.session.interview }) : null;
        /*
         * The outstanding question, for every kind of step. The total-load and split steps
         * have no settable of their own, so the model used to be told nothing was being
         * asked during the two questions it was most often reached from. It is now told
         * the question and the unit; a value it recovers for those two still falls to the
         * reworded question, since nothing can write them but the interview itself.
         */
        const question = step && asked
          ? {
              id: step.id,
              ask: asked,
              unit: field ? field.unit : step.id === 'totalItLoadKw' ? 'mw-or-kw' : 'percent',
              name: field
                ? field.name
                : step.id === 'dlcSharePct'
                  ? 'the share on liquid cooling'
                  : step.id === 'airSharePct'
                    ? 'the share on air'
                    : 'the total IT load',
            }
          : null;
        // After a model answer mid-interview, the open question is asked again, so an
        // aside the model took does not leave the person wondering what was being asked.
        const again = asked && (reply.say === null || !reply.say.includes(asked)) ? ` ${asked}` : '';
        void converse({
          said: reply.handoff,
          question,
          citable: CITABLE,
          results: results(),
        })
          .then((outcome) => {
            setModel('present');
            // The judgement is `actOnConverse`, in voice.ts, where it can be tested
            // without a promise or a browser. This is only the wiring.
            const action = actOnConverse(outcome, reply.say);
            if (action.kind === 'say') {
              const spoken = outcome.kind === 'answer' || outcome.kind === 'explain' ? `${action.text}${again}` : action.text;
              rodgeSettles(reply.say, bounded(spoken), action.pending);
            } else handOff(reply.handoff as string, reply.say);
          })
          .catch((error: unknown) => {
            // A thrown call is the same situation as an unusable answer: say what the
            // parser was going to say. Routed through the same decision so the two cannot
            // drift. A deployment with no model is told so once, out loud, rather than
            // left to feel like a parser.
            const action = actOnConverse({ kind: 'unclear', why: 'unreachable' }, reply.say);
            const text = action.kind === 'say' ? action.text : reply.say ?? '';
            rodgeSettles(reply.say, `${noModelNote(error)}${bounded(text)}`, action.kind === 'say' ? action.pending : null);
          });
        return;
      }

      if (reply.say) {
        speak.current(reply.say);
        return;
      }
      // Nothing to say and nothing handed off: the turn is over, and the mark must not
      // stay on "thinking" for it.
      settle.current();
    },
    [results, inputs, converse, rodgeSettles, knowledge, handOff, bounded, noModelNote],
  );

  const submit = useCallback(
    (said: string) => {
      const heard = interpret(said);
      const reply = respond(current.current, heard, results(), new Date(), inputs(), knowledge?.());
      current.current = reply.session;
      setSession(reply.session);

      /*
       * In order, one at a time, through the same single-field writer.
       *
       * One answer can settle more than one field — the interview's split question turns
       * "seventy percent" into both halves of the load — but `apply` stays per-field so a
       * spoken change and a typed one remain the same write. `patch` is a functional
       * update, so the second of two cannot be computed from a state that predates the
       * first.
       */
      if (reply.apply) for (const change of reply.apply) apply(change);
      if (reply.navigate) onNavigate?.(reply.navigate);
      /*
       * Done: the microphone closes and the panel goes, after the farewell is handed to
       * synthesis — `say` speaks whether or not a session is open, so the last line is
       * still heard with the panel gone.
       */
      if (reply.close) {
        if (reply.say) speak.current(reply.say);
        closeMic.current();
        onClose?.();
        return;
      }

      /*
       * The hybrid, and the reason it is arranged this way.
       *
       * `respond` is a parser and stays one: pure, synchronous, no key, no network, which
       * is the only reason the Web Speech half of this product can be proven at all. It
       * has already decided it cannot read this sentence, and it has already composed the
       * reworded question to ask instead — that string is in `reply.say` and is the
       * fallback.
       *
       * What happens here is one attempt at the sentence anyway, before that fallback is
       * spoken. Nothing is said until the attempt comes back, because saying the reword
       * and then an answer would be two replies to one utterance. A deployment with no
       * model configured gets a 501, which lands in the `unclear` branch, and behaves
       * exactly as it did before this existed.
       */
      /*
       * A question about the workbook is answered from the workbook, not a model. The
       * grammar held the floor with a line carrying no figure; the answer replaces it.
       * If the index cannot be built (the writer failed to load), the sentence goes the
       * way any unanswered one does: to the language layer, then to the panel.
       */
      if (reply.workbook) {
        const said = reply.workbook;
        void fromWorkbook(said)
          .then((answer) => {
            if (answer.kind === 'none') handOff(said, reply.say);
            else rodgeSettles(reply.say, answer.text);
          })
          .catch(() => handOff(said, reply.say));
        return;
      }

      /*
       * A question for a figure the registry does not name — "what is the CFADS in year
       * six" — is tried on the workbook before anything else: it either has that row or
       * it does not, and either way no model is involved. Only a miss goes on to the
       * language layer below.
       */
      if (reply.handoff && asksValue(reply.handoff)) {
        const said = reply.handoff;
        const placeholder = reply.say;
        void fromWorkbook(said)
          .then((answer) => {
            if (answer.kind === 'value' || answer.kind === 'where' || answer.kind === 'derive') rodgeSettles(placeholder, answer.text);
            else converseOrHandOff(reply);
          })
          .catch(() => converseOrHandOff(reply));
        return;
      }
      converseOrHandOff(reply);
    },
    [results, inputs, apply, onNavigate, onClose, rodgeSettles, fromWorkbook, handOff, converseOrHandOff],
  );


  const closeMic = useRef<() => void>(() => undefined);
  const voice = useVoice({
    onHeard: submit,
    // An open interview question, or a change waiting on a yes, is Rodge waiting on an answer.
    holdsOpen: () => current.current.interview.active || current.current.pending !== null,
  });
  speak.current = voice.say;
  settle.current = voice.settle;
  closeMic.current = voice.stopListening;

  const confirmPending = useCallback(() => submit('yes'), [submit]);
  const dropPending = useCallback(() => submit('no'), [submit]);

  const clear = useCallback(() => {
    voice.hush();
    const fresh = emptySession();
    current.current = fresh;
    setSession(fresh);
  }, [voice]);

  return { voice, session, model, submit, confirmPending, dropPending, clear };
}
