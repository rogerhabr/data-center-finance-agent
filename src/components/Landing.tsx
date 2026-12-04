import { RodgeMark } from '../agent/RodgeMark.js';
import type { ReactNode } from 'react';
import type { MergedModel } from '../models.js';

interface LandingProps {
  savedModels: readonly MergedModel[];
  /** Why the list may be incomplete, when the account could not be reached. */
  listNote?: string | null;
  onStartNew: () => void;
  /**
   * Start an empty case and hand it straight to Rodge to fill in.
   *
   * Separate from `onStartNew` because it is a different intention, not a different
   * screen: somebody who picks this does not want to look at eighty empty fields and work
   * out which four matter, they want to be asked.
   */
  onBuildWithRodge: () => void;
  onOpen: (model: MergedModel) => void;
  onDelete: (model: MergedModel) => void;
  /**
   * The corpus browser, or nothing.
   *
   * Passed in rather than decided here: whether it renders is the server's
   * answer about the caller, and a landing page is not the place to hold an
   * opinion about who may read what.
   */
  corpus?: ReactNode;
  /**
   * The offer to pick unsaved work back up, or nothing.
   *
   * Passed in for the same reason the corpus is: whether there is a draft, and what it
   * differs from, is a question about the store and the saved models, and a landing page
   * is not the place to go and find out.
   */
  recovery?: ReactNode;
  /** The way into the knowledge base, or nothing when this build has no sign-in. */
  knowledge?: ReactNode;
}

/**
 * Where a model is held. A model on the account opens on any machine; one only
 * on this device does not, and that is worth saying before someone travels
 * expecting to find it.
 */
const ORIGIN: Record<MergedModel['origin'], { badge: string; title: string }> = {
  both: { badge: 'SYNCED', title: 'On this device and in your account' },
  account: { badge: 'ACCOUNT', title: 'In your account — not yet copied to this device' },
  device: { badge: 'THIS DEVICE', title: 'Only on this device — it will not open elsewhere' },
};

const CAPABILITIES: Array<[string, string]> = [
  ['10', 'LINKED SHEETS'],
  ['50', 'DRIVEN INPUTS'],
  ['14', 'MODEL CHECKS'],
];

const RAIL = ['IT CAPACITY', 'PUE', 'REDUNDANCY', 'CAPEX', 'ENERGY', 'RETURNS'];

const when = (iso: string): string => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? 'saved'
    : date.toLocaleString(undefined, {
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      });
};

export function Landing({
  savedModels,
  listNote,
  onStartNew,
  onBuildWithRodge,
  onOpen,
  onDelete,
  corpus,
  recovery,
  knowledge,
}: LandingProps) {
  return (
    <main className="loginGate">
      <nav className="loginNav">
        <span className="brand modelBrand">data-center-finance-agent</span>
        <span className="modelStatus">
          <b>LOCAL</b> PROJECT FINANCE ENGINE
        </span>
      </nav>

      {/* Before the layout, deliberately. Unsaved work is the most perishable thing
          on this page and the reader is about to click past it. */}
      {recovery}

      <section className="loginLayout">
        <div className="loginStatement">
          {/* Rodge, centred and moving, before anything else is read. It is idle here
              because nothing is running — and it says so, rather than implying work. */}
          <RodgeMark size="hero" />
          <p className="eyebrow">ENGINEERING-LED INVESTMENT MODELLING</p>
          <h1>
            data-center-
            <br />
            <i>finance-agent</i>
          </h1>
          <p>
            Configure the architecture, cost basis, energy and financing. Export a ten-sheet Excel
            model.
          </p>
          <div className="modelCapabilities">
            {CAPABILITIES.map(([value, label]) => (
              <span key={label}>
                <b>{value}</b>
                <small>{label}</small>
              </span>
            ))}
          </div>
        </div>

        <div className="loginPanel">
          <p className="eyebrow">OPEN THE MODEL</p>
          {/* "Project", not "case" or "model". What a team starts is a project; "case"
              is what this tool calls the thing it holds, and leading with the tool's own
              vocabulary asks the reader to learn it before they have started. */}
          <h2>Start a new project</h2>
          <p className="loginPanelIntro">A new project starts empty.</p>

          <button type="button" className="loginChoice primaryChoice" onClick={onStartNew}>
            <span className="providerIcon">NEW</span>
            <span>
              <b>New project</b>
              <small>Empty — you fill in the stages</small>
            </span>
            <em>→</em>
          </button>

          {/*
            Second, not first, and that is a decision rather than an accident.

            Leading with it would have been the better advert and the worse change: a team
            already using this opens the landing page and reaches for the first choice
            without reading it, and moving what sits there moves their hands. So the
            established path keeps its place and the offer to talk it through sits directly
            beneath it, where it is impossible to miss and costs nobody a misclick.
          */}
          <button type="button" className="loginChoice rodgeChoice" onClick={onBuildWithRodge}>
            <span className="providerIcon rodgeChoiceIcon">
              <RodgeMark size="inline" />
            </span>
            <span>
              <b>Build it with Rodge</b>
              {/*
                No count, and no description of a method.

                This said "Seventeen questions, out loud or typed", which was a promise
                about a form — and a stale one twice over: the interview it described held
                eighteen, and it is being replaced by a conversation that has no fixed
                number of anything. A landing page that advertises how many questions it
                will ask is advertising the part nobody wants.
              */}
              <small>Tell him about the project. He takes it down as you talk.</small>
            </span>
            <em>→</em>
          </button>


          {savedModels.length > 0 ? (
            <div className="savedList">
              <p className="savedHeading">Saved models</p>
              {listNote ? <p className="savedListNote">{listNote}</p> : null}
              {savedModels.map((model) => (
                <div key={model.id} className="savedRow">
                  <button type="button" className="savedOpen" onClick={() => onOpen(model)}>
                    <span>
                      <b>{model.name}</b>
                      <small>
                        {model.inputs.technical.itLoadMw} MW · {when(model.savedAt)}
                        <i className={`originBadge is-${model.origin}`} title={ORIGIN[model.origin].title}>
                          {ORIGIN[model.origin].badge}
                        </i>
                      </small>
                    </span>
                    <em>→</em>
                  </button>
                  <button
                    type="button"
                    className="savedDelete"
                    aria-label={`Delete ${model.name}`}
                    title={`Delete ${model.name}`}
                    onClick={() => onDelete(model)}
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          ) : null}

          <p className="loginNote">Runs in this browser. Saved models are held locally.</p>
        </div>
      </section>

      {knowledge}
      {corpus}

      <div className="loginFooter">
        {RAIL.map((item) => (
          <span key={item}>{item}</span>
        ))}
      </div>
    </main>
  );
}
