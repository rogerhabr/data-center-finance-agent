import { useCallback, useMemo, useState } from 'react';
import { Landing } from './components/Landing';
import { runChecks } from './engine/checks';
import { blankInputs, isBlank, loopDefaults } from './engine/defaults';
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
  deleteModel,
  inputCount,
  listSavedModels,
  reseedFromReference,
  saveModel,
  type SavedModel,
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
      'Pricing, lease term and lease-up, the energy and operating cost stack, then the debt package and the exit. These are the assumptions a lender or investment committee will interrogate first.',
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
    title: 'Generate the ten-sheet workbook',
    blurb:
      'A formula-driven model, not a value dump: change an input in Excel and every schedule, ratio and return recalculates.',
  },
};

export default function App() {
  const [entered, setEntered] = useState(false);
  const [stage, setStage] = useState<Stage>('architecture');
  // An empty case on boot. A saved model is only loaded when the user opens one
  // by name, and no example figures are ever put in front of them.
  const [inputs, setInputs] = useState<ModelInputs>(() => blankInputs());
  const [savedModels, setSavedModels] = useState<SavedModel[]>(() => listSavedModels());
  const [openModel, setOpenModel] = useState<SavedModel | null>(null);
  const [saveName, setSaveName] = useState('');
  const [saveNote, setSaveNote] = useState<string | null>(null);
  const [sensitivity, setSensitivity] = useState<SensitivityState>(() =>
    defaultSensitivityState(blankInputs()),
  );

  const patch = useCallback<Patch>((section, key, value) => {
    setInputs((current) => ({
      ...current,
      [section]: { ...current[section], [key]: value },
    }));
    setSaveNote(null);
  }, []);

  // Changing the cooling topology re-seeds the loop temperatures and the liquid
  // split, because the old ones are usually meaningless for the new topology —
  // an air hall has no TCS loop at all.
  const changeCooling = useCallback((cooling: ModelInputs['technical']['coolingType']) => {
    setInputs((current) => ({
      ...current,
      technical: { ...current.technical, coolingType: cooling, ...loopDefaults(cooling) },
    }));
    setSaveNote(null);
  }, []);

  const results = useMemo(() => runModel(inputs), [inputs]);
  const checks = useMemo(() => runChecks(inputs, results), [inputs, results]);

  const startNew = () => {
    const fresh = blankInputs();
    setInputs(fresh);
    setSensitivity(defaultSensitivityState(fresh));
    setOpenModel(null);
    setSaveName('');
    setSaveNote(null);
    setStage('architecture');
    setEntered(true);
  };

  const open = (model: SavedModel) => {
    setInputs(model.inputs);
    setSensitivity(defaultSensitivityState(model.inputs));
    setOpenModel(model);
    setSaveName(model.name);
    setSaveNote(null);
    setStage('architecture');
    setEntered(true);
  };

  const remove = (model: SavedModel) => {
    deleteModel(model.id);
    setSavedModels(listSavedModels());
  };

  const save = () => {
    const name = saveName.trim() || inputs.technical.projectName.trim();
    const outcome = saveModel(name, inputs);
    if (!outcome.ok) {
      setSaveNote(outcome.error ?? 'The model was not saved.');
      return;
    }
    setSavedModels(listSavedModels());
    setOpenModel(outcome.model ?? null);
    setSaveName(outcome.model?.name ?? name);
    setSaveNote(`Saved as "${outcome.model?.name}".`);
  };

  if (!entered) {
    return (
      <Landing
        savedModels={savedModels}
        onStartNew={startNew}
        onOpen={open}
        onDelete={remove}
      />
    );
  }

  const blank = isBlank(inputs);
  const copy = STAGE_COPY[stage];
  const stageIndex = STAGES.findIndex((s) => s.key === stage);

  return (
    <main className="engineeringApp">
      <header className="appHeader">
        <div>
          <span className="brand">data-center-finance-agent</span>
          <small>
            {inputs.technical.projectName || 'Unnamed campus'} ·{' '}
            {REGIONS[inputs.technical.region].label} · {inputs.technical.itLoadMw} MW IT ·{' '}
            {inputs.technical.electricalRedundancy} elec /{' '}
            {inputs.technical.mechanicalRedundancy} mech
            {openModel ? ` · saved as "${openModel.name}"` : ' · unsaved'}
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

        {stage !== 'architecture' && blank ? (
          <div className="emptyCase">
            <b>This model is empty.</b>
            <span>
              Enter the critical IT load and a model horizon on{' '}
              <button type="button" onClick={() => setStage('architecture')}>
                Architecture
              </button>{' '}
              and every schedule here fills in. Nothing is assumed on your behalf.
            </span>
          </div>
        ) : null}

        {stage === 'architecture' ? (
          <ArchitectureStage
            inputs={inputs}
            architecture={results.architecture}
            patch={patch}
            onReseed={() => setInputs((current) => reseedFromReference(current))}
            onCoolingChange={changeCooling}
          />
        ) : null}
        {stage === 'cost' && !blank ? (
          <CostBasisStage inputs={inputs} results={results} patch={patch} />
        ) : null}
        {stage === 'assumptions' && !blank ? (
          <AssumptionsStage inputs={inputs} results={results} patch={patch} />
        ) : null}
        {stage === 'sensitivity' && !blank ? (
          <SensitivityStage inputs={inputs} state={sensitivity} onAxesChange={setSensitivity} />
        ) : null}
        {stage === 'review' && !blank ? (
          <ReviewStage inputs={inputs} results={results} checks={checks} />
        ) : null}
        {stage === 'export' && !blank ? (
          <ExportStage
            inputs={inputs}
            results={results}
            checks={checks}
            appVersion={APP_VERSION}
            sensitivity={sensitivity}
          />
        ) : null}

        <section className="saveBar">
          <div>
            <span>Save this model</span>
            <small>
              Held in this browser only. Nothing is saved until you press it, and nothing is
              restored unless you open it by name.
            </small>
          </div>
          <input
            type="text"
            value={saveName}
            placeholder="Model name"
            aria-label="Model name"
            onChange={(event) => setSaveName(event.target.value)}
          />
          <button type="button" className="actionPrimary" onClick={save}>
            {openModel && openModel.name === saveName.trim() ? 'Update' : 'Save'}
          </button>
        </section>
        {saveNote ? <p className="saveNote">{saveNote}</p> : null}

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
            onClick={() => setStage(STAGES[Math.min(STAGES.length - 1, stageIndex + 1)].key)}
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
              setSavedModels(listSavedModels());
              setEntered(false);
            }}
          >
            Close model
          </button>
        </div>
      </div>
    </main>
  );
}
