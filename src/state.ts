import {
  defaultInputs,
  defaultProcurement,
  derivedCostBasis,
  withDerivedInputs,
} from './engine/defaults.js';
import { designDayC } from './engine/climate.js';
import { emptyLedger } from './engine/ledger.js';
import { heatSplit, topologyCaptureRate } from './engine/deployment.js';
import { REGIONS } from './engine/reference.js';
import type { ModelInputs, RegionKey, TechnicalInputs } from './engine/types.js';
import { coolingProfileFor } from './engine/coolingProfile.js';
import { resolveDeployment } from './engine/deployment.js';

const STORE_KEY = 'dcfa.savedModels.v1';

export type Stage =
  | 'populate'
  | 'grid'
  | 'architecture'
  | 'cost'
  | 'boq'
  | 'assumptions'
  | 'programme'
  | 'procurement'
  | 'financing'
  | 'sensitivity'
  | 'review'
  | 'panel'
  | 'export';

/**
 * The four movements of a case.
 *
 * Nine equal boxes in a row is a menu, not a method. The work actually has an
 * arc -- you describe the building, you commit to delivering and funding it, you
 * try to break it, and only then do you argue it and hand it over -- and the
 * navigation says so, because somebody arriving at stage 06 should be able to
 * see at a glance what they are in the middle of.
 */
export type Phase = 'build' | 'commit' | 'test' | 'argue';

export const PHASES: Array<{ key: Phase; label: string; blurb: string }> = [
  { key: 'build', label: 'Describe', blurb: 'What is being built, what it costs, what it earns' },
  { key: 'commit', label: 'Commit', blurb: 'When it lands and how it is paid for' },
  { key: 'test', label: 'Test', blurb: 'What has to go wrong before it stops working' },
  { key: 'argue', label: 'Defend', blurb: 'What the specialists say, and the file that leaves the room' },
];

export const STAGES: Array<{ key: Stage; index: string; label: string; phase: Phase }> = [
  // First, because it is the stage that removes the work. Four decisions here
  // populate the eighty-odd fields the next three stages would otherwise ask for
  // one at a time, and every one of them arrives with its basis attached.
  { key: 'populate', index: '01', label: 'New project', phase: 'build' },
  /*
   * The case as a grid, second: every input down the page with what it stands on beside
   * it. The forms that follow are where a discipline is worked through; this is where the
   * whole case is seen at once, and where a figure's basis and source are stated.
   */
  { key: 'grid', index: '02', label: 'Case grid', phase: 'build' },
  { key: 'architecture', index: '03', label: 'Architecture', phase: 'build' },
  { key: 'cost', index: '04', label: 'Cost basis', phase: 'build' },
  /**
   * The bill of quantities, as its own stage.
   *
   * After the cost basis rather than instead of it, because the two are different
   * instruments for different moments and both stay available. A rate per MW is the
   * honest instrument before there are drawings to measure; a bill is the instrument
   * once the packages are real. Putting the bill inside the cost rubric would have
   * implied it replaces the rates, and it does not — a case chooses.
   *
   * Here rather than beside Procurement because it measures and prices the works, where
   * Procurement buys packages against a programme. They share a discipline vocabulary
   * and answer different questions.
   */
  { key: 'boq', index: '05', label: 'Bill of quantities', phase: 'build' },
  { key: 'assumptions', index: '06', label: 'Assumptions', phase: 'build' },
  /**
   * The programme and procurement are two stages, not one.
   *
   * They were one "Delivery" page because a lead time is only a number until it is
   * measured against a date somebody else owns. That is still true, and it is why
   * the procurement dates are worked backwards from the programme rather than kept
   * beside it — but it is an argument for the two being *joined*, not for their
   * being the same page. They are argued over by different people, they answer
   * different questions, and one page could show neither of them properly.
   */
  { key: 'programme', index: '07', label: 'Programme', phase: 'commit' },
  { key: 'procurement', index: '08', label: 'Procurement', phase: 'commit' },
  // The criteria read a finished debt schedule, so they sit after the
  // assumptions that build one — and before Sensitivity, because the first
  // question after "does it clear the covenants" is "by how much".
  { key: 'financing', index: '09', label: 'Financing', phase: 'commit' },
  { key: 'sensitivity', index: '10', label: 'Sensitivity', phase: 'test' },
  { key: 'review', index: '11', label: 'Review', phase: 'test' },
  // The panel reads the finished case, so it sits after Review and before the
  // workbook — the last thing anyone looks at before the file leaves the room.
  { key: 'panel', index: '12', label: 'Expert panel', phase: 'argue' },
  { key: 'export', index: '13', label: 'Excel model', phase: 'argue' },
];

