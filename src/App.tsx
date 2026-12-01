import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { Landing } from './components/Landing.js';
import { HelpPanel } from './help/HelpPanel.js';
import { ProvenanceGrid } from './provenance/ProvenanceGrid.js';
import { RodgeMark } from './agent/RodgeMark.js';
import { RodgePanel } from './agent/RodgePanel.js';
import { MatrixGrid } from './agent/MatrixGrid.js';
import { IntakeScreen } from './agent/IntakeScreen.js';
import type { MatrixRow } from './agent/matrix.js';
import { useConversation } from './agent/useConversation.js';
import type { Change } from './agent/voice.js';
import { runChecks } from './engine/checks.js';
import { SECTION_STAGE, adviseInputs } from './engine/advice.js';
import { applyLive, benchmarksFor, gapsFor } from './engine/benchmark.js';
import { EMPTY_LIVE, liveValueFor, loadLiveBenchmarks, type LiveBenchmarkSet } from './liveBenchmarks.js';
import { blankInputs, defaultInputs, isBlank, loopDefaults, withDerivedInputs, withRegion } from './engine/defaults.js';
import { findPlatform, sizeFromPlatform } from './engine/platforms.js';
import { tierRedundancyDefaults } from './engine/reference.js';
import { runModel } from './engine/model.js';
import { rodgeEntry, writeField } from './engine/ledger.js';
import { REGIONS } from './engine/reference.js';
import type { ModelInputs, RegionKey } from './engine/types.js';
import { ArchitectureStage } from './stages/ArchitectureStage.js';
import { AssumptionsStage } from './stages/AssumptionsStage.js';
import { CostBasisStage } from './stages/CostBasisStage.js';
import { BoqStage } from './stages/BoqStage.js';
import type { BoqBasis } from './boq/taxonomy.js';
import { PopulateStage } from './stages/PopulateStage.js';
import { CaseGridStage } from './grid/CaseGridStage.js';
import { ProgrammeStage } from './stages/ProgrammeStage.js';
import { ProcurementStage } from './stages/ProcurementStage.js';
import { FinancingStage } from './stages/FinancingStage.js';
import { applyAxis } from './engine/sensitivity.js';
import { StageBoundary } from './components/StageBoundary.js';
import { ExportStage } from './stages/ExportStage.js';
import { ReviewStage } from './stages/ReviewStage.js';
import { AgentsStage } from './stages/AgentsStage.js';
import { AgentPulse } from './components/AgentPulse.js';
import { CorpusBrowser } from './components/CorpusBrowser.js';
import { whoAmI, type CorpusVersion, type Identity } from './corpus.js';
import { usePanel } from './usePanel.js';
import {
  SensitivityStage,
  defaultSensitivityState,
  resolveSensitivity,
  type SensitivityState,
} from './stages/SensitivityStage.js';
import type { Patch } from './stages/types.js';
import { remoteEnabled, saveRemoteModel } from './remote.js';
import { deleteEverywhere, listAllModels, type MergedModel } from './models.js';
import { SharePanel } from './components/SharePanel.js';
import { AuditPanel } from './components/AuditPanel.js';
import { editFor, loadEdits, type EditsByField } from './collab.js';
import { RecoveryBanner } from './components/RecoveryBanner.js';
import { VersionHistory } from './components/VersionHistory.js';
import { StageCockpit } from './components/StageCockpit.js';
import { cockpitFor } from './stages/cockpit.js';
import {
  browserStore,
  clearDraft,
  forgetVersions,
  pushVersion,
  readDraft,
  recoveryOf,
  versionId,
  type Recovery,
  type Version,
} from './autosave.js';
import { useAutosave } from './useAutosave.js';
import { useKnowledge } from './knowledge/useKnowledge.js';
import { KnowledgePanel } from './knowledge/KnowledgePanel.js';
import {
  PHASES,
  STAGES,
  inputCount,
  listSavedModels,
  reseedFromReference,
  saveModel,
  type SavedModel,
  type Stage,
} from './state.js';

const APP_VERSION = '1.0.0';

/**
 * The heading a stage shows, where its title differs from the rail's label.
 *
 * The stage *number* is not here. It was — twelve of them, written out beside twelve in
 * `STAGES` — which is two copies of one quantity and they had already drifted once: the
 * guide described six stages and numbered Architecture 01 long after the flow grew. The
 * eyebrow is now derived from `STAGES`, so inserting a stage renumbers the headings with
 * it and nothing has to be remembered.
 */
const STAGE_TITLES: Partial<Record<Stage, string>> = {
  programme: 'Delivery programme',
  financing: 'Project financing criteria',
};

const STAGE_COPY: Record<Stage, { eyebrow: string; title: string }> = Object.fromEntries(
  STAGES.map((s) => [s.key, { eyebrow: `STAGE ${s.index}`, title: STAGE_TITLES[s.key] ?? s.label }]),
) as Record<Stage, { eyebrow: string; title: string }>;

