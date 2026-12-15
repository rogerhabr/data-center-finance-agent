/**
 * An employer's requirements, as the browser holds them.
 *
 * The shapes the two requirement actions return, kept here rather than imported from the
 * server so the browser bundle does not pull the model layer in behind them. They mirror
 * `api/_lib/agent/requirements.ts` and `api/_lib/agent/position.ts`; the gates that
 * produced them run on the server, and nothing here relaxes one.
 */

export type Obligation = 'mandatory' | 'optional' | 'informational';

export type Topic =
  | 'site'
  | 'capacity'
  | 'power'
  | 'cooling'
  | 'programme'
  | 'commercial'
  | 'compliance'
  | 'security'
  | 'operations'
  | 'other';

export interface Requirement {
  ref: string;
  quote: string;
  demand: string;
  obligation: Obligation;
  topic: Topic;
  page: number | null;
  /** Present only on a requirement the gate refused. */
  refused?: string;
  /**
   * The document's other wordings of this same obligation, where it states it more than once —
   * a clause and, elsewhere, a summary table restating it. Set where the sections are assembled,
   * which is the only place that sees two readings at once; never by the reader.
   */
  alsoStated?: string[];
}

export type RequirementsOutcome =
  | { kind: 'requirements'; requirements: Requirement[]; refused: Requirement[] }
  | { kind: 'unclear'; why: string };

export type Stance = 'comply' | 'exception' | 'no-comply' | 'unknown';

export interface KnownFact {
  id: string;
  statement: string;
  source: string;
}

export interface Position {
  ref: string;
  stance: Stance;
  because: string;
  cites: string[];
  question: string | null;
  /** Present when an asserted stance was downgraded for want of evidence. */
  downgraded?: string;
}

export type PositionOutcome =
  | { kind: 'positions'; positions: Position[] }
  | { kind: 'unclear'; why: string };

/** How a stance reads, and the order a response should be read in: what is open, first. */
export const STANCE_LABEL: Record<Stance, string> = {
  unknown: 'Needs an answer',
  'no-comply': 'Does not comply',
  exception: 'Exception',
  comply: 'Complies',
};

export const STANCE_ORDER: readonly Stance[] = ['unknown', 'no-comply', 'exception', 'comply'];

export const TOPIC_LABEL: Record<Topic, string> = {
  site: 'Site',
  capacity: 'Capacity',
  power: 'Power',
  cooling: 'Cooling',
  programme: 'Programme',
  commercial: 'Commercial',
  compliance: 'Compliance',
  security: 'Security',
  operations: 'Operations',
  other: 'Other',
};

/**
 * What the response looks like as a whole.
 *
 * Deliberately blunt about the mandatory requirements that are not settled, because that
 * count is the one number that decides whether a bid can be sent.
 */
export interface Summary {
  total: number;
  byStance: Record<Stance, number>;
  /** Mandatory requirements with no position taken. The reason a response is not ready. */
  openMandatory: number;
  questions: string[];
}

export function summarise(requirements: readonly Requirement[], positions: readonly Position[]): Summary {
  const byRef = new Map(requirements.map((r) => [r.ref, r]));
  const byStance: Record<Stance, number> = { comply: 0, exception: 0, 'no-comply': 0, unknown: 0 };
  const questions: string[] = [];
  let openMandatory = 0;
  for (const p of positions) {
    byStance[p.stance] += 1;
    if (p.question) questions.push(p.question);
    if (p.stance === 'unknown' && byRef.get(p.ref)?.obligation === 'mandatory') openMandatory += 1;
  }
  return { total: positions.length, byStance, openMandatory, questions };
}
