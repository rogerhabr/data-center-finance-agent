import { entryFor, recordEntry, writeField } from '../engine/ledger.js';
import type { LedgerAgent, ModelInputs, RegionKey } from '../engine/types.js';
import { isExpired, ledgerEntryFor, resolveFigure } from './rules.js';
import type { KnowledgeEntry } from './types.js';

/**
 * Put approved knowledge into a case.
 *
 * Each input that has an approved, current figure for this case's client and region is
 * written with that figure, and its ledger entry names the knowledge entry — so the case
 * shows where the number came from, who said it and when, with the entry's own basis.
 *
 * Precedence, which is the whole of the design: knowledge replaces what the REFERENCES
 * supplied, never what the person supplied. A field last written by the populator, the
 * reference tables or earlier knowledge may be replaced; one typed by hand, dictated to
 * The agent or read from this case's own documents is left alone, because a figure for this
 * site outranks a figure for the region.
 */

/** Ledger agents whose figures knowledge may replace. Everything else came from a person or this case's papers. */
const REPLACEABLE: ReadonlySet<LedgerAgent> = new Set(['populate', 'reference', 'knowledge']);

export interface KnowledgeApplied {
  path: string;
  entry: KnowledgeEntry;
  before: number;
}

export interface KnowledgeHeldBack {
  path: string;
  entry: KnowledgeEntry;
  why: 'given' | 'expired';
}

export interface KnowledgeOverlay {
  inputs: ModelInputs;
  applied: KnowledgeApplied[];
  /** Figures that would have applied and did not, with the reason, so nothing is dropped silently. */
  heldBack: KnowledgeHeldBack[];
}

export function applyKnowledge(
  inputs: ModelInputs,
  figures: readonly KnowledgeEntry[],
  ctx: { client: string | null; at: Date },
): KnowledgeOverlay {
  const region = inputs.technical.region as RegionKey;
  const paths = [...new Set(figures.filter((f) => f.kind === 'figure' && f.path).map((f) => f.path as string))].sort();
  const applied: KnowledgeApplied[] = [];
  const heldBack: KnowledgeHeldBack[] = [];
  let next = inputs;

  for (const path of paths) {
    const [section, key] = path.split('.') as [keyof ModelInputs, string];
    const block = next[section] as unknown as Record<string, unknown> | undefined;
    const current = block?.[key];
    if (typeof current !== 'number') continue;

    const entry = resolveFigure(figures as KnowledgeEntry[], { path, client: ctx.client, region, at: ctx.at });
    if (!entry) {
      // Say so when the only figure there was has lapsed: the case is back on its
      // estimate, and the knowledge base needs a fresh figure.
      const lapsed = resolveFigure(figures as KnowledgeEntry[], { path, client: ctx.client, region, at: new Date(0) });
      if (lapsed && isExpired(lapsed, ctx.at)) heldBack.push({ path, entry: lapsed, why: 'expired' });
      continue;
    }

    const ledger = entryFor(next, path);
    if (ledger && !REPLACEABLE.has(ledger.agent)) {
      heldBack.push({ path, entry, why: 'given' });
      continue;
    }
    if (current === entry.value && ledger?.source.startsWith(`knowledge:${entry.id} `)) continue;

    // `writeField` leaves the ledger alone when the value does not change. An approved
    // figure equal to the estimate still changes what the figure rests on, so the
    // citation is recorded either way.
    next =
      current === entry.value
        ? { ...next, ledger: recordEntry(next.ledger, path, ledgerEntryFor(entry, ctx.at)) }
        : writeField(next, section as never, key as never, entry.value as never, ledgerEntryFor(entry, ctx.at));
    applied.push({ path, entry, before: current });
  }
  return { inputs: next, applied, heldBack };
}

/** The knowledge a conversation may draw on: approved entries for its case's client and the shared ones. */
export interface ConversationKnowledge {
  entries: readonly KnowledgeEntry[];
  client: string | null;
}

/** The shape of one write the interview makes, as far as the overlay needs it. */
interface FieldChange {
  section: string;
  key: string;
  value: number | string;
  origin?: import('../engine/types.js').LedgerEntry;
}

/**
 * The same precedence as `applyKnowledge`, for the interview's list of writes: where an
 * approved figure applies to a field the populator is about to fill, the figure and its
 * citation replace the populator's, and a field the person answered is left out of it.
 * Returns the changes with the knowledge in, and how many it supplied.
 */
export function withKnowledge<C extends FieldChange>(
  changes: readonly C[],
  knowledge: ConversationKnowledge | undefined,
  ctx: { region: RegionKey; given: ReadonlySet<string>; at: Date },
): { changes: C[]; supplied: number } {
  if (!knowledge || knowledge.entries.length === 0) return { changes: [...changes], supplied: 0 };
  let supplied = 0;
  const out = changes.map((c) => {
    const path = `${c.section}.${c.key}`;
    if (typeof c.value !== 'number' || ctx.given.has(path)) return c;
    const entry = resolveFigure(knowledge.entries as KnowledgeEntry[], { path, client: knowledge.client, region: ctx.region, at: ctx.at });
    if (!entry || typeof entry.value !== 'number') return c;
    supplied += 1;
    return { ...c, value: entry.value, origin: ledgerEntryFor(entry, ctx.at) };
  });
  return { changes: out, supplied };
}
