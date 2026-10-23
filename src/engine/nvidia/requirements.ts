import type { Basis } from '../provenance.js';

/**
 * The NVIDIA MEP requirement register.
 *
 * A permanent base reference for what an NVIDIA rack-scale deployment demands of the
 * mechanical, electrical and plumbing design, and the seam the vendor documents plug
 * into. It exists so that "does this design meet NVIDIA's requirements" is a question
 * the model answers from a register a reviewer can read, rather than from whatever the
 * person building the case remembered.
 *
 * **It ships knowing the questions and not the answers, and that is deliberate.**
 * The documents live in the user's own store — `DATA CENTERS/NVIDIA DSX` — which this
 * environment cannot reach. Guessing the figures and labelling them `estimated` would
 * produce a register that looks complete, passes its own checks and misprices a hall;
 * fabricating citations to NVIDIA documents nobody here has opened would be worse,
 * because it is unfalsifiable-looking. So every requirement below carries
 * `state: 'unread'` until somebody reads it, the analysis reports *cannot assess*
 * rather than *complies*, and `verifyAt` says which document and which section settles
 * it. A missing measurement is not a measurement of zero, and an unread requirement is
 * not a satisfied one.
 *
 * What this buys before a single document arrives: an exact, ordered work list of the
 * figures a reviewer will ask for, each already bound to the model input it constrains,
 * so extracting them is transcription rather than judgement.
 *
 * **Rack power is deliberately absent.** It lives in `platforms.ts` and is already
 * sourced there. Two numbers for one quantity is a defect, not a redundancy.
 */

/** The reference architecture a requirement belongs to. */
export type NvidiaArchitecture =
  /** Applies to any rack-scale NVIDIA deployment in this model. */
  | 'rack-scale'
  /** GB200/GB300 NVL72 generation. */
  | 'nvl72'
  /** Vera Rubin generation. */
  | 'vr200';

export type RequirementDiscipline = 'electrical' | 'mechanical' | 'plumbing' | 'structural' | 'commissioning';

/**
 * How a requirement constrains a design.
 *
 * `max` and `min` are one-sided limits on a model input. `window` is a band. `stated`
 * is a requirement with no single number — a materials list, a procedure, a standard to
 * comply with — which still has to be recorded, because a design that ignores it fails
 * review just as hard as one that exceeds a temperature.
 */
export type RequirementSense = 'max' | 'min' | 'window' | 'stated';

/** A value that has been read from a document, or computed from one. */
interface SourcedValue {
  state: 'sourced';
  /** Single figure for `max`/`min`; `[low, high]` for `window`; null for `stated`. */
  value: number | readonly [number, number] | null;
  basis: Extract<Basis, 'published' | 'derived'>;
  /** The document, named precisely enough to find the figure again. */
  source: string;
  url?: string;
  /** Which table or section, and anything done to the figure. */
  method: string;
  verified: boolean;
  verifiedOn?: string;
}

/** A figure nobody has published, carried openly as a guess. */
interface EstimatedValue {
  state: 'estimated';
  value: number | readonly [number, number] | null;
  basis: Extract<Basis, 'estimated'>;
  source: string;
  method: string;
  /** What would settle it. */
  verifyAt: string;
}

/**
 * The requirement exists; its value has not been read.
 *
 * Distinct from an estimate, and the distinction is the point of the register. An
 * estimate is a number somebody chose. This is the absence of a number, and it must
 * never be allowed to read as compliance.
 */
interface UnreadValue {
  state: 'unread';
  value: null;
  /** The document and section that settles it. */
  verifyAt: string;
  /** What to look for, so the extraction is unambiguous. */
  method: string;
}

export type RequirementValue = SourcedValue | EstimatedValue | UnreadValue;