/**
 * A stage as the rail prints it, e.g. "05 Bill of quantities".
 *
 * One place, because there were four: the rail, the app's stage headings, the guided
 * resolutions and the sensitivity notes each wrote the numbers out, and inserting a
 * stage meant finding all four. They had drifted before — the sensitivity page sent
 * people to "03 Assumptions" while the rail had it at 04, so a reader hunting a field
 * went to the stage before the one holding it.
 */
export const stageRef = (key: Stage): string => {
  const stage = STAGES.find((s) => s.key === key);
  return stage ? `${stage.index} ${stage.label}` : key;
};

export interface SavedModel {
  id: string;
  name: string;
  /** ISO timestamp of the last save. */
  savedAt: string;
  inputs: ModelInputs;
}

/**
 * Saved models are explicit. Nothing is written unless the user asks for it and
 * nothing is restored unless the user opens it, so every session starts from the
 * reference case rather than silently resuming whatever was last touched.
 */
export function listSavedModels(): SavedModel[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as SavedModel[];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((entry) => entry && typeof entry.id === 'string' && entry.inputs)
      .map((entry) => ({ ...entry, inputs: hydrate(entry.inputs) }))
      .sort((a, b) => b.savedAt.localeCompare(a.savedAt));
  } catch {
    return [];
  }
}

/**
 * Fill any key a saved payload predates from the current defaults, so a model
 * saved by an older build can never produce a partial set of inputs.
 *
 * Exported because a model does not only arrive from `localStorage`. One saved
 * against the account comes back from `/api/models` as whatever JSON was written
 * the day it was saved, and it used to reach the app without passing through
 * here at all — so a case saved before the delivery section existed arrived with
 * no `procurement` key, and the first thing to read `procurement.packages`
 * threw and took the whole page to black. Every load path runs through this.
 */
/**
 * Read a legacy zero as the absence it always was.
 *
 * Shared by every field that used to carry zero as its "unset" sentinel, so the rule is
 * stated once rather than repeated per field — five copies of it would be five chances to
 * get one of them subtly different.
 *
 * `undefined` maps to null too: a payload saved before the field existed never had a
 * value, which is the same claim.
 */
function unenteredIfZero<T extends object, K extends keyof T>(
  section: T | undefined,
  keys: readonly K[],
): Record<string, number | null> {
  const out: Record<string, number | null> = {};
  for (const key of keys) {
    const value = section?.[key] as number | null | undefined;
    out[key as string] = value === undefined || value === 0 ? null : value;
  }
  return out;
}

