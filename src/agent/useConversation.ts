import { useCallback, useMemo, useRef, useState } from 'react';
import type { ModelInputs, ModelResults } from '../engine/types.js';
import { useTalk, type Talk } from './useTalk.js';
import { closesTalk } from './talk.js';
import type { ConversationKnowledge } from '../knowledge/apply.js';
import { httpClient, openChat, RodgeUnavailable, type ConverseOutcome, type ConverseRequest } from './client.js';
import { driveChat } from './chatStream.js';
import { askFor, currentStep } from './interview.js';
import type { NavigateTarget } from './explain.js';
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
  missedLine,
  afterChatFailure,
  NO_ANSWER_LINE,
  type Change,
  type Reply,
  type Session,
  type VoiceState,
} from './voice.js';

/**
 * The conversation, wired to the model.
 *
 * `voice.ts` decides what a sentence means and what may be said back; `useTalk` owns the
 * microphone and the speaker; this joins the two to the case on screen. It lives in `App`
 * rather than inside the Rodge panel for one reason: the corner mark has to turn red while
 * the microphone is live, and the mark is in `App`. A voice session owned by the panel
 * would leave the mark unable to show the one state it most needs to.
 *
 * WHICH MICROPHONE, AND WHY IT CHANGED. This used to own `useVoice`: one recogniser per
 * utterance, a wake word to address him by, an `armed` phase that discarded everything not
 * addressed to him, and a thirty-second idle close. The intake conversation was rebuilt on
 * `useTalk` — continuous, no wake word, the microphone reopening itself after each of his
 * answers — and this hook was left on the old one. So there were two microphones in the
 * product with opposite behaviour, and the panel reached from the corner mark on every page
 * kept the old one through four rounds of fixing "the microphone". That is the whole of this
 * change: one implementation, and the panel on it.
 *
 * It costs the wake word, deliberately. Addressing him by name before each question is the
 * opposite of a conversation, and the thirty-second close is the thing that shut the
 * microphone mid-thought. The microphone is now opened by a press and shut by a press, a
 * departure or a failure — never by a timer — and while an exchange is running everything
 * heard goes to him rather than being weighed for whether it was addressed to him.
 *
 * An applied change goes through the same `patch` every field on every stage uses, so a
 * spoken instruction and a typed one are indistinguishable downstream — including to
 * autosave, the version history and the provenance audit. There is no voice-only path into
 * the model, which is what keeps the number of ways to change a case at one.
 */

export interface Conversation {
  voice: Talk;
  /**
   * What the corner mark shows, in the vocabulary the mark already speaks.
   *
   * Derived here rather than read off the microphone because one of the six states is not
   * the microphone's to know: `thinking` is a model call in flight, and this hook is the
   * only thing that knows one is. `useVoice` tracked it by watching which of its own
   * methods were called, which made "thinking" a side effect of speaking rather than a
   * fact about the conversation — and left the mark stuck on it whenever a turn ended
   * without a word.
   */
  mark: VoiceState;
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
  /** Whether a model call, workbook lookup or index build is in flight. */
  thinking: boolean;
  /** Apply or drop a pending change by hand, for anyone who would rather click. */
  confirmPending: () => void;
  dropPending: () => void;
  clear: () => void;
}

