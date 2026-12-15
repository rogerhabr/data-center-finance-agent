import { useCallback, useEffect, useRef, useState } from 'react';
import { apiToken, authConfigured } from '../auth/msal.js';
import type { ModelInputs } from '../engine/types.js';
import { chatClient, type ChatClient, type TokenSource } from './client.js';
import {
  EMPTY_CHAT,
  applyEvent,
  cannotSend,
  chatEntry,
  conversationKey,
  finishTurn,
  fromHistory,
  openTurn,
  setTurnId,
  startTurn,
  writeApplies,
  type ChatState,
} from './conversation.js';

/** The signed-in token, renewed on request. Null on a build with no sign-in configured. */
export const msalToken: TokenSource = async ({ fresh }) => (authConfigured ? apiToken({ fresh }) : null);

/** Writes one field to the case through the app's single writer, with the ledger entry given. */
export type ApplyWrite = (section: string, key: string, value: unknown, origin: ReturnType<typeof chatEntry>) => void;

export interface CaseChatOptions {
  /** The case as it stands now. Read at send time and when a write arrives. */
  inputs: ModelInputs;
  /** The saved case's id, or null for an unsaved one. One conversation per case. */
  modelId: string | null;
  applyWrite: ApplyWrite;
  /** For tests: a client built on a fake fetch. */
  client?: ChatClient;
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
}

function browserStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | undefined {
  try {
    return globalThis.sessionStorage;
  } catch {
    return undefined;
  }
}

export function useCaseChat({ inputs, modelId, applyWrite, client: given, storage }: CaseChatOptions) {
  const client = useRef<ChatClient>(given ?? chatClient({ token: msalToken })).current;
  const store = storage ?? browserStorage();
  const [state, setState] = useState<ChatState>(EMPTY_CHAT);
  const [note, setNote] = useState<string | null>(null);
  const inputsRef = useRef(inputs);
  inputsRef.current = inputs;
  const applyRef = useRef(applyWrite);
  applyRef.current = applyWrite;
  const stateRef = useRef(state);
  stateRef.current = state;

  const [conversationId, setConversationId] = useState<string>(() => {
    const kept = store?.getItem(conversationKey(modelId));
    return kept ?? client.newId();
  });

  // A different case has its own conversation.
  useEffect(() => {
    const kept = store?.getItem(conversationKey(modelId));
    setConversationId(kept ?? client.newId());
    setState(EMPTY_CHAT);
  }, [modelId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Earlier exchanges for this case, if the server has any.
  useEffect(() => {
    let live = true;
    client
      .history(conversationId)
      .then((turns) => {
        if (live && turns.length && stateRef.current.turns.length === 0) setState(fromHistory(turns));
      })
      .catch(() => {
        // No history is not an error worth showing: a new conversation has none.
      });
    return () => {
      live = false;
    };
  }, [client, conversationId]);

  const setDraft = useCallback((draft: string) => setState((s) => ({ ...s, draft })), []);

  const ask = useCallback(
    async (said: string) => {
      const refusal = cannotSend(stateRef.current, said);
      if (refusal) {
        setNote(refusal);
        return;
      }
      setNote(null);
      store?.setItem(conversationKey(modelId), conversationId);
      const id = client.newId();
      setState((s) => startTurn(s, id, said));
      const outcome = await client.ask({
        conversationId,
        said: said.trim(),
        scenario: inputsRef.current,
        modelId,
        onTurn: (turnId) => setState((s) => setTurnId(s, id, turnId)),
        onEvent: (event) => {
          if (event.type === 'write') {
            // Decided against the case as it is when the write lands, not when the question left.
            const applies = writeApplies(inputsRef.current, event);
            if (applies) applyRef.current(event.section, event.key, event.after, chatEntry());
            setState((s) => applyEvent(s, id, event, applies));
            return;
          }
          setState((s) => applyEvent(s, id, event));
        },
      });
      setState((s) => finishTurn(s, id, outcome));
    },
    [client, conversationId, modelId, store],
  );

  const stop = useCallback(async () => {
    const turn = openTurn(stateRef.current);
    if (turn?.turnId) await client.stop(conversationId, turn.turnId);
  }, [client, conversationId]);

  /** Start again: a new conversation for this case, the old one left on the server. */
  const reset = useCallback(() => {
    if (openTurn(stateRef.current)) return;
    const next = client.newId();
    store?.removeItem(conversationKey(modelId));
    setConversationId(next);
    setState(EMPTY_CHAT);
    setNote(null);
  }, [client, modelId, store]);

  return { state, note, ask, stop, reset, setDraft, busy: openTurn(state) !== null };
}