export function hydrate(saved: Partial<ModelInputs>): ModelInputs {
  const fallback = defaultInputs();
  // Models saved before electrical and mechanical redundancy were separated
  // carry a single `redundancy` key. Carry it across to both sides rather than
  // silently dropping the user's choice back to the default.
  const legacy = (saved.technical as { redundancy?: string } | undefined)?.redundancy;
  const migrated =
    legacy && !saved.technical?.electricalRedundancy
      ? {
          electricalRedundancy: legacy as ModelInputs['technical']['electricalRedundancy'],
          mechanicalRedundancy: (legacy === '2N+1'
            ? '2N'
            : legacy) as ModelInputs['technical']['mechanicalRedundancy'],
        }
      : {};
  // itLoadMw is derived from the DLC and air totals, so a payload written before
  // the split existed — or written from a stale field — carries a load that
  // disagrees with the costs built on it. Deriving here means every reader of a
  // saved model sees the same number, including the card on the landing page,
  // which reads the stored payload and never goes near the engine.
  // A model saved before lease-up had a mode was built and read as an
  // absorption ramp. Filling the new field from the current default would
  // silently change every number in it on the next open, so it keeps the
  // behaviour it was saved under until someone changes it deliberately.
  const commercial = {
    ...fallback.commercial,
    ...saved.commercial,
    ...unenteredIfZero(saved.commercial, ['priceUsdPerKwMonth']),
    leaseUpMode: saved.commercial?.leaseUpMode ?? ('absorption' as const),
    // A model saved before the recharge had a basis was built gross, and its
    // revenue and margin were read and quoted on that footing. Re-presenting it
    // on open would move both without anyone asking — EBITDA would not budge,
    // which is exactly what makes the change easy to miss.
    energyRecharge: saved.commercial?.energyRecharge ?? ('gross' as const),
  };
  /**
   * Cooling delivery capacities for a model saved before they were inputs.
   *
   * Such a case had its delivery plant counted off the heat it served, so it was
   * built exactly to its own load split with no overlap. Returning that split
   * reproduces it to the cent. A zero load has no split to take, and zero there is
   * the honest answer — the capacity check reports a hall that is not covered rather
   * than the model assuming 100% on the author's behalf.
   */
  function deployedSplitFallback(t: Partial<TechnicalInputs> | undefined) {
    const liquid = Math.max(0, t?.dlcLoadKw ?? 0);
    const air = Math.max(0, t?.airLoadKw ?? 0);
    const total = liquid + air;
    /*
     * The HEAT split, so a model saved before this input existed reconstructs a hall that
     * actually covers itself. Reconstructing off the rack draws left the air path short of
     * the liquid racks' residual, which is a shortfall the author never chose.
     *
     * The capture rate comes from the topology rather than `resolveDeployment`, because a
     * partial saved model may not carry enough to resolve a deployment at all.
     */
    const { liquidHeatKw: liquidHeat, airHeatKw: airHeat } = heatSplit(
      liquid,
      air,
      topologyCaptureRate(t?.coolingType ?? 'none'),
    );
    return {
      liquidCapacityPct:
        t?.liquidCapacityPct ?? (total > 0 ? (liquidHeat / total) * 100 : 0),
      airCapacityPct: t?.airCapacityPct ?? (total > 0 ? (airHeat / total) * 100 : 0),
    };
  }

  // Same reasoning for the spend curve: a model saved before the curve existed
  // was drawn down evenly, and inheriting the reference case's S-curve would move
  // its interest during construction and its return on the next open.
  /*
   * A saved case carries `pue` and `energyBasis`. Neither exists any more.
   *
   * Spreading `saved.technical` would carry both straight back into the object, where
   * nothing reads them and the type says they are not there — a payload quietly wider
   * than its own type, which is how a dead field survives three refactors. They are
   * dropped here instead, at the one point every saved model passes through.
   *
   * **This changes what an old case shows, and that is the point.** A model saved with
   * an entered PUE of 1.28 against loops implying 1.42 was pricing power 11% light; on
   * open it now prices on the 1.42 its own loop temperatures produce. Energy cost rises
   * and the return falls. Carrying the old figure forward to keep the numbers stable
   * would mean preserving the defect the removal exists to fix, on exactly the cases
   * that have it worst.
   */
  const { pue: _droppedPue, energyBasis: _droppedBasis, ...savedTechnical } =
    (saved.technical ?? {}) as Record<string, unknown>;
  void _droppedPue;
  void _droppedBasis;

  const technical = {
    ...fallback.technical,
    ...(savedTechnical as Partial<ModelInputs['technical']>),
    ...migrated,
    capexCurve: saved.technical?.capexCurve ?? ('even' as const),
    // The hydraulics rubric is new, and a model saved before it existed was run
    // on the flat pump allowance the engine used to carry. `low` reproduces that
    // allowance closely enough that a saved case does not move its PUE on open;
    // the note in the rubric says so, and one click re-bands it.
    rackPressureBand: saved.technical?.rackPressureBand ?? ('low' as const),
    cduPressureBand: saved.technical?.cduPressureBand ?? ('low' as const),
    tcsLoopPressureBand: saved.technical?.tcsLoopPressureBand ?? ('low' as const),
    // And the cooling delivery capacities. A model saved before they existed was
    // built exactly to its own load split — delivery plant was counted off the heat
    // it served, with no way to express an overlap — so hydrating to the deployed
    // split reproduces that case to the cent. Defaulting them to anything else, or
    // inheriting the reference case's 80/20, would move a saved model's mechanical
    // capex and therefore its return on the next open, for a configuration its
    // author never entered.
    ...deployedSplitFallback(saved.technical),
  };
  // And the discount basis. A model saved before the WACC existed was valued at
  // the rate its author typed, and silently re-striking its NPV on a derived
  // rate would move the headline number without anyone asking for it.
  const finance = {
    ...fallback.finance,
    ...saved.finance,
    discountRateBasis: saved.finance?.discountRateBasis ?? ('entered' as const),
    // A case saved before this input existed ran on the old special case, which
    // added the drawdown back in year 1. Hydrating it to the market default
    // would silently change its covenant output, so an older save keeps the
    // behaviour it was built with and the user can move it deliberately.
    coverDenominator: saved.finance?.coverDenominator ?? ('includingDrawdown' as const),
    // And the debt reserve. A model saved before it existed was built with no
    // cash trapped, so inheriting the reference case's six months would move its
    // equity return on the next open without anyone asking.
    dsraMonthsOfDebtService: saved.finance?.dsraMonthsOfDebtService ?? 0,
    // And the lock-up. A model saved before it trapped cash paid every
    // distribution regardless of cover; turning the trap on here would lower its
    // equity return on the next open without anyone asking.
    distributionLockup: saved.finance?.distributionLockup ?? false,
    // And the terminal value basis. A model saved before the value could be
    // entered was struck on the multiple, and defaulting the new basis any other
    // way would re-value somebody's exit on the next open.
    terminalValueBasis: saved.finance?.terminalValueBasis ?? ('multiple' as const),
    terminalValueUsd: saved.finance?.terminalValueUsd ?? 0,
    // A model saved before the promote existed was underwritten on gross
    // returns, and inheriting an 8-and-20 would cut somebody's reported return
    // on the next open without anyone asking.
    preferredReturnPct: saved.finance?.preferredReturnPct ?? 0,
    carriedInterestPct: saved.finance?.carriedInterestPct ?? 0,
  };
  // The operating cost stack gained four lines that used to be folded into the
  // per-MW staff figure or into nothing at all. A model saved before them was
  // priced without them, so they open at zero: inheriting the reference case's
  // FM and security contracts would add cost to somebody's case on the next
  // open, and the staff line they saved already carries that money.
  const opex = {
    ...fallback.opex,
    ...saved.opex,
    facilitiesManagementUsdPerMwYear: saved.opex?.facilitiesManagementUsdPerMwYear ?? 0,
    securityUsdPerMwYear: saved.opex?.securityUsdPerMwYear ?? 0,
    additionalSiteStaffUsdPerYear: saved.opex?.additionalSiteStaffUsdPerYear ?? 0,
    landLeaseUsdPerYear: saved.opex?.landLeaseUsdPerYear ?? 0,
    managementFeePctOfRevenue: saved.opex?.managementFeePctOfRevenue ?? 0,
  };
  // Sustaining capex moved base, from a share of revenue to a share of deployed
  // capex. This is the one field that cannot be carried across untouched: the
  // two percentages measure different things and the conversion between them
  // needs a revenue-to-capex ratio that only the engine knows. A model saved on
  // the old base therefore opens on the reference charge rather than on a
  // silent zero, and the field says what it is now struck on.
  const legacySustaining = (saved.opex as { sustainingCapexPctOfRevenue?: number } | undefined)
    ?.sustainingCapexPctOfRevenue;
  if (saved.opex?.sustainingCapexPctOfCapex === undefined && legacySustaining === 0) {
    // A model that deliberately carried no sustaining capex keeps carrying none.
    opex.sustainingCapexPctOfCapex = 0;
  }
  // A model saved before the delivery section existed has no BOQ and no
  // programme, and inventing either would put packages in front of someone who
  // never entered them. Both open empty.
  const procurement = {
    ...defaultProcurement(),
    ...saved.procurement,
    // A package saved before planning lead times existed carries none, and the
    // engine would schedule it as orderable the week it is needed. Zero is what
    // it was saved under, and the alert on the section says so rather than a
    // number being invented for somebody's committed position.
    packages: (saved.procurement?.packages ?? []).map((p) => ({
      ...p,
      budgetLeadTimeWeeks: p.budgetLeadTimeWeeks ?? 0,
    })),
  };
  // Thresholds, not assumptions: a model saved before they existed was never
  // judged against them, and opening it on the current package is the right
  // default precisely because none of them can move a number in the case.
  const criteria = { ...fallback.criteria, ...saved.criteria };
  return withDerivedInputs({
    technical,
    criteria,
    procurement,
    programme: saved.programme ?? null,
    // Saved before the documents section existed: nothing provided, not undefined.
    documents: saved.documents ?? { provided: {} },
    // And before the ledger existed: no record of where anything came from, which the
    // grid shows as unrecorded rather than guessing a basis for ninety fields.
    ledger: saved.ledger ?? emptyLedger(),
    /*
     * A model saved before the bill existed opens with every template line present and
     * nothing priced, which is what an unpriced bill is. It also opens on its rates,
     * because `cost.costBasis` falls back to 'rates' below — so the bill appearing
     * cannot move a saved case's cost by a cent. That matters more here than anywhere:
     * a bill that silently became the cost basis would reprice a case somebody has
     * already shown to a lender.
     */
    boq: { entries: saved.boq?.entries ?? [] },
    /*
     * The cost rates and the contract price, migrated the same way the tariff was.
     *
     * A legacy zero in any of these was never a measurement. A shell rate of zero meant
     * nobody had entered one, and the funded cost quietly excluded the discipline; a
     * contract price of zero meant nobody had set one, and the revenue read as a hall let
     * for nothing. Both reached the exported workbook as numeric noughts, which is
     * indistinguishable from a measured zero once the file is forwarded.
     *
     * As with the tariff, no computed figure moves — the engine still treats an absent
     * rate as contributing nothing, so the identities and the totals are unchanged. What
     * changes is that the model stops claiming those noughts were measured.
     *
     * One case is deliberately left alone by this: a model saved in yield mode carries a
     * price of zero *on purpose*, because the rate is solved from the target and the field
     * is ignored. Nulling it is correct there too and changes nothing, because
     * `unpricedLines` only reports the rate in price mode.
     */
    cost: {
      ...fallback.cost,
      ...saved.cost,
      costBasis: saved.cost?.costBasis ?? ('rates' as const),
      ...unenteredIfZero(saved.cost, [
        'shellUsdPerMw',
        'electricalUsdPerMw',
        'mechanicalUsdPerMw',
        'fitOutUsdPerMw',
      ]),
    },
    commercial,
    /*
     * The tariff migration, and the one place in `hydrate` that deliberately breaks the
     * rule the rest of it follows.
     *
     * Every other branch here keeps a saved model behaving exactly as it did when it was
     * saved, because silently moving somebody's numbers on open is unacceptable. This one
     * changes what a saved case displays, on purpose: a tariff of zero used to mean
     * "nobody entered one" and was shown as free power — an energy cost of $0, EBITDA
     * overstated by the largest operating line in the model, and a numeric 0.000 exported
     * into the tariff cell of a workbook that may already have been emailed to a lender.
     *
     * Keeping that would be keeping a defect, not keeping a behaviour. So a legacy zero
     * becomes null and the case now says the tariff is unknown wherever it is shown. No
     * computed figure moves — energy is still priced at nothing, because `?? 0` in the
     * engine keeps the accounting identities intact — what changes is that the model stops
     * claiming the nought was measured.
     *
     * A model saved with a real tariff is untouched, which is every case anyone has
     * actually worked on: `defaultInputs` seeds it from the region and the Populate stage
     * writes it, so only a case someone opened and never filled in carries a zero.
     */
    energy: {
      ...fallback.energy,
      ...saved.energy,
      tariffUsdPerKwh:
        saved.energy?.tariffUsdPerKwh === undefined || saved.energy.tariffUsdPerKwh === 0
          ? null
          : saved.energy.tariffUsdPerKwh,
    },
    opex,
    finance,
  });
}

