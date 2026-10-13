import { useCallback, useRef, useState } from 'react';
import type { ModelInputs, ModelResults } from '../engine/types';
import { useVoice, type VoiceControls } from './useVoice';
import {
  emptySession,
  interpret,
  respond,
  type Change,
  type Session,
} from './voice';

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
}

export function useConversation({ results, inputs, apply, onHandoff }: ConversationDeps): Conversation {
  const [session, setSession] = useState<Session>(emptySession);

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

  const submit = useCallback(
    (said: string) => {
      const heard = interpret(said);
      const reply = respond(current.current, heard, results(), new Date(), inputs());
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
      if (reply.handoff) onHandoff(reply.handoff);
      if (reply.say) speak.current(reply.say);
    },
    [results, inputs, apply, onHandoff],
  );

  const voice = useVoice({ onHeard: submit });
  speak.current = voice.say;

  const confirmPending = useCallback(() => submit('yes'), [submit]);
  const dropPending = useCallback(() => submit('no'), [submit]);

  const clear = useCallback(() => {
    voice.hush();
    const fresh = emptySession();
    current.current = fresh;
    setSession(fresh);
  }, [voice]);

  return { voice, session, submit, confirmPending, dropPending, clear };
}