export interface NvidiaRequirement {
  /** Dotted, stable, and used as the provenance id: `nvidia.<discipline>.<slug>`. */
  id: string;
  architecture: NvidiaArchitecture;
  discipline: RequirementDiscipline;
  /** What the requirement is, in a line a reviewer would recognise. */
  label: string;
  sense: RequirementSense;
  unit: string;
  /**
   * The model input this constrains, as a dotted path, or null when the model does not
   * carry the quantity yet.
   *
   * Null is not a gap in the register — it is a gap in the model, and naming it here is
   * how it stops being invisible. A requirement with nothing to check against is
   * reported as unassessable for that reason rather than silently skipped.
   */
  binds: string | null;
  /** Why it matters, for whoever reads the finding cold. */
  why: string;
  value: RequirementValue;
}

/**
 * Electrical.
 *
 * The step-load entries are the ones least likely to be in a generic MEP spec and most
 * likely to matter: a training job synchronises tens of thousands of accelerators, so a
 * hall's load can move by a large fraction of its rating in under a second, repeatedly.
 * That is a UPS, generator and power-quality question before it is an IT one, and the
 * model has nowhere to put it today — which is why `binds` is null on several of them.
 */
const ELECTRICAL: NvidiaRequirement[] = [
  {
    id: 'nvidia.electrical.rackFeedTopology',
    architecture: 'rack-scale',
    discipline: 'electrical',
    label: 'Rack power feed topology and voltage',
    sense: 'stated',
    unit: '',
    binds: null,
    why: 'Sets busway rating, whip count and breaker coordination for the whole white space. Getting it from the reference design rather than from precedent is the difference between a hall that energises and one that is rewired.',
    value: {
      state: 'unread',
      value: null,
      verifyAt: 'NVIDIA DSX — electrical reference design: rack input voltage, phases, feed count per rack and redundancy',
      method: 'Record nominal voltage, phase configuration, number of feeds per rack and whether they are A/B independent.',
    },
  },
  {
    id: 'nvidia.electrical.stepLoadPct',
    architecture: 'rack-scale',
    discipline: 'electrical',
    label: 'Worst-case synchronised load step',
    sense: 'max',
    unit: '% of rack rating',
    binds: null,
    why: 'A synchronised job start or halt moves a whole hall at once. It sizes UPS transient response, generator governor response and the ride-through the design has to carry, and no part of this model represents it yet.',
    value: {
      state: 'unread',
      value: null,
      verifyAt: 'NVIDIA DSX — power delivery: transient load profile, step magnitude and repetition rate',
      method: 'Record the step as a share of rack rating, its rise time, and how often it may repeat.',
    },
  },
  {
    id: 'nvidia.electrical.rideThroughMs',
    architecture: 'rack-scale',
    discipline: 'electrical',
    label: 'Required ride-through on loss of utility',
    sense: 'min',
    unit: 'ms',
    binds: null,
    why: 'Sets whether the UPS topology can be line-interactive or must be double conversion, and the minimum stored energy. It is a capital number, not a detail.',
    value: {
      state: 'unread',
      value: null,
      verifyAt: 'NVIDIA DSX — power delivery: ride-through and permissible interruption',
      method: 'Record the permissible interruption in milliseconds and the voltage envelope during it.',
    },
  },
  {
    id: 'nvidia.electrical.distributionRedundancy',
    architecture: 'rack-scale',
    discipline: 'electrical',
    label: 'Minimum electrical distribution redundancy',
    sense: 'stated',
    unit: '',
    binds: 'technical.electricalRedundancy',
    why: 'The model already carries N, N+1 and 2N on electrical distribution and prices each. Which one the reference design actually requires decides whether the case is under-built or gold-plated.',
    value: {
      state: 'unread',
      value: null,
      verifyAt: 'NVIDIA DSX — electrical reference design: redundancy and concurrent maintainability',
      method: 'Record the required topology and whether concurrent maintainability is demanded, mapping onto N / N+1 / 2N.',
    },
  },
  {
    id: 'nvidia.electrical.harmonicDistortionPct',
    architecture: 'rack-scale',
    discipline: 'electrical',
    label: 'Permissible voltage total harmonic distortion at the rack',
    sense: 'max',
    unit: '% THD',
    binds: null,
    why: 'Drives transformer k-factor, filter provision and cable derating. A limit tighter than the local code turns into equipment the BOQ does not currently carry.',
    value: {
      state: 'unread',
      value: null,
      verifyAt: 'NVIDIA DSX — power quality: harmonic and voltage distortion limits at the rack input',
      method: 'Record the THD limit and the point of measurement; note any individual-harmonic limits separately.',
    },
  },
];

