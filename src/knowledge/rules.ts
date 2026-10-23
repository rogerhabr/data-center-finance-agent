import { DERIVED_INPUTS, defaultInputs } from '../engine/defaults.js';
import { isFieldSection } from '../engine/ledger.js';
import { REGIONS } from '../engine/reference.js';
import type { LedgerEntry, RegionKey } from '../engine/types.js';
import { fieldLabel } from '../grid/labels.js';
import { digitsAppearInQuote } from '../provenance/quote.js';
import { SOURCE_FORMATS, type KnowledgeDraft, type KnowledgeEntry, type KnowledgeStatus, type KnowledgeViewer } from './types.js';

/**
 * The rules of the knowledge base, pure, so the browser, the API and the tests run the
 * same ones. See types.ts for the two layers.
 */

/** A client named the same way however it was typed: "ABC Holdings " and "abc holdings". */
export function normaliseClient(client: string): string {
  return client.trim().toLowerCase().replace(/\s+/g, ' ');
}

/** The one rule the two layers rest on, also enforced by a CHECK constraint in the schema. */
export function scopeAllowed(draft: Pick<KnowledgeDraft, 'scope' | 'origin'>): boolean {
  if (draft.scope.kind === 'client' && normaliseClient(draft.scope.client) === '') return false;
  return draft.origin.kind === 'direct' || draft.scope.kind === 'client';
}

const isIsoDate = (s: unknown): s is string => typeof s === 'string' && !Number.isNaN(Date.parse(s));

/**
 * Everything wrong with a draft, in words a submitter can act on. Empty means admissible.
 *
 * Admissible is not approved: this is the gate in front of the approver, so the approver
 * never spends a decision on an entry that could not be used. The provenance rules are
 * CLAUDE.md §1, applied to knowledge exactly as to the model:
 *
 *  - `published` needs a source that can be looked up (a URL or a named document) and a
 *    verbatim quote; for a figure, the quote must contain its digits — the same gate the
 *    document extractor applies, so a remembered number cannot be filed as read;
 *  - `derived` needs its derivation;
 *  - `estimated` needs only a source saying whose estimate it is.
 */
export function problemsWith(draft: KnowledgeDraft, now: Date): string[] {
  const why: string[] = [];
  if (!draft.title?.trim()) why.push('Give it a title.');

  if (!scopeAllowed(draft)) {
    why.push(
      draft.scope.kind === 'client'
        ? 'A client entry needs the client named.'
        : 'Anything captured from a client\'s case stays with that client: it cannot be shared. Enter it directly from its public source to share it.',
    );
  }
  if (draft.region !== null && !(draft.region in REGIONS)) why.push(`No region "${draft.region}".`);

  if (draft.kind === 'figure') {
    why.push(...figureProblems(draft));
  } else if (draft.kind === 'statement') {
    if (!draft.statement?.trim()) why.push('A statement needs its text.');
    if (draft.path !== undefined || draft.value !== undefined) why.push('A statement carries no field or value; file a figure for that.');
  } else {
    why.push('An entry is a figure or a statement.');
  }

  const s = draft.source;
  if (!s?.from?.trim()) why.push('Say who it came from.');
  if (!s?.description?.trim()) why.push('Say what the source is.');
  if (!s || !(SOURCE_FORMATS as readonly string[]).includes(s.format)) why.push('Say what form it arrived in.');
  if (!isIsoDate(s?.receivedAt)) why.push('Give the date it was received or published.');

  if (draft.basis === 'published') {
    if (!s?.url?.trim() && !s?.document?.trim()) why.push('A published entry needs a URL or a named document someone else can find.');
    if (!s?.quote?.trim()) why.push('A published entry needs the passage quoted verbatim.');
    else if (draft.kind === 'figure' && typeof draft.value === 'number' && !digitsAppearInQuote(draft.value, s.quote)) {
      why.push('The figure does not appear in the quoted passage. Quote the line it is read from, or file it as an estimate.');
    }
  } else if (draft.basis === 'derived') {
    if (!draft.derivation?.trim()) why.push('A derived entry needs its derivation, checkable by hand.');
  } else if (draft.basis !== 'estimated') {
    why.push('The basis is published, derived or estimated.');
  }

  if (!isIsoDate(draft.validUntil)) why.push('Give the date after which it no longer applies.');
  else if (Date.parse(draft.validUntil) <= now.getTime()) why.push('The valid-until date has already passed.');
  return why;
}

