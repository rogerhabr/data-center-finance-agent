import { useCallback, useEffect, useState } from 'react';
import { remoteEnabled } from '../remote.js';
import type { ConversationKnowledge } from './apply.js';
import { approvedKnowledge } from './remote.js';

/**
 * The approved knowledge the open case may draw on: its client's and the shared base. An
 * unsaved case has no client, so it sees the shared base only. Without sign-in there is no
 * knowledge base, and the case runs on the references as before — said by `available`,
 * never by an empty list that looks like one.
 */
export function useKnowledge(modelId: string | null): ConversationKnowledge & { available: boolean; refresh: () => void } {
  const [state, setState] = useState<ConversationKnowledge & { available: boolean }>({ entries: [], client: null, available: false });
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!remoteEnabled) return;
    let live = true;
    void approvedKnowledge(modelId).then((r) => {
      if (!live) return;
      setState(r.ok && r.data ? { entries: r.data.entries, client: r.data.client, available: true } : { entries: [], client: null, available: false });
    });
    return () => {
      live = false;
    };
  }, [modelId, tick]);

  const refresh = useCallback(() => setTick((t) => t + 1), []);
  return { ...state, refresh };
}
