import { NVIDIA_REQUIREMENTS, requirementTally, type NvidiaRequirement } from './requirements.js';
import type { ModelInputs } from '../types.js';

/**
 * Check a design against the NVIDIA MEP requirement register.
 *
 * The analysis has three outcomes and the third is the one that matters most today:
 * `meets`, `breaches`, and `unassessable`. An unread requirement is unassessable, and it
 * must never collapse into `meets` — a register that reports a clean sheet because
 * nobody has read the documents is worse than no register, since it would be believed.
 *
 * So the verdict is deliberately unable to be positive while anything is unread. There
 * is no arrangement of inputs that makes this return "compliant" on the register as it
 * ships. That is the honest state of the knowledge, and it converts into a precise work
 * list: every `unassessable` finding names the document and section that settles it.
 */

export type RequirementOutcome = 'meets' | 'breaches' | 'unassessable';

export interface RequirementFinding {
  id: string;
  label: string;
  discipline: NvidiaRequirement['discipline'];
  outcome: RequirementOutcome;
  /** What the design does, where the design carries the quantity. */
  designValue: number | null;
  /** What the requirement demands, where it has been read. */
  required: number | readonly [number, number] | null;
  /** One line, carrying the numbers rather than the name of a rule. */
  detail: string;
  /** Where to go to settle it, on anything unassessable. */
  verifyAt?: string;
}

export interface NvidiaAnalysis {
  findings: readonly RequirementFinding[];
  /**
   * Null until every requirement can be assessed.
   *
   * Not `false`, and not `true`: with requirements unread the compliance of the design
   * is unknown, and a boolean would force that into a claim in one direction or the
   * other. Both would be wrong.
   */
  compliant: boolean | null;
  meets: number;
  breaches: number;
  unassessable: number;
  /** Why compliance is unknown, in a line, when it is. */
  why: string;
}

/** Read a dotted path off the inputs, returning null for anything not a finite number. */
function designValueAt(inputs: ModelInputs, path: string | null): number | null {
  if (path === null) return null;
  let node: unknown = inputs;
  for (const key of path.split('.')) {
    if (node === null || typeof node !== 'object') return null;
    node = (node as Record<string, unknown>)[key];
  }
  return typeof node === 'number' && Number.isFinite(node) ? node : null;
}

function assess(requirement: NvidiaRequirement, inputs: ModelInputs): RequirementFinding {
  const { id, label, discipline, sense, unit, binds, value } = requirement;
  const designValue = designValueAt(inputs, binds);
  const base = { id, label, discipline, designValue };

  if (value.state === 'unread') {
    return {
      ...base,
      outcome: 'unassessable',
      required: null,
      detail:
        `Not yet read from the NVIDIA documents, so whether this design meets it is unknown — not assumed. ` +
        (binds === null
          ? 'The model also carries no input for this quantity, so it would need one before the figure could be checked.'
          : `The design currently sets ${binds} to ${designValue === null ? 'nothing' : `${designValue}${unit}`}.`),
      verifyAt: value.verifyAt,
    };
  }

  // A `stated` requirement is a procedure or a materials list, not a threshold. Reading
  // it is progress; it still cannot be checked arithmetically against an input.
  if (sense === 'stated' || value.value === null) {
    return {
      ...base,
      outcome: 'unassessable',
      required: null,
      detail: `Read from ${value.source}, but it is a stated requirement rather than a limit, so it is checked by review of the design rather than against a number here.`,
      verifyAt: value.state === 'estimated' ? value.verifyAt : undefined,
    };
  }

  if (designValue === null) {
    return {
      ...base,
      outcome: 'unassessable',
      required: value.value,
      detail:
        binds === null
          ? `Requirement is known (${value.source}) but the model carries no input for it, so there is nothing to check. That is a gap in the model, not in the register.`
          : `Requirement is known (${value.source}) but the design has no value at ${binds}.`,
    };
  }

  const label1 = `${designValue}${unit}`;
  if (sense === 'window') {
    const [low, high] = value.value as readonly [number, number];
    const inside = designValue >= low && designValue <= high;
    return {
      ...base,
      outcome: inside ? 'meets' : 'breaches',
      required: [low, high],
      detail: inside
        ? `${label1} sits inside the required ${low}–${high}${unit}, per ${value.source}.`
        : `${label1} is outside the required ${low}–${high}${unit}, per ${value.source}.`,
    };
  }

  const limit = value.value as number;
  const ok = sense === 'max' ? designValue <= limit : designValue >= limit;
  return {
    ...base,
    outcome: ok ? 'meets' : 'breaches',
    required: limit,
    detail: ok
      ? `${label1} against a ${sense === 'max' ? 'maximum' : 'minimum'} of ${limit}${unit}, per ${value.source}.`
      : `${label1} ${sense === 'max' ? 'exceeds the maximum' : 'is below the minimum'} of ${limit}${unit}, per ${value.source}.`,
  };
}

export function analyseNvidiaRequirements(
  inputs: ModelInputs,
  requirements: readonly NvidiaRequirement[] = NVIDIA_REQUIREMENTS,
): NvidiaAnalysis {
  const findings = requirements.map((r) => assess(r, inputs));
  const meets = findings.filter((f) => f.outcome === 'meets').length;
  const breaches = findings.filter((f) => f.outcome === 'breaches').length;
  const unassessable = findings.filter((f) => f.outcome === 'unassessable').length;
  const tally = requirementTally(requirements);

  return {
    findings,
    /*
     * Three states, and the null is load-bearing. A breach is a definite no. A clean
     * sheet with nothing unassessable is a yes. Anything unassessable leaves the answer
     * unknown, and saying so is the only honest option: a `false` would blame the design
     * for the register's gaps, and a `true` would claim a check nobody performed.
     */
    compliant: breaches > 0 ? false : unassessable > 0 ? null : true,
    meets,
    breaches,
    unassessable,
    why:
      breaches > 0
        ? `${breaches} of ${findings.length} requirements are breached by this design.`
        : unassessable === 0
          ? `All ${findings.length} requirements are read and met by this design.`
          : `${unassessable} of ${findings.length} requirements cannot be assessed: ` +
            `${tally.unread} have not been read from the NVIDIA documents` +
            (tally.unbound > 0 ? ` and ${tally.unbound} have no model input to check against` : '') +
            '. Compliance is unknown rather than absent.',
  };
}