function figureProblems(draft: KnowledgeDraft): string[] {
  const why: string[] = [];
  if (draft.statement !== undefined) why.push('A figure carries no statement text; file a statement for that.');
  const path = draft.path ?? '';
  const [section, key, ...rest] = path.split('.');
  const label = fieldLabel(path);
  const current = isFieldSection(section) && rest.length === 0
    ? (defaultInputs() as unknown as Record<string, Record<string, unknown>>)[section]?.[key]
    : undefined;
  if (!label || typeof current !== 'number') {
    why.push(`"${path}" is not a numeric input the model has.`);
    return why;
  }
  if (DERIVED_INPUTS[path]) why.push(`${label.label} is derived by the engine and cannot be set: ${DERIVED_INPUTS[path]}`);
  if (typeof draft.value !== 'number' || !Number.isFinite(draft.value)) why.push('A figure needs a number.');
  if (draft.unit !== label.unit) why.push(`${label.label} is held in ${label.unit}; give the value in that unit.`);
  return why;
}

/** Past its valid-until date: no longer applied, though kept on record. */
export function isExpired(entry: Pick<KnowledgeEntry, 'validUntil'>, at: Date): boolean {
  return Date.parse(entry.validUntil) <= at.getTime();
}

/**
 * Whether a viewer may see an entry at all.
 *
 * The approver sees everything, to decide on it. Anyone else sees shared entries, and a
 * client's entries only from that client's case. Outside a case, or from an unassigned
 * case, no client's entries are visible — an unassigned case is not a client.
 */
export function visibleTo(entry: Pick<KnowledgeEntry, 'scope'>, viewer: KnowledgeViewer): boolean {
  if (viewer.isApprover) return true;
  if (entry.scope.kind === 'shared') return true;
  return viewer.client !== null && normaliseClient(viewer.client) === normaliseClient(entry.scope.client);
}

/**
 * The approved, current figure a case should use for one input, or null.
 *
 * Only approved, unexpired, visible entries count. Among those the most specific wins:
 * the client's own over shared, a region's own over every-region, then the most recently
 * decided. The approver's all-seeing view is deliberately not used here — what a case
 * uses depends on the case's client, never on who happens to be looking at it.
 */
export function resolveFigure(
  entries: readonly KnowledgeEntry[],
  ask: { path: string; client: string | null; region: RegionKey | null; at: Date },
): KnowledgeEntry | null {
  const viewer: KnowledgeViewer = { client: ask.client, isApprover: false };
  const usable = entries.filter(
    (e) =>
      e.kind === 'figure' &&
      e.status === 'approved' &&
      e.path === ask.path &&
      !isExpired(e, ask.at) &&
      visibleTo(e, viewer) &&
      (e.region === null || e.region === ask.region),
  );
  const rank = (e: KnowledgeEntry) => [e.scope.kind === 'client' ? 0 : 1, e.region !== null ? 0 : 1, -Date.parse(e.decidedAt ?? e.submittedAt)];
  usable.sort((a, b) => {
    const [ra, rb] = [rank(a), rank(b)];
    for (let i = 0; i < ra.length; i += 1) if (ra[i] !== rb[i]) return ra[i] - rb[i];
    return b.id - a.id;
  });
  return usable[0] ?? null;
}

export type KnowledgeAction = 'approve' | 'reject' | 'supersede';

/** What each decision may be taken from. Rejected and superseded are final. */
const FROM: Readonly<Record<KnowledgeAction, KnowledgeStatus>> = {
  approve: 'submitted',
  reject: 'submitted',
  supersede: 'approved',
};

export function canDecide(status: KnowledgeStatus, action: KnowledgeAction): boolean {
  return FROM[action] === status;
}

/**
 * How a case records that a figure came from the knowledge base. The basis is the entry's
 * own — an estimate stays an estimate however many times it is approved — and the source
 * names the entry, so the figure can be traced to who said it and when.
 */
export function ledgerEntryFor(entry: KnowledgeEntry, at: Date): LedgerEntry {
  const s = entry.source;
  return {
    basis: entry.basis,
    // The ledger's `document` field is a document KIND id the UI resolves, not a file
    // name, so the name travels in the source text instead.
    source: `knowledge:${entry.id} — ${entry.title}. ${s.description}${s.document ? ` (${s.document}${s.page !== undefined ? `, p. ${s.page}` : ''})` : ''}, from ${s.from}, ${s.receivedAt.slice(0, 10)}${entry.derivation ? `. Derivation: ${entry.derivation}` : ''}`,
    agent: 'knowledge',
    at: at.toISOString(),
    ...(s.page !== undefined ? { page: s.page } : {}),
    ...(s.quote ? { quote: s.quote } : {}),
  };
}
