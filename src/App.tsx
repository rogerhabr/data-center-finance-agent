import { useCallback, useEffect, useMemo, useState } from 'react';
import { DealPicker } from './components/DealPicker';
import { Landing } from './components/Landing';
import { availableDeals } from './deals';
import type { DealAnalysis } from './deals/types';
import { runChecks } from './engine/checks';
import { defaultInputs } from './engine/defaults';
import { runModel } from './engine/model';
import { REGIONS } from './engine/reference';
import type { ModelInputs } from './engine/types';
import { ArchitectureStage } from './stages/ArchitectureStage';
import { AssumptionsStage } from './stages/AssumptionsStage';
import { CostBasisStage } from './stages/CostBasisStage';
import { ExportStage } from './stages/ExportStage';
import { ReviewStage } from './stages/ReviewStage';
import {
  SensitivityStage,
  defaultSensitivityState,
  type SensitivityState,
} from './stages/SensitivityStage';
import type { Patch } from './stages/types';
import {
  STAGES,
  clearInputs,
  hasSavedCase,
  inputCount,
  loadInputs,
  reseedFromReference,
  saveInputs,
  type Stage,
} from './state';

const APP_VERSION = '1.0.0';

const STAGE_COPY: Record<Stage, { eyebrow: string; title: string; blurb: string }> = {
  architecture: {
    eyebrow: 'STAGE 01 — TECHNICAL ARCHITECTURE',
    title: 'Define what is being built',
    blurb:
      'Capacity, PUE, redundancy, density and the delivery programme. Every downstream cost and revenue line is derived from these, and the design review below flags any combination that is not deliverable.',
  },
  cost: {
    eyebrow: 'STAGE 02 — COST BASIS',
    title: 'Price the build',
    blurb:
      'Direct cost per MW is seeded from the region, cooling topology and electrical redundancy, then overridden line by line. Interest during construction and the arrangement fee are solved in closed form against the funded cost.',
  },
  assumptions: {
    eyebrow: 'STAGE 03 — COMMERCIAL, ENERGY AND FINANCING',
    title: 'Set the operating and capital assumptions',
    blurb:
      'Pricing and lease-up, the energy and operating cost stack, then the debt package and exit. These are the assumptions a lender or investment committee will interrogate first.',
  },
  sensitivity: {
    eyebrow: 'STAGE 04 — SENSITIVITY',
    title: 'Find where the case turns',
    blurb:
      'Vary any two assumptions against each other and read the return off the grid. Lease tenor, price, capex, rate, gearing and exit multiple are all axes, and the break-even solver answers the question a negotiation actually asks: what does this input have to be?',
  },
  review: {
    eyebrow: 'STAGE 05 — REVIEW',
    title: 'Test the case before it leaves the room',
    blurb:
      'Returns, cover ratios and levelised economics, with engineering and credit checks run against every input. Failures are carried through onto the workbook cover sheet rather than hidden.',
  },
  export: {
    eyebrow: 'STAGE 06 — EXCEL MODEL',
    title: 'Generate the nine-sheet workbook',
    blurb:
      'A formula-driven model, not a value dump: change an input in Excel and every schedule, ratio and return recalculates.',
  },
};

