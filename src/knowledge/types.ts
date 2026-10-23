import type { RegionKey } from '../engine/types.js';

/**
 * The knowledge base: what the organisation has learned, held to the same provenance rules
 * as every figure in the model.
 *
 * Two layers, decided by the owner on 2026-10-16:
 *
 *  - SHARED expertise: loaded directly — an industry publication, a utility schedule, a
 *    lender's public criteria, the owner's own notes — and usable on every case.
 *  - CLIENT knowledge: anything that arrived through a client's case. It informs that
 *    client's cases and nothing else, permanently. There is no path that promotes it to
 *    shared: a public fact first seen in a client's papers is shared only by entering it
 *    again, directly, from its public source — so it then cites that source, not the client.
 *
 * Anyone may submit; only the approver (ADMIN_EMAILS) approves. Nothing reaches a case
 * until it is approved.
 */

export type KnowledgeKind =
  /** A value for one input of the model, e.g. `energy.tariffUsdPerKwh` = 0.055. */
  | 'figure'
  /** A judgement or fact in words, e.g. "Lenders in Kuwait cap gearing at seventy percent". */
  | 'statement';

export type KnowledgeScope = { kind: 'shared' } | { kind: 'client'; client: string };

export type KnowledgeOrigin =
  /** Loaded directly into the knowledge base, not captured from a case. */
  | { kind: 'direct' }
  /** Captured from a client's case. Always client-scoped. */
  | { kind: 'case'; modelId: string };

export type KnowledgeStatus = 'submitted' | 'approved' | 'rejected' | 'superseded';

export type KnowledgeBasis = 'published' | 'derived' | 'estimated';

/** The forms information arrives in. Recorded, because a reviewer weighs them differently. */
export const SOURCE_FORMATS = ['document', 'email', 'meeting', 'call', 'web', 'note', 'other'] as const;
export type SourceFormat = (typeof SOURCE_FORMATS)[number];

export interface KnowledgeSource {
  /** Who it came from: a person and their organisation, or a publisher. */
  from: string;
  /** What it is: "DEWA tariff schedule, slab table", "email of 12 Oct on gearing". */
  description: string;
  format: SourceFormat;
  /** When it was received or published, ISO date. */
  receivedAt: string;
  url?: string;
  /** A document's name, when one was supplied. */
  document?: string;
  page?: number;
  /** Verbatim from the source. Required for a published figure, and must contain its digits. */
  quote?: string;
}

/** What a submitter supplies. */
export interface KnowledgeDraft {
  kind: KnowledgeKind;
  title: string;
  scope: KnowledgeScope;
  origin: KnowledgeOrigin;
  /** The region a figure or statement applies to; null for every region. */
  region: RegionKey | null;
  /** Figure only: the input it sets, as `section.key`. */
  path?: string;
  value?: number;
  /** Figure only: the unit the value is in, which must be the field's stored unit. */
  unit?: string;
  /** Statement only. */
  statement?: string;
  topics?: string[];
  basis: KnowledgeBasis;
  /** Required when the basis is `derived`: the working, checkable by hand. */
  derivation?: string;
  source: KnowledgeSource;
  /** After this date the entry no longer applies and a case falls back to its estimate. ISO date. */
  validUntil: string;
}

export interface KnowledgeEntry extends KnowledgeDraft {
  id: number;
  status: KnowledgeStatus;
  submittedBy: string;
  submittedAt: string;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  supersededBy: number | null;
}

/** Who is asking, for visibility. */
export interface KnowledgeViewer {
  /** The client of the case being worked on; null outside a case, or for an unassigned case. */
  client: string | null;
  isApprover: boolean;
}
