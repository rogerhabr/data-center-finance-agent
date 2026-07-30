interface LandingProps {
  onOpen: () => void;
  hasSavedCase: boolean;
}

const CAPABILITIES: Array<[string, string]> = [
  ['9', 'LINKED SHEETS'],
  ['48', 'DRIVEN INPUTS'],
  ['11', 'MODEL CHECKS'],
];

const RAIL = ['IT CAPACITY', 'PUE', 'REDUNDANCY', 'CAPEX', 'ENERGY', 'RETURNS'];

export function Landing({ onOpen, hasSavedCase }: LandingProps) {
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
            structure. Generate a complete, editable nine-sheet Excel model where every schedule is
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
          <h2>{hasSavedCase ? 'Resume your case' : 'Start a new case'}</h2>
          <p className="loginPanelIntro">
            {hasSavedCase
              ? 'A saved investment case is held in this browser. Open it to keep working, or reset to the shipped defaults.'
              : 'Start from a 50 MW liquid-cooled reference case and adjust every assumption from there.'}
          </p>

          <button type="button" className="loginChoice primaryChoice" onClick={onOpen}>
            <span className="providerIcon">DC</span>
            <span>
              <b>{hasSavedCase ? 'Open saved case' : 'Open the model'}</b>
              <small>Runs entirely in this browser</small>
            </span>
            <em>→</em>
          </button>

          <p className="loginNote">
            No account, no server, no telemetry. Inputs are held in this browser&rsquo;s local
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