export default function App() {
  const [entered, setEntered] = useState(false);
  const [stage, setStage] = useState<Stage>('architecture');
  // An empty case on boot. A saved model is only loaded when the user opens one
  // by name, and no example figures are ever put in front of them.
  const [inputs, setStoredInputs] = useState<ModelInputs>(() => withDerivedInputs(blankInputs()));

  // Critical IT load is defined by the DLC and air totals, not entered. The
  // engine derives it on the way in, but the UI reads it straight off state, so
  // any write that skipped the derivation — opening a saved model, above all —
  // left the header and every per-MW figure quoting a load the costs were not
  // built on. Deriving inside the setter makes a stale value unrepresentable.
  const setInputs = useCallback<Dispatch<SetStateAction<ModelInputs>>>((update) => {
    setStoredInputs((current) =>
      withDerivedInputs(
        typeof update === 'function' ? (update as (prev: ModelInputs) => ModelInputs)(current) : update,
      ),
    );
  }, []);
  const [savedModels, setSavedModels] = useState<MergedModel[]>(() =>
    listSavedModels().map((m) => ({ ...m, origin: 'device' as const })),
  );
  const [listNote, setListNote] = useState<string | null>(null);

  // Local first so the list is never empty while the network is in flight, then
  // reconciled with the account. A colleague signing in on another machine sees
  // their own saved work because of this call.
  const refreshModels = useCallback(() => {
    void listAllModels().then(({ models, remoteError }) => {
      setSavedModels(models);
      setListNote(
        remoteError ? `Showing this device only — your account could not be reached: ${remoteError}` : null,
      );
    });
  }, []);

  useEffect(refreshModels, [refreshModels]);

  /*
   * Is there unsaved work from last time?
   *
   * Asked once, on the first visit to the landing page, and against the models on this
   * device rather than the merged list — the draft was written here, so the copy it has
   * to be compared with is the one here. Waiting for the account would mean the offer
   * appeared a second after the page did, which is a second after the reader has decided
   * what to click.
   */
  useEffect(() => {
    setRecovery(recoveryOf(readDraft(browserStore()), listSavedModels(), isBlank));
  }, []);
  const [openModel, setOpenModel] = useState<SavedModel | null>(null);
  const [saveName, setSaveName] = useState('');
  const [saveNote, setSaveNote] = useState<string | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [provenanceOpen, setProvenanceOpen] = useState(false);
  const [rodgeOpen, setRodgeOpen] = useState(false);
  const [gridOpen, setGridOpen] = useState(false);
  /** True while Rodge is taking the brief, which is a screen of its own and not a stage. */
  const [briefing, setBriefing] = useState(false);
  const [rodgeGoal, setRodgeGoal] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [knowledgeOpen, setKnowledgeOpen] = useState(false);
  /**
   * Unsaved work found on arrival, read once.
   *
   * Once, deliberately: the draft is rewritten continuously while the app runs, so a
   * recovery offer recomputed on every render would start describing the reader's own
   * current session back to them.
   */
  const [recovery, setRecovery] = useState<Recovery | null>(null);
  // Who last changed each input, derived on the server from the version history.
  // Loaded per model, refreshed after every save so a collaborator's edit shows
  // up on the field the moment it lands.
  const [edits, setEdits] = useState<EditsByField | null>(null);
  const refreshEdits = useCallback((modelId: string | undefined) => {
    if (!remoteEnabled || !modelId) {
      setEdits(null);
      return;
    }
    void loadEdits(modelId).then((r) => setEdits(r.ok ? (r.data ?? null) : null));
  }, []);
  /** Attribution for one field, or nothing. */
  const editOn = useCallback(
    (section: string, key: string) => editFor(edits, section, key),
    [edits],
  );
  const [sensitivity, setSensitivity] = useState<SensitivityState>(() =>
    defaultSensitivityState(blankInputs()),
  );

  // Through `writeField`, so the ledger records who wrote the figure and from what —
  // a hand edit with no source when nobody says otherwise.
  const patch = useCallback<Patch>((section, key, value, origin) => {
    setInputs((current) => writeField(current, section, key, value, origin));
    setSaveNote(null);
  }, []);

  /**
   * Set a rate, a quantity or an override on one bill line.
   *
   * Entries are sparse: a line the user has never touched has no entry at all, which is
   * what makes an unpriced line distinguishable from one priced at nought. So this
   * upserts rather than assuming the entry exists, and leaves the fields it was not asked
   * to change alone.
   */
  const patchBoqLine = useCallback(
    (
      id: string,
      change: {
        rate?: number | null;
        manualQuantity?: number | null;
        quantityOverride?: number | null;
        basis?: BoqBasis | null;
        source?: string;
        pricedOn?: string;
      },
    ) => {
      setInputs((current) => {
        const entries = current.boq.entries.slice();
        const at = entries.findIndex((e) => e.id === id);
        const existing =
          at >= 0
            ? entries[at]
            : {
                id,
                rate: null,
                manualQuantity: null,
                quantityOverride: null,
                basis: null,
                source: '',
                pricedOn: '',
                note: '',
              };
        const next = { ...existing, ...change };
        if (at >= 0) entries[at] = next;
        else entries.push(next);
        return { ...current, boq: { ...current.boq, entries } };
      });
      setSaveNote(null);
    },
    [],
  );

  /**
   * Changing the site carries the design day with it — unless it was set by hand.
   *
   * The rule itself is `withRegion` in the engine, where it can be tested without
   * a browser; this is only the wiring.
   */
  const changeRegion = useCallback((next: RegionKey) => {
    setInputs((current) => withRegion(current, next));
    setSaveNote(null);
  }, []);

  // Loop temperatures belong to the user. Changing the cooling topology used to
  // overwrite them, which made them behave like derived values; it no longer
  // touches them. Seeding typical temperatures is an explicit action instead.
  const seedLoops = useCallback(() => {
    setInputs((current) => ({
      ...current,
      technical: { ...current.technical, ...loopDefaults(current.technical.coolingType) },
    }));
    setSaveNote(null);
  }, []);

  // Choosing a platform sizes the two totals from its rack power and support
  // allowance. Everything it writes stays editable afterwards.
  const changePlatform = useCallback((platformId: string) => {
    setInputs((current) => {
      const platform = platformId ? findPlatform(platformId) : undefined;
      if (!platform) {
        return { ...current, technical: { ...current.technical, platformId: '' } };
      }
      const target =
        current.technical.dlcLoadKw + current.technical.airLoadKw || platform.rackKw * 8;
      const sized = sizeFromPlatform(platform, target);
      return {
        ...current,
        technical: {
          ...current.technical,
          platformId,
          dlcLoadKw: Math.round(sized.dlcLoadKw),
          dlcRackKw: sized.dlcRackKw,
          airLoadKw: Math.round(sized.airLoadKw),
          airRackKw: current.technical.airRackKw || 12,
        },
      };
    });
    setSaveNote(null);
  }, []);

  // Picking a tier seeds the conventional redundancy for it as a starting point.
  // Both disciplines stay editable, and reaching the same tier on less plant is
  // the point of being able to override them.
  const changeTargetTier = useCallback(
    (tier: ModelInputs['technical']['targetTierLevel']) => {
      setInputs((current) => ({
        ...current,
        technical: {
          ...current.technical,
          targetTierLevel: tier,
          ...(tier > 0 ? tierRedundancyDefaults(tier) : {}),
        },
      }));
      setSaveNote(null);
    },
    [],
  );

  /*
   * Keep the work without being asked.
   *
   * Only once a model is open and only while it has something in it: a draft of a blank
   * case would mean every visit ended with an offer to restore nothing, and a prompt
   * nobody needs is a prompt nobody reads.
   *
   * This writes the draft key and the version history. It never writes the saved models,
   * which is what makes it safe to run continuously on a case somebody has already shown
   * to a lender.
   */
  const autosave = useAutosave({
    inputs,
    name: saveName,
    stage,
    modelId: openModel?.id ?? null,
    baseSavedAt: openModel?.savedAt ?? null,
    enabled: entered && !isBlank(inputs),
  });

  const results = useMemo(() => runModel(inputs), [inputs]);

  /*
   * The rows of the grid: this case, and the shipped reference cases beside it.
   *
   * The references are each region's own defaults, labelled as references rather than as
   * anybody's project, because the alternative — re-seeding THIS case into another region
   * — would move the technical inputs and leave the tariff, the cost index and the tax
   * rate where they were, and print the difference as though a market had been compared.
   * A comparison that quietly holds half the market constant is worse than no comparison.
   */
  const gridRows = useMemo<MatrixRow[]>(
    () => [
      { id: 'this', label: inputs.technical.projectName.trim() || 'This case', inputs },
      ...(['dubai', 'dublin', 'singapore'] as const)
        .filter((r) => r !== inputs.technical.region)
        .map((r) => ({ id: r, label: `${REGIONS[r].label}, reference case`, inputs: defaultInputs(r) })),
    ],
    [inputs],
  );
  const checks = useMemo(() => runChecks(inputs, results), [inputs, results]);
  // Input-level advice, recomputed with the inputs. Never blocks: it flags the
  // value and offers one, and overriding it is a design decision.
  const advice = useMemo(() => adviseInputs(inputs), [inputs]);
  /**
   * Live benchmark values, fetched once per session.
   *
   * Deliberately not awaited before the first render and deliberately incapable
   * of failing: the page draws immediately on the bundled reference tables, and
   * if live figures arrive they replace them in place. A benchmark service that
   * is down, unconfigured or unreachable costs a label on a chip, never a model.
   */
  /**
   * Every stage starts at its own top.
   *
   * The window's scroll offset belongs to the window, not to the stage: React
   * swaps the content underneath and the browser keeps whatever offset it had,
   * clamped to the new page's height. So leaving a long Architecture page by
   * the Continue button at its foot dropped the reader 931px into Cost basis,
   * below the heading, below the first section, into the middle of a form they
   * had not seen the top of.
   *
   * Instant rather than smooth: this is a page change, and animating a
   * four-thousand-pixel journey to get to it is a wait, not a flourish.
   */
  const stageHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
    // preventScroll, because focusing an element is itself a scroll instruction
    // and would undo the line above on any layout where the heading is not
    // already at the top.
    stageHeading.current?.focus({ preventScroll: true });
  }, [stage]);

  /*
   * Alt and an arrow key moves a stage.
   *
   * Alt rather than the bare arrows, deliberately: this page is mostly number fields, and
   * a bare ArrowUp in a number input increments it. Binding the plain arrows would mean a
   * reader stepping through a figure occasionally left the page instead, which is worse
   * than having no shortcut.
   *
   * Registered on the window rather than on the workspace so it works wherever focus
   * happens to be, and skipped while a modifier combination the browser owns is held.
   */
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!event.altKey || event.ctrlKey || event.metaKey) return;
      const delta = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
      if (delta === 0) return;
      event.preventDefault();
      setStage((current) => {
        const at = STAGES.findIndex((s) => s.key === current);
        const to = Math.min(STAGES.length - 1, Math.max(0, at + delta));
        return STAGES[to].key;
      });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const [live, setLive] = useState<LiveBenchmarkSet>(EMPTY_LIVE);
  useEffect(() => {
    const abort = new AbortController();
    void loadLiveBenchmarks(abort.signal).then(setLive);
    return () => abort.abort();
  }, []);

  // How far every entered value sits from the reference for this case. Computed
  // alongside the advice because it answers the neighbouring question: advice
  // says a value is implausible, a gap says how far from the market it is.
  /**
   * The panel, run once for the whole app rather than once per stage.
   *
   * The strip needs it on every stage and the Expert panel needs it on its own,
   * and running it twice would do a dozen model re-runs for a second copy of
   * the same answer.
   */
  /**
   * Off the render path, because it costs about 170 ms and was blocking every
   * keystroke. `usePanel` debounces it, discards superseded passes, and reports
   * whether one is in flight so the strip can say the specialists are working
   * instead of presenting the previous answer as current.
   */
  const panelState = usePanel(inputs, results);
  const panel = panelState.report;

  /*
   * Talking to Rodge.
   *
   * Owned here rather than in the panel for one reason: the corner mark has to turn red
   * while the microphone is live, and it is rendered here. A session owned by the panel
   * would leave the mark unable to show the one state a person most needs to see, and
   * closing the panel would cut a conversation off mid-sentence.
   *
   * `results` is passed as a function, not a value. A question asked two minutes into a
   * session must be answered against the case as it is then, and a captured value would
   * answer it against the case as it was when the microphone opened.
   */
  const latestResults = useRef(results);
  latestResults.current = results;
  const latestInputs = useRef(inputs);
  latestInputs.current = inputs;
  // Approved knowledge for the open case's client and the shared base; Rodge reads the
  // latest when he fills a case, as he reads the latest inputs.
  const knowledge = useKnowledge(openModel?.id ?? null);
  const latestKnowledge = useRef(knowledge);
  latestKnowledge.current = knowledge;

  const conversation = useConversation({
    knowledge: () => latestKnowledge.current,
    results: () => latestResults.current,
    inputs: () => latestInputs.current,
    /*
     * A spoken change goes through the same `patch` a form field uses.
     *
     * Deliberately not its own write path. One way into the model means autosave, the
     * version history, the advice engine and the provenance audit all see a dictated
     * value exactly as they see a typed one — and it means there is no voice-only route
     * that could skip a check the form does not.
     */
    apply: (change: Change) => {
      if (change.section === 'technical' && change.key === 'region') {
        // Through `changeRegion`, because the region carries the design day with it unless
        // that was set by hand. Writing it with `patch` would set the label and leave the
        // climate behind, which is the shape of defect this repository keeps finding.
        changeRegion(change.value as RegionKey);
        return;
      }
      // A quiet change from the populator carries the populator's basis; a figure the
      // person dictated carries none, and the ledger says so.
      patch(change.section as never, change.key as never, change.value as never, change.origin ?? rodgeEntry());
    },
    onHandoff: (said) => {
      // Opens the panel with the sentence as the goal to start from. Nothing is answered
      // here: the agent answers it, with a key, or the person sees it unanswered. Inventing
      // an answer here is the one thing that must not happen.
      setRodgeGoal(said);
      setRodgeOpen(true);
    },
    // "Take me back to the projects" and "open the cost basis", by voice. The same two
    // moves the header button and the rail make.
    onNavigate: (target) => {
      if (target === 'landing') leave();
      else setStage(target);
    },
    // "I'm done", and the stage named: the panel closes behind him.
    onClose: () => setRodgeOpen(false),
  });

  const gaps = useMemo(() => {
    const region = inputs.technical.region;
    const marks = applyLive(benchmarksFor(inputs), region, (metric) => {
      const found = liveValueFor(live, metric, region);
      return found
        ? {
            value: found.value,
            asOf: found.asOf,
            source: found.source,
            sourceUrl: found.sourceUrl,
            scope: found.scope,
          }
        : undefined;
    });
    return gapsFor(inputs, marks);
  }, [inputs, live]);
  // Only what belongs to the stage in front of the user. A flag on Assumptions
  // is not a reason to stop someone leaving Architecture.
  const stageAdvice = advice.filter((a) => SECTION_STAGE[a.section] === stage);
  const blocking = stageAdvice.filter((a) => a.level === 'stop');

  /**
   * Back to the projects page from anywhere.
   *
   * The only way out used to be a "Close model" button at the foot of the last stage,
   * which is not where somebody looking for the way out looks. The draft autosaves, so
   * leaving loses nothing; the list is refreshed so a case saved a moment ago is there.
   */
  const leave = () => {
    refreshModels();
    setEntered(false);
  };

  /**
   * A new case, empty.
   *
   * `seed` takes a case to start from instead, which is how the conversation opens on a
   * region's reference figures rather than on zeros. A blank case is right for somebody
   * who came to fill the forms in — every field they see is one they chose — and wrong
   * for a conversation, where it meant a hundred unanswerable questions.
   */
  const startNew = (seed?: ModelInputs) => {
    const fresh = seed ?? blankInputs();
    setInputs(fresh);
    setSensitivity(defaultSensitivityState(fresh));
    setOpenModel(null);
    setSaveName('');
    setSaveNote(null);
    setStage('architecture');
    setEntered(true);
    setEdits(null);
  };

  /**
   * Who the server says we are. Null until it answers, and on a build with no
   * sign-in it never does — which is the same as not being an admin, and is
   * handled the same way.
   */
  const [identity, setIdentity] = useState<Identity | null>(null);
  useEffect(() => {
    void whoAmI().then(setIdentity);
  }, []);

  /**
   * Somebody else's model, opened as our own copy.
   *
   * Deliberately not `open`: that keeps the model's identity so a save writes
   * back to it. A case read from the corpus has no such connection, because the
   * alternative puts one keystroke between reading a colleague's work and
   * overwriting it.
   */
  const openFromCorpus = (version: CorpusVersion) => {
    setInputs(version.inputs);
    setSensitivity(defaultSensitivityState(version.inputs));
    setOpenModel(null);
    setSaveName(`${version.name} (copy)`);
    setSaveNote(
      `Opened from ${version.ownerName || version.ownerEmail}'s model, saved ${version.savedAt.slice(0, 10)}. Saving creates your own copy.`,
    );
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
    refreshEdits(model.id);
  };

  const remove = (model: MergedModel) => {
    void deleteEverywhere(model).then(({ error }) => {
      refreshModels();
      if (error) setListNote(`Removed here, but not from your account: ${error}`);
    });
    // A deleted model's history is not a model. Leaving it behind would mean the
    // version list for a future model that happened to be issued the same id showed
    // somebody else's case, and it would hold the budget against nothing.
    forgetVersions(browserStore(), model.id);
    setRecovery((current) => (current?.draft.modelId === model.id ? null : current));
  };

  /**
   * Pick the draft back up, exactly where it was left.
   *
   * Including the stage, because the reader was standing somewhere when the tab closed
   * and returning them to Architecture would make them find their place again. The
   * model identity is restored too, so a subsequent save writes back to the model this
   * work belonged to rather than creating a second copy of it.
   */
  const restoreDraft = () => {
    if (!recovery) return;
    const { draft } = recovery;
    setInputs(draft.inputs);
    setSensitivity(defaultSensitivityState(draft.inputs));
    setOpenModel(recovery.against);
    setSaveName(draft.name);
    setSaveNote(
      recovery.against
        ? `Picked up where you left off in "${recovery.against.name}". Nothing has been written to the saved copy — save to commit it.`
        : 'Picked up where you left off. This case has never been saved.',
    );
    setStage(draft.stage);
    setEntered(true);
    setRecovery(null);
    refreshEdits(recovery.against?.id);
  };

  const discardDraft = () => {
    clearDraft(browserStore());
    setRecovery(null);
  };

  /**
   * Go back to an earlier version of the open case.
   *
   * The current state is written to the history first, so this is reversible. A restore
   * that cannot be undone is not a safety feature, it is a second way to lose work.
   */
  const restoreVersion = (version: Version) => {
    const now = new Date();
    pushVersion(browserStore(), {
      vid: versionId(now),
      modelId: openModel?.id ?? null,
      name: saveName,
      savedAt: now.toISOString(),
      reason: 'restore',
      inputs,
    });
    setInputs(version.inputs);
    setSensitivity(defaultSensitivityState(version.inputs));
    setSaveNote(
      `Returned to the version from ${new Date(version.savedAt).toLocaleString()}. The state you were in was kept first, so this is reversible. Nothing has been written to the saved copy.`,
    );
    setHistoryOpen(false);
  };

  // Local first, so a save never depends on the network, then to the user's
  // account when the deployment has sign-in. A failed sync is reported without
  // pretending the local save also failed.
  const save = () => {
    const name = saveName.trim() || inputs.technical.projectName.trim();
    const outcome = saveModel(name, inputs);
    if (!outcome.ok) {
      setSaveNote(outcome.error ?? 'The model was not saved.');
      return;
    }
    refreshModels();
    setOpenModel(outcome.model ?? null);
    setSaveName(outcome.model?.name ?? name);
    setSaveNote(`Saved as "${outcome.model?.name}".`);

    /*
     * A save is a version, and it is the one version the reader deliberately asked for.
     *
     * Written against the id the save returned rather than the id the draft had, so the
     * first save of a new case files its history under the model it has just become
     * instead of under "never saved".
     *
     * And the draft goes, because there is now nothing unsaved: leaving it would mean
     * the next visit offered to recover a copy of what is already on disk.
     */
    const now = new Date();
    pushVersion(browserStore(), {
      vid: versionId(now),
      modelId: outcome.model?.id ?? null,
      name: outcome.model?.name ?? name,
      savedAt: now.toISOString(),
      reason: 'save',
      inputs: outcome.model?.inputs ?? inputs,
    });
    clearDraft(browserStore());

    if (!remoteEnabled) return;
    void saveRemoteModel({
      id: outcome.model?.id,
      name: outcome.model?.name ?? name,
      inputs,
      results,
      checks,
      appVersion: APP_VERSION,
    }).then((sync) => {
      // The server checks every save against the integrity identities. A
      // failure means the saved numbers contradict themselves — say so here,
      // where the person who just saved them is looking.
      const broken = sync.ok ? (sync.data?.integrity?.fail ?? []) : [];
      setSaveNote(
        !sync.ok
          ? `Saved as "${outcome.model?.name}" on this device. Not synced: ${sync.error}`
          : broken.length
            ? `Saved as "${outcome.model?.name}", but ${broken.length} integrity check${broken.length === 1 ? '' : 's'} failed on the saved figures: ${broken.map((b) => b.label).join('; ')}. Run the audit on the Review stage for detail.`
            : `Saved as "${outcome.model?.name}" — on this device and to your account.`,
      );
      refreshModels();
      refreshEdits(outcome.model?.id);
    });
  };

  if (!entered) {
    return (
      <Landing
        savedModels={savedModels}
        listNote={listNote}
        onStartNew={() => {
          // Wrapped, not passed. `startNew` now takes an optional case to start from, and
          // handed straight to a click handler it receives the MouseEvent as that case —
          // which replaced the whole model with an event object and took the app down on
          // the next render. The layout audit caught it; nothing in the suite would have.
          startNew();
        }}
        onBuildWithRodge={() => {
          /*
           * Straight into the conversation, which is what the button says.
           *
           * It used to start a new case, open the agent panel and submit "build me a model"
           * into the voice grammar — which landed the person on the architecture form with
           * an interview running somewhere behind it. The button promised a conversation
           * and delivered a form, and that was the one dishonest thing left on this page.
           *
           * The case it starts is a region's reference case, not a blank one. A blank case
           * made the conversation a hundred-question form, because every figure in the
           * model was unset and none of them could be guessed; from a reference case the
           * conversation is about the dozen things only the person knows, and the screen
           * says plainly that everything else is the benchmark until they say otherwise.
           * The region is the first thing Rodge asks, and the rest is re-based when they
           * answer.
           */
          startNew(withDerivedInputs(defaultInputs()));
          setBriefing(true);
        }}
        onOpen={open}
        onDelete={remove}
        corpus={identity?.admin ? <CorpusBrowser onOpen={openFromCorpus} /> : null}
        knowledge={
          remoteEnabled ? (
            <>
              <section className="loginKnowledge">
                <button type="button" className="outlineButton" onClick={() => setKnowledgeOpen(true)}>
                  Knowledge base
                </button>
              </section>
              {knowledgeOpen ? <KnowledgePanel modelId={null} onClose={() => setKnowledgeOpen(false)} onChanged={knowledge.refresh} /> : null}
            </>
          ) : null
        }
        recovery={
          recovery ? (
            <RecoveryBanner recovery={recovery} onRestore={restoreDraft} onDiscard={discardDraft} />
          ) : null
        }
      />
    );
  }

  const blank = isBlank(inputs);
  const copy = STAGE_COPY[stage];
  const stageIndex = STAGES.findIndex((s) => s.key === stage);

  if (briefing) {
    return (
      <main className="engineeringApp">
        <IntakeScreen
          inputs={inputs}
          onDone={(taken) => {
            // Whatever was recorded is kept, however the screen is left — including when
            // somebody gives up on talking and goes to fill the forms.
            setInputs(taken);
            setBriefing(false);
          }}
        />
      </main>
    );
  }

  return (
    <main className="engineeringApp">
      {/* The corner mark, on every page after the landing one. It opens Rodge, so the
          thing that shows his state is also the way to reach him. */}
      <RodgeMark
        size="corner"
        voice={conversation.voice.state}
        conversation={{
          pending: conversation.session.pending !== null,
          interviewing: conversation.session.interview.active,
        }}
        onClick={() => setRodgeOpen(true)}
      />
      <header className="appHeader">
        <div>
          <button type="button" className="brandHome" onClick={leave} title="Back to the projects page. The case is kept as a draft.">
            ← Projects
          </button>
          <span className="brand">data-center-finance-agent</span>
          <small>
            {inputs.technical.projectName || 'Unnamed campus'} ·{' '}
            {REGIONS[inputs.technical.region].label} · {inputs.technical.itLoadMw} MW IT ·{' '}
            {inputs.technical.electricalRedundancy} elec /{' '}
            {inputs.technical.mechanicalRedundancy} mech
            {openModel ? ` · saved as "${openModel.name}"` : ' · unsaved'}
          </small>
        </div>
        {/*
          The rail, not a row of tabs.
          
          Grouped into the four movements of a case so the numbers mean
          something, and carrying two real signals rather than decoration: how
          far through the work you are, and which stages still have an
          unanswered question on them. A stage nobody has raised anything about
          stays quiet.
        */}
        <nav className="stageNav" aria-label="Case stages">
          {PHASES.map((phase) => {
            const stages = STAGES.filter((x) => x.phase === phase.key);
            const currentIndex = STAGES.findIndex((x) => x.key === stage);
            const phaseIsCurrent = stages.some((x) => x.key === stage);
            return (
              <div
                key={phase.key}
                className={`railPhase${phaseIsCurrent ? ' is-current' : ''}`}
              >
                <span className="railPhaseLabel" title={phase.blurb}>
                  {phase.label}
                </span>
                <div className="railStages">
                  {stages.map((item) => {
                    const at = STAGES.findIndex((x) => x.key === item.key);
                    const open = advice.filter(
                      (a) => SECTION_STAGE[a.section] === item.key,
                    ).length;
                    const state =
                      item.key === stage ? 'current' : at < currentIndex ? 'behind' : 'ahead';
                    return (
                      <button
                        key={item.key}
                        type="button"
                        className={`railStage is-${state}${open > 0 ? ' has-open' : ''}`}
                        aria-current={item.key === stage ? 'step' : undefined}
                        onClick={() => setStage(item.key)}
                        title={
                          open > 0
                            ? `${open} value${open === 1 ? '' : 's'} on this stage worth a second look`
                            : undefined
                        }
                      >
                        <b>{item.index}</b>
                        <span>{item.label}</span>
                        {open > 0 ? <i className="railFlag">{open}</i> : null}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
          {/* Deliberately outside the numbered sequence: help is needed while
              filling a field, not as a step you pass through once. */}
          <button type="button" className="helpButton" onClick={() => setHelpOpen(true)}>
            <b>?</b>
            Help
          </button>
          {/* Also outside the sequence, and for a sharper reason than help is:
              the question "where did this number come from" is asked about a
              figure on whatever stage you are standing on, never as a step. */}
          <button
            type="button"
            className="helpButton"
            onClick={() => setProvenanceOpen(true)}
          >
            <b>§</b>
            Sources
          </button>
          {/* The case against other cases, a question to a column. Outside the sequence
              because comparing is not a step in building: it is what you do once there is
              something to compare, and from wherever you happen to be standing. */}
          <button type="button" className="helpButton" onClick={() => setGridOpen(true)}>
            <b>▦</b>
            Grid
          </button>
          {/* What the organisation has learned, across every case: outside the sequence for
              the same reason as the sources are — it is consulted, not passed through. */}
          <button type="button" className="helpButton" onClick={() => setKnowledgeOpen(true)}>
            <b>≡</b>
            Knowledge
          </button>
          {/* Rodge is first among the three, because it is the one that does
              something rather than explains something. */}
          <button type="button" className="helpButton" onClick={() => setRodgeOpen(true)}>
            <b>◆</b>
            Rodge
          </button>
        </nav>
      </header>

      <div className="workspace">
        <div className="workspaceTitle">
          <div>
            <p>{copy.eyebrow}</p>
            {/* Focused on every stage change, so somebody using a screen
                reader is told which stage they have arrived at rather than
                being left on a button that now describes a different one. */}
            <h1 ref={stageHeading} tabIndex={-1}>
              {copy.title}
            </h1>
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

        {/*
          What this stage decides, what it has produced, and whether anything is stopping
          you — above the form rather than instead of it.

          Not rendered on an empty case: a cockpit whose every figure is unknown is a
          screen of apologies, and the empty-case banner above already says the one thing
          that needs saying. Architecture is the exception, because that is the page that
          takes the load, so somebody standing there needs to know what it will produce.
        */}
        {!blank || stage === 'architecture' ? (
          <StageCockpit
            cockpit={cockpitFor(stage, inputs, results, checks, advice)}
            onGo={setStage}
            onApply={(section, key, value) => patch(section as never, key as never, value as never)}
          />
        ) : null}

        {/* The panel's own state, on every stage. The specialists read the
            same case wherever the reader happens to be standing, so what they
            have settled is worth showing there too. */}
        <AgentPulse
          report={panel}
          working={panelState.working}
          lastPassMs={panelState.lastPassMs}
          onOpen={() => setStage('panel')}
        />

        {/* Wrapped so a stage that throws costs a panel rather than the whole
            page. React unmounts the entire tree on a render error, and the
            black screen that produces tells the user nothing at all. */}
        <StageBoundary stage={STAGE_COPY[stage].title} resetKey={stage}>
          {stage === 'populate' ? (
            <PopulateStage
            patch={patch}
              inputs={inputs}
              onPopulate={(next) => setInputs(next)}
              knowledge={knowledge}
              onDone={() => setStage('grid')}
            />
          ) : null}
          {stage === 'grid' ? (
            <CaseGridStage inputs={inputs} results={results} patch={patch} onOpenDocuments={() => setStage('populate')} />
          ) : null}
          {stage === 'architecture' ? (
            <ArchitectureStage
              inputs={inputs}
              architecture={results.architecture}
              patch={patch}
              onRegionChange={changeRegion}
              onReseed={() => setInputs((current) => reseedFromReference(current))}
              onSeedLoops={seedLoops}
              onPlatformChange={changePlatform}
              onTargetTierChange={changeTargetTier}
              advice={advice}
              gaps={gaps}
              editOn={editOn}
            />
          ) : null}
          {stage === 'cost' && !blank ? (
            <CostBasisStage inputs={inputs} results={results} patch={patch} advice={advice} gaps={gaps} editOn={editOn} />
          ) : null}
          {stage === 'boq' && !blank ? (
            <BoqStage inputs={inputs} results={results} patch={patch} patchBoqLine={patchBoqLine} />
          ) : null}
          {stage === 'assumptions' && !blank ? (
            <AssumptionsStage inputs={inputs} results={results} patch={patch} advice={advice} gaps={gaps} editOn={editOn} />
          ) : null}
          {stage === 'programme' && !blank ? (
            <ProgrammeStage
              inputs={inputs}
              results={results}
              onProgramme={(programme) => setInputs((prev) => ({ ...prev, programme }))}
            />
          ) : null}
          {stage === 'procurement' && !blank ? (
            <ProcurementStage inputs={inputs} results={results} patch={patch} />
          ) : null}
          {stage === 'financing' && !blank ? (
            <FinancingStage
              inputs={inputs}
              results={results}
              patch={patch}
              editOn={editOn}
              // Through applyAxis so a guided step lands every field the axis owns, not
              // just the one it is named after.
              onApplyAxis={(axis, value) => setInputs((current) => applyAxis(current, axis, value))}
            />
          ) : null}
          {stage === 'sensitivity' && !blank ? (
            <SensitivityStage inputs={inputs} state={sensitivity} onAxesChange={setSensitivity} />
          ) : null}
          {stage === 'review' && !blank ? (
            <ReviewStage inputs={inputs} results={results} checks={checks} />
          ) : null}
          {stage === 'review' && !blank && remoteEnabled && openModel ? (
            <AuditPanel
              modelId={openModel.id}
              dirty={JSON.stringify(withDerivedInputs(inputs)) !== JSON.stringify(openModel.inputs)}
            />
          ) : null}
          {stage === 'panel' && !blank ? (
            <AgentsStage inputs={inputs} results={results} />
          ) : null}
          {stage === 'export' && !blank ? (
            <ExportStage
              inputs={inputs}
              results={results}
              checks={checks}
              appVersion={APP_VERSION}
              sensitivity={resolveSensitivity(inputs, sensitivity)}
            />
          ) : null}

        </StageBoundary>

        <section className="saveBar">
          <div>
            <span>Save model</span>
            {/*
              What is actually being kept, said in the place where somebody is deciding
              whether to trust it. `blocked` is the state that matters: a reader who
              believes their work is being held and is wrong is worse off than one who
              knows it is not, so it says so rather than showing a reassuring tick.
            */}
            <small className={`autosaveState is-${autosave.state}`}>
              {autosave.state === 'blocked'
                ? 'NOT BEING KEPT'
                : autosave.state === 'pending'
                  ? 'KEEPING…'
                  : autosave.state === 'kept'
                    ? 'DRAFT KEPT'
                    : 'NO CHANGES'}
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
          <button type="button" className="outlineButton" onClick={() => setHistoryOpen(true)}>
            History
          </button>
        </section>
        {saveNote ? <p className="saveNote">{saveNote}</p> : null}
        {autosave.note ? <p className="saveNote is-warning">{autosave.note}</p> : null}

        {remoteEnabled && openModel ? (
          <SharePanel modelId={openModel.id} onChanged={() => refreshEdits(openModel.id)} />
        ) : null}

        {stageAdvice.length ? (
          <div className={blocking.length ? 'adviceGate is-stop' : 'adviceGate is-check'}>
            <b>
              {blocking.length
                ? `${blocking.length} input${blocking.length > 1 ? 's' : ''} on this stage will produce no usable output`
                : `${stageAdvice.length} input${stageAdvice.length > 1 ? 's' : ''} worth checking before you move on`}
            </b>
            <ul>
              {stageAdvice.map((a) => (
                <li key={`${a.section}.${a.key}`}>
                  <span>
                    <i>{a.label}</i> {a.message}
                  </span>
                  {a.recommended === undefined ? null : (
                    <button
                      type="button"
                      onClick={() => patch(a.section, a.key as never, a.recommended as never)}
                    >
                      Use {a.recommended.toLocaleString('en-US')}
                    </button>
                  )}
                </li>
              ))}
            </ul>
            {/* Applying every recommendation at once is a convenience, not a
                default — nothing here changes unless it is asked for. */}
            <button
              type="button"
              className="adviceApplyAll"
              onClick={() =>
                stageAdvice
                  .filter((a) => a.recommended !== undefined)
                  .forEach((a) => patch(a.section, a.key as never, a.recommended as never))
              }
            >
              Apply all {stageAdvice.filter((a) => a.recommended !== undefined).length}
            </button>
          </div>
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
            className={
              blocking.length ? 'actionPrimary has-blocking' : 'actionPrimary'
            }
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
            onClick={leave}
          >
            Close model
          </button>
        </div>
      </div>
      {helpOpen ? <HelpPanel onClose={() => setHelpOpen(false)} /> : null}
      {knowledgeOpen ? (
        <KnowledgePanel modelId={openModel?.id ?? null} onClose={() => setKnowledgeOpen(false)} onChanged={knowledge.refresh} />
      ) : null}
      {provenanceOpen ? (
        <ProvenanceGrid onClose={() => setProvenanceOpen(false)} />
      ) : null}
      {rodgeOpen ? (
        <RodgePanel onClose={() => setRodgeOpen(false)} conversation={conversation} initialGoal={rodgeGoal} />
      ) : null}
      {gridOpen ? <MatrixGrid rows={gridRows} onClose={() => setGridOpen(false)} /> : null}
      {historyOpen ? (
        <VersionHistory
          modelId={openModel?.id ?? null}
          current={inputs}
          onRestore={restoreVersion}
          onClose={() => setHistoryOpen(false)}
        />
      ) : null}
    </main>
  );
}
