import { REGIONS } from '../engine/reference.js';
import type { RegionKey } from '../engine/types.js';
import { fieldLabel } from '../grid/labels.js';
import { isExpired, normaliseClient } from './rules.js';
import type { KnowledgeBasis, KnowledgeDraft, KnowledgeEntry, SourceFormat } from './types.js';

/**
 * What the Knowledge panel shows and sends, as pure functions, so every decision the
 * screen makes is tested here and the component only draws it.
 */

/** The form as typed: strings, as inputs give them. */
export interface KnowledgeForm {
  kind: 'figure' | 'statement';
  title: string;
  /** 'shared' loads it directly; 'case' captures it from the open case, for its client only. */
  scope: 'shared' | 'case';
  region: RegionKey | '';
  path: string;
  value: string;
  statement: string;
  topics: string;
  basis: KnowledgeBasis;
  derivation: string;
  from: string;
  description: string;
  format: SourceFormat;
  receivedAt: string;
  url: string;
  document: string;
  page: string;
  quote: string;
  validUntil: string;
}

export function emptyForm(today: Date): KnowledgeForm {
  const iso = today.toISOString().slice(0, 10);
  const nextYear = new Date(today);
  nextYear.setUTCFullYear(nextYear.getUTCFullYear() + 1);
  return {
    kind: 'figure',
    title: '',
    scope: 'shared',
    region: '',
    path: 'energy.tariffUsdPerKwh',
    value: '',
    statement: '',
    topics: '',
    basis: 'estimated',
    derivation: '',
    from: '',
    description: '',
    format: 'document',
    receivedAt: iso,
    url: '',
    document: '',
    page: '',
    quote: '',
    // A year, as a starting point the submitter is shown and can change: knowledge that
    // never lapses is knowledge nobody re-checks.
    validUntil: nextYear.toISOString().slice(0, 10),
  };
}

/**
 * The draft a form makes. A figure's unit is the field's own, never typed, so a figure
 * cannot be filed in the wrong unit from this screen. A capture from the case is drafted
 * as the server will file it — under the case's client — so the problems shown before
 * submitting are the problems the server will find.
 */
export function draftFromForm(form: KnowledgeForm, ctx: { modelId: string | null; client: string | null }): KnowledgeDraft {
  const trimmed = (s: string) => s.trim() || undefined;
  const page = Number.parseInt(form.page, 10);
  const value = Number(form.value.replace(/,/g, ''));
  /*
   * Fails closed. Asked to keep it with a client, it is drafted under a client — with no
   * case open, or a case with no client, that client is blank and the rules refuse it
   * ("A client entry needs the client named"). It is never quietly filed as shared: that
   * would put one client's information in front of every other.
   */
  const scope: KnowledgeDraft['scope'] = form.scope === 'case' ? { kind: 'client', client: normaliseClient(ctx.client ?? '') } : { kind: 'shared' };
  const origin: KnowledgeDraft['origin'] = form.scope === 'case' && ctx.modelId !== null ? { kind: 'case', modelId: ctx.modelId } : { kind: 'direct' };
  return {
    kind: form.kind,
    title: form.title.trim(),
    scope,
    origin,
    region: form.region === '' ? null : form.region,
    ...(form.kind === 'figure'
      ? { path: form.path, value: form.value.trim() === '' ? Number.NaN : value, unit: fieldLabel(form.path)?.unit ?? '' }
      : {
          statement: form.statement.trim(),
          topics: form.topics
            .split(',')
            .map((t) => t.trim())
            .filter(Boolean),
        }),
    basis: form.basis,
    ...(form.basis === 'derived' ? { derivation: form.derivation.trim() } : {}),
    source: {
      from: form.from.trim(),
      description: form.description.trim(),
      format: form.format,
      receivedAt: form.receivedAt,
      ...(trimmed(form.url) ? { url: form.url.trim() } : {}),
      ...(trimmed(form.document) ? { document: form.document.trim() } : {}),
      ...(Number.isInteger(page) && page > 0 ? { page } : {}),
      ...(trimmed(form.quote) ? { quote: form.quote.trim() } : {}),
    },
    validUntil: form.validUntil,
  };
}

export interface EntryView {
  id: number;
  title: string;
  /** "0.0165 USD per kWh — Electricity tariff", or the statement itself. */
  body: string;
  basis: string;
  scope: string;
  region: string;
  source: string;
  /**
   * Who filed it, as the approver needs to see it.
   *
   * On the list because the agent can now file one (src/agent/propose.ts), and an approver
   * weighing an entry has to know whether a person wrote it or a model proposed it. Shown
   * for every entry, not only the agent's: a line that appears only on the agent's would be
   * read as a warning rather than as attribution.
   */
  submitted: string;
  status: KnowledgeEntry['status'];
  /** Whether a case would use it now. */
  live: boolean;
  /** Why a case would not use it, when it would not. */
  note: string | null;
}

const BASIS_LABEL: Readonly<Record<KnowledgeBasis, string>> = {
  published: 'Published',
  derived: 'Derived',
  estimated: 'Estimate',
};

export function describeEntry(e: KnowledgeEntry, now: Date): EntryView {
  const lapsed = isExpired(e, now);
  const label = e.kind === 'figure' ? fieldLabel(e.path ?? '')?.label ?? e.path : null;
  const s = e.source;
  const note =
    e.status === 'submitted'
      ? 'Waiting for the approver.'
      : e.status === 'rejected'
        ? `Rejected${e.decisionNote ? `: ${e.decisionNote}` : '.'}`
        : e.status === 'superseded'
          ? `Superseded by #${e.supersededBy}.`
          : lapsed
            ? `Lapsed on ${e.validUntil.slice(0, 10)}; cases are back on their estimate until it is renewed.`
            : null;
  return {
    id: e.id,
    title: e.title,
    body: e.kind === 'figure' ? `${e.value} ${e.unit} — ${label}` : e.statement ?? '',
    basis: BASIS_LABEL[e.basis],
    scope: e.scope.kind === 'shared' ? 'Shared expertise' : `Client: ${e.scope.client}`,
    region: e.region ? REGIONS[e.region]?.label ?? e.region : 'Every region',
    source: `${s.from} · ${s.description}${s.document ? ` · ${s.document}${s.page ? `, p. ${s.page}` : ''}` : ''} · ${s.receivedAt.slice(0, 10)}`,
    submitted: `Filed by ${e.submittedBy} on ${e.submittedAt.slice(0, 10)}`,
    status: e.status,
    live: e.status === 'approved' && !lapsed,
    note,
  };
}

/**
 * The order the list reads in: what cases use now, then what waits on the approver, then
 * what no longer applies. Newest first within each.
 */
export function orderForList(entries: readonly KnowledgeEntry[], now: Date): KnowledgeEntry[] {
  const rank = (e: KnowledgeEntry) => (e.status === 'approved' && !isExpired(e, now) ? 0 : e.status === 'submitted' ? 1 : 2);
  return [...entries].sort((a, b) => rank(a) - rank(b) || Date.parse(b.submittedAt) - Date.parse(a.submittedAt) || b.id - a.id);
}

/** Entries matching a search across title, text, field, source and client. */
export function matches(e: KnowledgeEntry, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const hay = [e.title, e.statement, e.path, e.path ? fieldLabel(e.path)?.label : '', e.source.from, e.source.description, e.source.document, e.scope.kind === 'client' ? e.scope.client : 'shared', ...(e.topics ?? [])]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  return hay.includes(q);
}
