import type { SavedModel } from '../state';

interface LandingProps {
  savedModels: readonly SavedModel[];
  onStartNew: () => void;
  onOpen: (model: SavedModel) => void;
  onDelete: (model: SavedModel) => void;
}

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

export function Landing({ savedModels, onStartNew, onOpen, onDelete }: LandingProps) {
  return (
    <main className="loginGate">
      <nav className="loginNav">
        <span className="brand modelBrand">data-center-finance-agent</span>
        <span className="modelStatus">
          <b>LOCAL</b> PROJECT FINANCE ENGINE
        </span>
      </nav>

      <section className="loginLayout">
        <div className="loginStatement">
          <p className="eyebrow">ENGINEERING-LED INVESTMENT MODELLING</p>
          <h1>
            data-center-
            <br />
            <i>finance-agent</i>
          </h1>
          <p>
            Configure the technical architecture, regional cost basis, energy profile and financing
            structure. Generate a complete, editable ten-sheet Excel model where every schedule is
            formula-driven from one input sheet.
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
          <h2>Start a new case</h2>
          <p className="loginPanelIntro">
            A new model starts empty. Nothing is carried over from last time, and no example
            figures are filled in for you — open a saved model below to pick up where you left off.
          </p>

          <button type="button" className="loginChoice primaryChoice" onClick={onStartNew}>
            <span className="providerIcon">NEW</span>
            <span>
              <b>New model</b>
              <small>Empty case — you enter every assumption</small>
            </span>
            <em>→</em>
          </button>

          {savedModels.length > 0 ? (
            <div className="savedList">
              <p className="savedHeading">Saved models</p>
              {savedModels.map((model) => (
                <div key={model.id} className="savedRow">
                  <button type="button" className="savedOpen" onClick={() => onOpen(model)}>
                    <span>
                      <b>{model.name}</b>
                      <small>
                        {model.inputs.technical.itLoadMw} MW · {when(model.savedAt)}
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

          <p className="loginNote">
            No account, no server, no telemetry. Saved models are held in this browser&rsquo;s local
            storage and the workbook is generated on your machine.
          </p>
        </div>
      </section>

      <div className="loginFooter">
        {RAIL.map((item) => (
          <span key={item}>{item}</span>
        ))}
      </div>
    </main>
  );
}
