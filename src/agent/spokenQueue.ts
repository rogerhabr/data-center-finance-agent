/**
 * Lines are prepared in parallel and spoken in order.
 *
 * Composition and synthesis each cost a network round trip, and an opening hands the queue
 * three lines at once. Preparing them one after another would hold the first word back by
 * the sum of the trips; preparing them together and playing them in sequence holds it back
 * by the longest. The order on the ear is still the order on the screen, which is the
 * contract `ConversationPanel` relies on. Pure: what "prepare" and "play" do is injected, so
 * the ordering is tested without a browser.
 */

export interface Prepared<A> {
  /** What is said, after composition or fallback. */
  spoken: string;
  /** Audio to play it with, or null to let the browser speak. */
  audio: A | null;
}

export interface QueueDeps<L, A> {
  /** Turn a line into what is said, given what was said before it. Must not throw; return null to skip. */
  prepare: (line: L, history: readonly string[]) => Promise<Prepared<A> | null>;
  /**
   * Play one prepared line; resolve when it has finished (or been cut). `live` turns false
   * when the queue has been flushed, so a player made of several parts stops between them.
   */
  play: (item: Prepared<A>, live: () => boolean) => Promise<void>;
  /** The spoken form to record in history, so the next composition can refer back. */
  label: (line: L, spoken: string) => string;
  /** Lines of history kept. */
  keep?: number;
  /** Called when the number of lines being prepared changes; for showing that output is being made. */
  onChange?: () => void;
  /** A batch is one reply: true before its first item plays, false once its last has. */
  hold?: (on: boolean) => void;
}

export interface SpokenQueue<L> {
  /** Add lines; they are spoken after anything already queued, in the order given. */
  push: (lines: readonly L[]) => void;
  /** Record something the person said, for the composer's context. */
  heard: (what: string) => void;
  /** Drop everything not yet spoken. The item playing is the caller's to cut. */
  flush: () => void;
  /** What was said and heard so far, oldest first. */
  history: () => readonly string[];
  /** Resolves when nothing queued remains; for tests. */
  idle: () => Promise<void>;
  /** Lines pushed whose preparation has not yet finished. */
  preparing: () => number;
}

export function createSpokenQueue<L, A>(deps: QueueDeps<L, A>): SpokenQueue<L> {
  const keep = deps.keep ?? 12;
  const said: string[] = [];
  let chain: Promise<void> = Promise.resolve();
  let generation = 0;
  let preparing = 0;

  const count = (by: number) => {
    preparing += by;
    deps.onChange?.();
  };

  const remember = (entry: string) => {
    said.push(entry);
    if (said.length > keep) said.splice(0, said.length - keep);
  };

  return {
    push: (lines) => {
      if (lines.length === 0) return;
      const mine = generation;
      /* History is snapshotted now, and each line in the batch sees the screen text of the
       * ones before it, since their spoken form does not exist yet. */
      const before = [...said];
      count(lines.length);
      const pending = lines.map((line, i) => {
        const earlier = lines.slice(0, i).map((l) => deps.label(l, String((l as { text?: string }).text ?? '')));
        return deps.prepare(line, [...before, ...earlier])
          .catch(() => null)
          .finally(() => count(-1));
      });
      chain = chain.then(async () => {
        if (generation !== mine) return;
        deps.hold?.(true);
        try {
          for (let i = 0; i < pending.length; i += 1) {
            const item = await pending[i];
            if (generation !== mine) return;
            if (!item) continue;
            remember(deps.label(lines[i], item.spoken));
            await deps.play(item, () => generation === mine);
          }
        } finally {
          /* A flushed batch leaves the hold to whoever flushed it: the cut releases the channel. */
          if (generation === mine) deps.hold?.(false);
        }
      });
    },
    heard: (what) => remember(`person: ${what}`),
    flush: () => {
      generation += 1;
      chain = Promise.resolve();
    },
    history: () => said,
    idle: () => chain,
    preparing: () => preparing,
  };
}
