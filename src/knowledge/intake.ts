import { applyBlocker, type Finding } from '../agent/extraction.js';
import { FIELD_HINTS } from '../agent/fieldHints.js';
import { DERIVED_INPUTS, defaultInputs } from '../engine/defaults.js';
import type { RegionKey } from '../engine/types.js';
import { fieldLabel } from '../grid/labels.js';
import type { KnowledgeBasis, KnowledgeDraft, KnowledgeOrigin, KnowledgeScope, SourceFormat } from './types.js';

/**
 * Knowledge in, from whatever it arrived as.
 *
 * Words — an email, meeting notes, a call, a judgement — are filed as statements as they
 * stand. Figures in a document are read by the existing extractor (api/_lib/agent/extract.ts),
 * whose gate refuses any figure not stated in its quote; each figure it finds becomes a
 * draft here, which a person reviews and submits, and the approver approves. Nothing in
 * this file reaches a case.
 */

/** The fields the extractor is asked to look for: every named numeric input the engine does not derive. */
export function knowledgeFields(): Array<{ path: string; label: string; unit: string; hint: string }> {
  const inputs = defaultInputs() as unknown as Record<string, Record<string, unknown>>;
  return Object.entries(FIELD_HINTS)
    .filter(([path]) => {
      const [section, key] = path.split('.');
      return typeof inputs[section]?.[key] === 'number' && !DERIVED_INPUTS[path];
    })
    .map(([path, hint]) => ({ path, label: hint.label, unit: hint.unit, hint: hint.hint }));
}

/**
 * The basis a figure from this kind of source starts at.
 *
 * A figure stated in a document or on a web page, with its quote, is what the case ledger
 * already records as `published` when the extractor reads it — a reviewer can open the
 * page and see it. A quote from an email, a meeting, a call or a note shows what a person
 * said, not a published rate: it starts as an estimate, with the quote kept as evidence.
 * The submitter may change it; the rules still decide whether it stands.
 */
export function startingBasis(format: SourceFormat): KnowledgeBasis {
  return format === 'document' || format === 'web' ? 'published' : 'estimated';
}

export interface IntakeMeta {
  /** The file or message name, which the source then names. */
  document: string;
  from: string;
  format: SourceFormat;
  receivedAt: string;
  url?: string;
  scope: KnowledgeScope;
  origin: KnowledgeOrigin;
  region: RegionKey | null;
  validUntil: string;
}

/**
 * A draft for every figure the extractor found and that could stand, and the reason for
 * each one that could not.
 *
 * A missing figure makes nothing: an absence is not a figure of nought. A found one is
 * held back, with its reason, when the extractor's gate refused it, or when the case's own
 * Apply would refuse it — a derived field, or a unit that is not the field's (a tariff in
 * fils is not a tariff in dollars) — through the same `applyBlocker` the document path
 * uses, so the knowledge base cannot accept what a case would refuse.
 */
export function draftsFromFindings(
  findings: readonly Finding[],
  meta: IntakeMeta,
): { drafts: KnowledgeDraft[]; held: Array<{ path: string; why: string }> } {
  const drafts: KnowledgeDraft[] = [];
  const held: Array<{ path: string; why: string }> = [];
  for (const f of findings) {
    if (!f.found) continue;
    if (f.refused) {
      held.push({ path: f.path, why: f.refused });
      continue;
    }
    if (typeof f.value !== 'number' || !Number.isFinite(f.value) || !f.quote) {
      held.push({ path: f.path, why: 'Found, but with no figure and quote to file.' });
      continue;
    }
    const blocked = applyBlocker(f);
    if (blocked) {
      held.push({ path: f.path, why: blocked });
      continue;
    }
    const label = fieldLabel(f.path);
    if (!label) {
      held.push({ path: f.path, why: `${f.path} is not a field the knowledge base can hold.` });
      continue;
    }
    drafts.push({
      kind: 'figure',
      title: `${label.label} — ${meta.document}`,
      scope: meta.scope,
      origin: meta.origin,
      region: meta.region,
      path: f.path,
      value: f.value,
      unit: label.unit,
      basis: startingBasis(meta.format),
      source: {
        from: meta.from,
        description: `Read from ${meta.document}`,
        format: meta.format,
        receivedAt: meta.receivedAt,
        document: meta.document,
        ...(meta.url ? { url: meta.url } : {}),
        ...(f.page !== null ? { page: f.page } : {}),
        quote: f.quote,
      },
      validUntil: meta.validUntil,
    });
  }
  return { drafts, held };
}

/** A statement from words as they arrived: an email, notes, a call. */
export function statementDraft(
  text: string,
  meta: Omit<IntakeMeta, 'document'> & { title: string; topics?: string[]; document?: string },
): KnowledgeDraft {
  return {
    kind: 'statement',
    title: meta.title,
    scope: meta.scope,
    origin: meta.origin,
    region: meta.region,
    statement: text.trim(),
    topics: meta.topics ?? [],
    basis: 'estimated',
    source: {
      from: meta.from,
      description: meta.document ? `From ${meta.document}` : `${meta.format === 'meeting' ? 'Meeting' : meta.format === 'call' ? 'Call' : meta.format === 'email' ? 'Email' : 'Note'} from ${meta.from}`,
      format: meta.format,
      receivedAt: meta.receivedAt,
      ...(meta.document ? { document: meta.document } : {}),
      ...(meta.url ? { url: meta.url } : {}),
    },
    validUntil: meta.validUntil,
  };
}