/**
 * Mechanical — the liquid loops.
 *
 * These bind directly onto inputs the model already drives its thermal and hydraulic
 * calculation from, so the moment the figures are read the design is checkable against
 * them without any further wiring. The facility water supply temperature in particular
 * is the single figure that decides whether a site can reject heat dry, and therefore
 * whether it needs a cooling tower, make-up water and a water tariff at all.
 */
const MECHANICAL: NvidiaRequirement[] = [
  {
    id: 'nvidia.mechanical.fwsSupplyMaxC',
    architecture: 'rack-scale',
    discipline: 'mechanical',
    label: 'Maximum facility water supply temperature to the CDU',
    sense: 'max',
    unit: '°C',
    binds: 'technical.fwsLiquidSupplyTempC',
    why: 'The hinge of the whole mechanical design. A high permissible supply temperature allows dry heat rejection in a hot climate and removes the cooling tower, its make-up water and its water tariff; a low one forces chillers and changes the energy line for the life of the asset.',
    value: {
      state: 'unread',
      value: null,
      verifyAt: 'NVIDIA DSX — liquid cooling: facility water supply temperature limits at the CDU primary',
      method: 'Record the maximum continuous supply temperature and any short-term excursion allowance separately.',
    },
  },
  {
    id: 'nvidia.mechanical.tcsSupplyWindowC',
    architecture: 'rack-scale',
    discipline: 'mechanical',
    label: 'Technology cooling supply temperature to the cold plates',
    sense: 'window',
    unit: '°C',
    binds: 'technical.tcsSupplyTempC',
    why: 'Too high and the silicon throttles; too low and the loop risks condensation on the secondary side. The model already runs its cold-plate loop off this figure.',
    value: {
      state: 'unread',
      value: null,
      verifyAt: 'NVIDIA DSX — liquid cooling: secondary loop supply temperature range at the rack manifold',
      method: 'Record the permitted band, not a single set point, and note the dew-point constraint that sets the lower end.',
    },
  },
  {
    id: 'nvidia.mechanical.rackFlowLpm',
    architecture: 'nvl72',
    discipline: 'mechanical',
    label: 'Required coolant flow per rack',
    sense: 'min',
    unit: 'l/min',
    binds: null,
    why: 'Sizes the secondary pumps, the manifolds and every pipe in the room, and with the permitted temperature rise it fixes how much heat a rack can actually reject. The model computes hydraulics but does not yet hold a per-rack flow requirement to check them against.',
    value: {
      state: 'unread',
      value: null,
      verifyAt: 'NVIDIA DSX — liquid cooling: per-rack flow rate and permitted temperature rise',
      method: 'Record flow per rack at the design heat load, with the corresponding supply-to-return rise.',
    },
  },
  {
    id: 'nvidia.mechanical.rackPressureDropKpa',
    architecture: 'nvl72',
    discipline: 'mechanical',
    label: 'Rack-side pressure drop and maximum operating pressure',
    sense: 'max',
    unit: 'kPa',
    binds: null,
    why: 'The pressure budget decides pump head and whether the secondary loop can be a single circuit. Exceeding the rack maximum is a warranty matter, not a performance one.',
    value: {
      state: 'unread',
      value: null,
      verifyAt: 'NVIDIA DSX — liquid cooling: rack pressure drop at design flow, and maximum permissible operating pressure',
      method: 'Record the drop across the rack at design flow and the absolute pressure limit at the rack inlet, which are two different numbers.',
    },
  },
  {
    id: 'nvidia.mechanical.cduRedundancy',
    architecture: 'rack-scale',
    discipline: 'mechanical',
    label: 'Minimum CDU and pump redundancy',
    sense: 'stated',
    unit: '',
    binds: 'technical.mechanicalRedundancy',
    why: 'A liquid-cooled hall has no thermal inertia to speak of: loss of flow is loss of compute in seconds. The model prices N, N+1 and 2N on the mechanical side already.',
    value: {
      state: 'unread',
      value: null,
      verifyAt: 'NVIDIA DSX — liquid cooling: CDU redundancy and loss-of-flow behaviour',
      method: 'Record the required CDU redundancy, pump redundancy within the CDU, and the permitted time to restore flow.',
    },
  },
  {
    id: 'nvidia.mechanical.residualAirKwPerRack',
    architecture: 'nvl72',
    discipline: 'mechanical',
    label: 'Residual air-cooled load per rack',
    sense: 'max',
    unit: 'kW/rack',
    binds: 'technical.airRackKw',
    why: 'Direct liquid cooling never takes the whole rack. What is left is an air system that still needs CRAHs, airflow and an inlet condition, and the split is what the model uses to size both.',
    value: {
      state: 'unread',
      value: null,
      verifyAt: 'NVIDIA DSX — thermal: liquid-to-air split per rack, and the air-side inlet condition',
      method: 'Record the air-cooled share in kW per rack and the ASHRAE class the inlet must satisfy.',
    },
  },
];