function write(models: SavedModel[]): boolean {
  if (typeof localStorage === 'undefined') return false;
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(models));
    return true;
  } catch {
    // Storage disabled or full. The model still works; it just will not persist,
    // and the caller surfaces that rather than pretending the save succeeded.
    return false;
  }
}

export interface SaveOutcome {
  ok: boolean;
  model?: SavedModel;
  error?: string;
}

/** Saves under `name`, overwriting an existing model with the same name. */
export function saveModel(name: string, inputs: ModelInputs): SaveOutcome {
  const trimmed = name.trim();
  if (!trimmed) return { ok: false, error: 'Give the model a name before saving.' };

  const models = listSavedModels();
  const existing = models.find((m) => m.name.toLowerCase() === trimmed.toLowerCase());
  const model: SavedModel = {
    id: existing?.id ?? `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`,
    name: trimmed,
    savedAt: new Date().toISOString(),
    // Derive on the way out too, so the stored payload stops being wrong rather
    // than being corrected on every read for the rest of its life.
    inputs: structuredClone(withDerivedInputs(inputs)),
  };
  const next = [model, ...models.filter((m) => m.id !== model.id)];
  if (!write(next)) {
    return { ok: false, error: 'This browser is blocking local storage, so the model was not saved.' };
  }
  return { ok: true, model };
}