export default function App() {
  const [entered, setEntered] = useState(false);
  const [stage, setStage] = useState<Stage>('architecture');
  const [inputs, setInputs] = useState<ModelInputs>(loadInputs);
  const [savedCase] = useState(hasSavedCase);
  const [attachedDealId, setAttachedDealId] = useState<string | null>(null);
  const [sensitivity, setSensitivity] = useState<SensitivityState>(() =>
    defaultSensitivityState(loadInputs()),
  );
  const deals = availableDeals();
  const attachedDeal = deals.find((deal) => deal.id === attachedDealId);

  useEffect(() => {
    saveInputs(inputs);
  }, [inputs]);

  const patch = useCallback<Patch>((section, key, value) => {
    setInputs((current) => ({
      ...current,
      [section]: { ...current[section], [key]: value },
    }));
  }, []);

  const results = useMemo(() => runModel(inputs), [inputs]);
  const checks = useMemo(() => runChecks(inputs, results), [inputs, results]);

  if (!entered) {
    return <Landing hasSavedCase={savedCase} onOpen={() => setEntered(true)} />;
  }

  const copy = STAGE_COPY[stage];
  const stageIndex = STAGES.findIndex((s) => s.key === stage);

  return (
    <main className="engineeringApp">
      <header className="appHeader">
        <div>
          <span className="brand">data-center-finance-agent</span>
          <small>
            {inputs.technical.projectName || 'Unnamed campus'} · {REGIONS[inputs.technical.region].label} ·{' '}
            {inputs.technical.itLoadMw} MW IT · {inputs.technical.redundancy}
          </small>
        </div>
        <nav className="stageNav">
          {STAGES.map((item) => (
            <button
              key={item.key}
              type="button"
              className={item.key === stage ? 'active' : undefined}
              onClick={() => setStage(item.key)}
            >
              <b>{item.index}</b>
              {item.label}
            </button>
          ))}
        </nav>
      </header>

      <div className="workspace">
        <div className="workspaceTitle">
          <div>
            <p>{copy.eyebrow}</p>
            <h1>{copy.title}</h1>
            <span>{copy.blurb}</span>
          </div>
          <div className="inputCount">
            <b>{inputCount(inputs)}</b>
            <small>DRIVEN INPUTS</small>
          </div>
        </div>

        {stage === 'architecture' ? (
          <DealPicker
            deals={deals}
            attachedDealId={attachedDealId}
            onLoad={(deal: DealAnalysis, dealInputs) => {
              setInputs(dealInputs);
              setAttachedDealId(deal.id);
            }}
            onDetach={() => setAttachedDealId(null)}
          />
        ) : null}
        {stage === 'architecture' ? (
          <ArchitectureStage
            inputs={inputs}
            architecture={results.architecture}
            patch={patch}
            onReseed={() => setInputs((current) => reseedFromReference(current))}
          />
        ) : null}
        {stage === 'cost' ? (
          <CostBasisStage inputs={inputs} results={results} patch={patch} />
        ) : null}
        {stage === 'assumptions' ? (
          <AssumptionsStage inputs={inputs} results={results} patch={patch} />
        ) : null}
        {stage === 'sensitivity' ? (
          <SensitivityStage
            inputs={inputs}
            state={sensitivity}
            onAxesChange={setSensitivity}
          />
        ) : null}
        {stage === 'review' ? (
          <ReviewStage inputs={inputs} results={results} checks={checks} />
        ) : null}
        {stage === 'export' ? (
          <ExportStage
            inputs={inputs}
            results={results}
            checks={checks}
            appVersion={APP_VERSION}
            deal={attachedDeal}
            sensitivity={sensitivity}
          />
        ) : null}

        <div className="bottomBack">
          <button
            type="button"
            className="outlineButton"
            disabled={stageIndex === 0}
            onClick={() => setStage(STAGES[Math.max(0, stageIndex - 1)].key)}
          >
            ← {stageIndex === 0 ? 'Architecture' : STAGES[stageIndex - 1].label}
          </button>{' '}
          <button
            type="button"
            className="actionPrimary"
            disabled={stageIndex === STAGES.length - 1}
            onClick={() =>
              setStage(STAGES[Math.min(STAGES.length - 1, stageIndex + 1)].key)
            }
          >
            {stageIndex === STAGES.length - 1
              ? 'Workbook ready'
              : `Continue to ${STAGES[stageIndex + 1].label}`}{' '}
            →
          </button>{' '}
          <button
            type="button"
            className="outlineButton"
            onClick={() => {
              clearInputs();
              setInputs(defaultInputs(inputs.technical.region));
              setAttachedDealId(null);
              setStage('architecture');
            }}
          >
            Reset to reference case
          </button>
        </div>
      </div>
    </main>
  );
}