/**
 * Plumbing — water chemistry and cleanliness.
 *
 * The category most often left to the contractor and the one that destroys cold plates.
 * Microchannels in a cold plate are measured in the hundreds of microns, so filtration,
 * materials compatibility and flushing acceptance are not general good practice here;
 * they are the difference between a hall that runs and a hall that clogs.
 */
const PLUMBING: NvidiaRequirement[] = [
  {
    id: 'nvidia.plumbing.filtrationMicron',
    architecture: 'rack-scale',
    discipline: 'plumbing',
    label: 'Secondary loop filtration rating',
    sense: 'max',
    unit: 'µm',
    binds: null,
    why: 'Cold-plate microchannels are narrow enough that ordinary chilled-water filtration will not protect them. This sets the filter specification and its maintenance interval.',
    value: {
      state: 'unread',
      value: null,
      verifyAt: 'NVIDIA DSX — coolant: filtration rating and maintenance interval',
      method: 'Record the absolute rating in microns, and whether it is required on the secondary loop only or on the facility side too.',
    },
  },
  {
    id: 'nvidia.plumbing.coolantChemistry',
    architecture: 'rack-scale',
    discipline: 'plumbing',
    label: 'Coolant chemistry and materials compatibility',
    sense: 'stated',
    unit: '',
    binds: null,
    why: 'Fixes the permitted glycol, inhibitor and biocide, and usually excludes whole metals from the wetted path. An excluded material discovered during commissioning is a re-pipe.',
    value: {
      state: 'unread',
      value: null,
      verifyAt: 'NVIDIA DSX — coolant: approved fluids, inhibitors, and prohibited wetted materials',
      method: 'Record approved fluid and concentration, pH and conductivity limits, and the list of prohibited wetted materials verbatim.',
    },
  },
  {
    id: 'nvidia.plumbing.flushAcceptance',
    architecture: 'rack-scale',
    discipline: 'plumbing',
    label: 'Pre-commissioning flush and water sample acceptance',
    sense: 'stated',
    unit: '',
    binds: null,
    why: 'The acceptance criterion that gates energisation. It belongs in the programme and the procurement schedule, because a failed sample is re-flushing on the critical path, not a snag.',
    value: {
      state: 'unread',
      value: null,
      verifyAt: 'NVIDIA DSX — commissioning: flushing procedure and coolant sample acceptance limits',
      method: 'Record particle count or turbidity limits, the number of consecutive passing samples, and who witnesses them.',
    },
  },
];