export function deleteModel(id: string): boolean {
  return write(listSavedModels().filter((m) => m.id !== id));
}

export function findSavedModel(id: string): SavedModel | undefined {
  return listSavedModels().find((m) => m.id === id);
}

/**
 * Re-seed the region-driven and topology-driven assumptions. Deliberately an
 * explicit action rather than a side effect of changing the region, so a manual
 * override is never silently overwritten.
 */
export function reseedFromReference(inputs: ModelInputs): ModelInputs {
  const region: RegionKey = inputs.technical.region;
  const r = REGIONS[region];
  const basis = derivedCostBasis(
    region,
    coolingProfileFor(inputs.technical, resolveDeployment(inputs.technical)),
    inputs.technical.electricalRedundancy,
    inputs.technical.mechanicalRedundancy,
  );
  return {
    ...inputs,
    technical: { ...inputs.technical, designDryBulbC: designDayC(r.climate) },
    cost: {
      ...inputs.cost,
      ...basis,
      landUsd: Math.round(r.landUsdPerMw * inputs.technical.itLoadMw),
    },
    commercial: { ...inputs.commercial, priceUsdPerKwMonth: r.priceUsdPerKwMonth },
    energy: {
      ...inputs.energy,
      tariffUsdPerKwh: r.tariffUsdPerKwh,
      gridIntensityKgPerKwh: r.gridIntensityKgPerKwh,
      waterUsdPerMwYear: r.waterUsdPerMwYear,
    },
    finance: { ...inputs.finance, taxRatePct: r.taxRatePct },
  };
}

/** Total number of editable assumptions, shown in the workspace header. */
export function inputCount(inputs: ModelInputs): number {
  // The assumption groups only. A BOQ is a schedule of scope and an imported
  // programme is somebody else's file — neither is a field a user drove this
  // case with, and counting them would inflate the figure in the header every
  // time a package was added.
  // Neither is the documents checklist nor the ledger: one records which files exist,
  // the other where each figure came from, and both were counting as one "input" each.
  const { procurement, programme, criteria, documents, ledger, ...assumptions } = inputs;
  void procurement;
  void programme;
  void criteria;
  void documents;
  void ledger;
  return Object.values(assumptions).reduce((acc, section) => acc + Object.keys(section).length, 0);
}