export interface ChatRequest {
  said: string;
  scenario: ModelInputs;
  transcript: ReadonlyArray<{ role: 'person' | 'rodge'; text: string }>;
  told: readonly string[];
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
  /**
   * The streaming conversation (api/agent/chat). Injected for the same reason `converse`
   * is; production opens the real route. A deployment without a model answers 501 and the
   * panel goes back to the grammar for the rest of the session.
   */
  chat?: (body: ChatRequest, signal: AbortSignal) => Promise<Response>;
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
  chat = openChat,
  knowledge,
}: ConversationDeps): Conversation {
  const [session, setSession] = useState<Session>(emptySession);
  const [model, setModel] = useState<'unknown' | 'absent' | 'present'>('unknown');
  /**
   * A model call, a workbook index or a lookup is in flight.
   *
   * Declared here rather than beside the microphone because the callbacks below set it and
   * are built before the microphone exists. It is cleared wherever a turn ends — spoken,
   * silent or failed — and not by whichever of them happens to run.
   */
  const [thinking, setThinking] = useState(false);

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
  const bounded = useCallback((text: string, said: string) => {
    const last = [...current.current.turns].reverse().find((t) => t.who === 'rodge')?.text ?? null;
    // See `missedLine`: with a model behind him, a miss is one plain line, never the menu.
    return missedLine(text, last, said, chatState.current !== 'absent');
  }, []);

  /** Once per session: this deployment has no model, said in plain words before the fallback. */
  const toldNoModel = useRef(false);
  const noModelNote = useCallback((error: unknown): string => {
    const noModel = error instanceof RodgeUnavailable && /no model/i.test(error.message);
    if (noModel) {
      setModel('absent');
      chatState.current = 'absent';
    }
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
    (reply: Reply, said: string) => {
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
        // He is thinking from here until something is said, and the mark says so. Both
        // branches below end in `rodgeSettles` or `handOff`, each of which speaks.
        setThinking(true);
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
              rodgeSettles(reply.say, bounded(spoken, said), action.pending);
            } else handOff(reply.handoff as string, reply.say);
          })
          .catch((error: unknown) => {
            // A thrown call is the same situation as an unusable answer: say what the
            // parser was going to say. Routed through the same decision so the two cannot
            // drift. A deployment with no model is told so once, out loud, rather than
            // left to feel like a parser.
            const action = actOnConverse({ kind: 'unclear', why: 'unreachable' }, reply.say);
            const text = action.kind === 'say' ? action.text : reply.say ?? '';
            rodgeSettles(reply.say, `${noModelNote(error)}${bounded(text, said)}`, action.kind === 'say' ? action.pending : null);
          });
        return;
      }

      if (reply.say) {
        speak.current(bounded(reply.say, said));
        return;
      }
      // Nothing to say and nothing handed off: the turn is over, and the mark must not
      // stay on "thinking" for it.
      settle.current();
    },
    [results, inputs, converse, rodgeSettles, knowledge, handOff, bounded, noModelNote],
  );

  const grammar = useCallback(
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
        setThinking(true);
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
        setThinking(true);
        void fromWorkbook(said)
          .then((answer) => {
            if (answer.kind === 'value' || answer.kind === 'where' || answer.kind === 'derive') rodgeSettles(placeholder, answer.text);
            else converseOrHandOff(reply, said);
          })
          .catch(() => converseOrHandOff(reply, said));
        return;
      }
      converseOrHandOff(reply, said);
    },
    [results, inputs, apply, onNavigate, onClose, rodgeSettles, fromWorkbook, handOff, converseOrHandOff],
  );

  /*
   * The conversation proper: one streaming Claude turn, with the transcript as memory and
   * the engine as its tools (api/_lib/agent/rodgeChat.ts).
   *
   * The grammar above still owns what it is certain about and what has a fixed protocol:
   * a change waiting for yes or no, the guided build, "I'm done", and moving between
   * stages. Everything else is conversation, and goes here first. The grammar is the
   * fallback when there is no model, which is what it was always good at: fast, local,
   * and unable to invent a figure.
   */
  const chatState = useRef<'unknown' | 'present' | 'absent'>('unknown');
  const told = useRef<string[]>([]);
  const inFlight = useRef<AbortController | null>(null);
  const streamTo = useRef<{ open: () => void; add: (s: string) => void; close: () => void } | null>(null);

  const commit = useCallback((next: Session) => {
    current.current = next;
    setSession(next);
  }, []);

  const converseWithClaude = useCallback(
    (said: string) => {
      inFlight.current?.abort();
      const controller = new AbortController();
      inFlight.current = controller;
      const before = current.current;
      const transcript = before.turns.slice(-40).map((t) => ({ role: t.who === 'you' ? ('person' as const) : ('rodge' as const), text: t.text }));
      const at = new Date().toISOString();
      commit({ ...before, turns: [...before.turns, { who: 'you', text: said, at }] });
      setThinking(true);
      streamTo.current?.open();
      let answer = '';
      const show = (text: string) => {
        answer = answer ? `${answer} ${text}` : text;
        const turns = [...current.current.turns];
        const last = turns[turns.length - 1];
        if (last && last.who === 'rodge' && last.at === at) turns[turns.length - 1] = { ...last, text: answer };
        else turns.push({ who: 'rodge', text: answer, at });
        commit({ ...current.current, turns });
      };

      void driveChat(
        (signal) => chat({ said, scenario: inputs(), transcript, told: told.current }, signal),
        {
          sentence: (text) => {
            if (controller.signal.aborted) return;
            setThinking(false);
            show(text);
            streamTo.current?.add(text);
          },
          write: (w) => {
            if (controller.signal.aborted) return;
            // Through the app's own patch, like every other write: autosave, history and the
            // provenance ledger see it as they see a typed value.
            apply({ section: w.section as Change['section'], key: w.key, value: w.after as number | string, spoken: '' });
          },
          end: ({ told: nowTold, failure, spoke }) => {
            // Superseded by a newer turn: that turn owns the microphone and the speaker now.
            if (controller.signal.aborted) return;
            if (inFlight.current === controller) inFlight.current = null;
            setThinking(false);
            if (nowTold) {
              told.current = nowTold;
              chatState.current = 'present';
              setModel('present');
            }
            const unconfigured = failure instanceof RodgeUnavailable && failure.unconfigured;
            const next = afterChatFailure(failure, spoke, unconfigured);
            if (next === 'grammar') {
              // No model on this deployment: the grammar is the whole of Rodge, and it
              // records the turn and takes the floor itself.
              chatState.current = 'absent';
              setModel('absent');
              commit(before);
              grammar(said);
              return;
            }
            if (next === 'no-answer') {
              // Not the grammar: see `afterChatFailure`. One plain line, and the microphone
              // goes back below.
              show(NO_ANSWER_LINE);
              streamTo.current?.add(NO_ANSWER_LINE);
            }
            if (next === 'incomplete') {
              const note = 'I lost the connection before I finished, so that answer may be incomplete.';
              show(note);
              streamTo.current?.add(note);
            }
            // Every way out of a turn ends here, and this is what hands the microphone back.
            streamTo.current?.close();
          },
        },
        controller.signal,
      );
    },
    [chat, inputs, apply, commit, grammar],
  );

  const submit = useCallback(
    (said: string) => {
      const now = current.current;
      if (chatState.current === 'absent' || now.pending || now.interview.active || now.closing) {
        grammar(said);
        return;
      }
      // A look at what the grammar would do, without doing it: navigation, closing and the
      // start of the guided build are its protocol, not conversation.
      const peek = respond(now, interpret(said), results(), new Date(), inputs(), knowledge?.());
      if (peek.navigate || peek.close || peek.session.interview.active) {
        grammar(said);
        return;
      }
      converseWithClaude(said);
    },
    [grammar, converseWithClaude, results, inputs, knowledge],
  );


  const closeMic = useRef<() => void>(() => undefined);
  /* Reached through a ref because the handler below is built before the hook it stops. */
  const talkStop = useRef<() => void>(() => undefined);

  /*
   * Everything heard inside an exchange is an answer, and goes straight to him.
   *
   * `useTalk` hands over a transcript and whether the exchange should send it; outside an
   * exchange it sends nothing, which is the one case this has to respect. There is no
   * composer on this panel to hold a half-answer in, so a transcript that arrives with
   * `andSend` false — the recogniser gave up with words still pending — is still put to
   * him rather than dropped, because the alternative is losing what somebody just said.
   */
  const talk = useTalk('', (said) => {
    // "Stop listening" shuts the microphone instead of being answered. The only spoken
    // command that survived the wake word, because it is the one whose failure a person
    // minds: the alternative is that sentence arriving as an answer to his last question.
    if (closesTalk(said)) {
      talkStop.current();
      return;
    }
    submit(said);
  });

  /*
   * Speaking clears "thinking", because the answer has arrived.
   *
   * Wrapped rather than assigned straight through: the hook knows when a model call is in
   * flight and the microphone does not, so the flag is set where the call starts and
   * cleared wherever a turn ends — spoken, silent, or failed.
   */
  speak.current = (text: string) => {
    setThinking(false);
    talk.say(text);
  };
  settle.current = () => {
    setThinking(false);
    talk.settle();
  };
  closeMic.current = talk.stop;
  streamTo.current = talk.stream;
  talkStop.current = talk.stop;

  /*
   * The mark's state, in order of what matters most to show.
   *
   * AN OPEN MICROPHONE OUTRANKS EVERYTHING BUT A FAULT. The mark is on screen so that
   * nobody has to wonder whether they are being listened to, and a live microphone shown
   * as anything else defeats the only thing it is for. This had speaking above listening
   * at first, which is wrong in exactly that way: synthesis reports its end unreliably in
   * Chromium, so an utterance whose `onend` never arrives left the mark green while the
   * microphone was open and transcribing. Green for "he is talking" over a live
   * microphone is not a cosmetic mistake.
   *
   * A fault is above it because a refused microphone showing "listening" is the thing
   * that made this feature look as though it did not exist. Below listening, speaking
   * outranks thinking — he cannot be doing both — and `armed` is the gap between his
   * finishing and the microphone reopening: a live exchange that is not transcribing you,
   * which is the one other state a microphone indicator exists to distinguish.
   */
  const mark: VoiceState = useMemo(() => {
    if (talk.mic === 'unavailable') return 'off';
    if (talk.fault) return 'blocked';
    if (talk.mic === 'listening') return 'listening';
    if (talk.talking) return 'speaking';
    if (thinking) return 'thinking';
    return talk.flowing ? 'armed' : 'off';
  }, [talk.mic, talk.fault, talk.talking, talk.flowing, thinking]);

  const confirmPending = useCallback(() => submit('yes'), [submit]);
  const dropPending = useCallback(() => submit('no'), [submit]);

  const clear = useCallback(() => {
    inFlight.current?.abort();
    inFlight.current = null;
    told.current = [];
    talk.hush();
    const fresh = emptySession();
    current.current = fresh;
    setSession(fresh);
  }, [talk]);

  return { voice: talk, mark, session, model, submit, confirmPending, dropPending, clear, thinking };
}