/** Structural — the loads a liquid-cooled rack puts into the slab. */
const STRUCTURAL: NvidiaRequirement[] = [
  {
    id: 'nvidia.structural.rackWeightKg',
    architecture: 'nvl72',
    discipline: 'structural',
    label: 'Populated rack weight and floor loading',
    sense: 'max',
    unit: 'kg/rack',
    binds: null,
    why: 'A filled rack-scale cabinet is heavy enough to drive slab design and to rule out raised floors and some existing shells outright. It also sets the delivery route and the rigging method.',
    value: {
      state: 'unread',
      value: null,
      verifyAt: 'NVIDIA DSX — mechanical installation: populated rack weight, point loads and floor loading',
      method: 'Record shipping and populated weight, the point loads at the feet, and any distributed floor loading requirement.',
    },
  },
  {
    id: 'nvidia.structural.serviceClearanceMm',
    architecture: 'nvl72',
    discipline: 'structural',
    label: 'Service clearances front and rear',
    sense: 'min',
    unit: 'mm',
    binds: null,
    why: 'Drives the white-space grid and therefore how much hall a given megawatt needs, which is a capex figure rather than a layout detail.',
    value: {
      state: 'unread',
      value: null,
      verifyAt: 'NVIDIA DSX — mechanical installation: aisle and service clearances',
      method: 'Record front, rear and side clearances, and any requirement for rear access with the rack in place.',
    },
  },
];

/** Commissioning — what has to be demonstrated before the load is accepted. */
const COMMISSIONING: NvidiaRequirement[] = [
  {
    id: 'nvidia.commissioning.integratedTest',
    architecture: 'rack-scale',
    discipline: 'commissioning',
    label: 'Integrated systems test requirement',
    sense: 'stated',
    unit: '',
    binds: null,
    why: 'Decides whether the programme needs a load-bank campaign at full power and for how long, which is weeks on the critical path and a line in the procurement schedule.',
    value: {
      state: 'unread',
      value: null,
      verifyAt: 'NVIDIA DSX — commissioning: integrated systems test scope, duration and load profile',
      method: 'Record the required level, the duration at full load, and whether the transient profile must be reproduced.',
    },
  },
];

export const NVIDIA_REQUIREMENTS: readonly NvidiaRequirement[] = [
  ...ELECTRICAL,
  ...MECHANICAL,
  ...PLUMBING,
  ...STRUCTURAL,
  ...COMMISSIONING,
];

/** How settled the register is. The unread count is the work list, and it should fall. */
export function requirementTally(requirements: readonly NvidiaRequirement[] = NVIDIA_REQUIREMENTS): {
  total: number;
  sourced: number;
  estimated: number;
  unread: number;
  /** Requirements with no model input to check against: gaps in the model, not the register. */
  unbound: number;
} {
  return {
    total: requirements.length,
    sourced: requirements.filter((r) => r.value.state === 'sourced').length,
    estimated: requirements.filter((r) => r.value.state === 'estimated').length,
    unread: requirements.filter((r) => r.value.state === 'unread').length,
    unbound: requirements.filter((r) => r.binds === null).length,
  };
}

/**
 * The read requirements, as provenance entries for the main audit.
 *
 * A figure that has been read from a document is a reference value like any other and
 * must not escape `npm run audit:provenance` just because it arrived through this
 * register. Unread requirements are deliberately excluded: they carry no figure, so they
 * would inflate the estimate count with things nobody has estimated. `npm run
 * audit:nvidia` counts those.
 *
 * `verifyAt` is set on every entry, including sourced ones, because these documents are
 * not public and there is no URL to give — the place to settle the figure is the
 * document and its section, which is exactly what a reviewer needs to be told.
 */
export function nvidiaProvenance(
  requirements: readonly NvidiaRequirement[] = NVIDIA_REQUIREMENTS,
): {
  id: string;
  label: string;
  basis: Basis;
  source: string;
  method: string;
  verified: boolean;
  verifiedOn?: string;
  verifyAt: string;
}[] {
  return requirements.flatMap((r) => {
    if (r.value.state === 'unread') return [];
    const shared = {
      id: r.id,
      label: `NVIDIA requirement — ${r.label}`,
      source: r.value.source,
      method: r.value.method,
    };
    return [
      r.value.state === 'sourced'
        ? {
            ...shared,
            basis: r.value.basis as Basis,
            verified: r.value.verified,
            ...(r.value.verifiedOn ? { verifiedOn: r.value.verifiedOn } : {}),
            verifyAt: `${r.value.source} — ${r.value.method}`,
          }
        : {
            ...shared,
            basis: 'estimated' as Basis,
            verified: false,
            verifyAt: r.value.verifyAt,
          },
    ];
  });
}
