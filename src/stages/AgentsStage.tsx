import { useEffect, useMemo, useState } from 'react';
import { runPanel } from '../agents/panel.js';
import type { AgentReport, Discipline } from '../agents/types.js';
import { AgentGraph } from '../components/AgentGraph.js';
import { ContestChart } from '../components/ContestChart.js';
import { narrativeAvailability, narrativeConfigured, requestNarrative } from '../agents/narrative.js';
import { GuidedResolution } from '../components/GuidedResolution.js';
import type { ModelInputs, ModelResults } from '../engine/types.js';

interface Props {
  inputs: ModelInputs;
  results: ModelResults;
}

export const VERDICT_LABEL: Record<string, string> = {
  clear: 'Clear',
  conditional: 'Clear with conditions',
  blocked: 'Cannot sign off',
  pending: 'Nothing to review yet',
};

/**
 * The status banner's modifier classes are the architecture review's, and it
 * calls a failure `not-aligned`. Passing our own `blocked` through matched no
 * rule at all, so the banner fell back to its default green and a panel that
 * could not sign the case off was presented in the colour of one that had.
 */
export const VERDICT_CLASS: Record<string, string> = {
  clear: '',
  conditional: 'conditional',
  blocked: 'not-aligned',
  pending: 'pending',
};

/**
 * The panel dashboard.
 *
 * Three specialists, what each owns, what each needs from the others, and where
 * the case is weakest once all three have reported. Every number on this page is
 * computed by the engine — the panel decides who is answerable for it, not what
 * it is.
 *
 * The written commentary is the one part a model produces, it is asked for
 * rather than automatic, and the page works completely without it.
 */
export function AgentsStage({ inputs, results }: Props) {
  const report = useMemo(() => runPanel(inputs, results), [inputs, results]);
  const [graphOpen, setGraphOpen] = useState(false);
  const [narratives, setNarratives] = useState<Partial<Record<Discipline, string>>>({});
  const [asking, setAsking] = useState(false);
  const [narrativeError, setNarrativeError] = useState<string | null>(null);
  /** null until the server has said; the button only shows once it says yes. */
  const [canNarrate, setCanNarrate] = useState<boolean | null>(null);

  useEffect(() => {
    let live = true;
    void narrativeConfigured().then((ok) => {
      if (live) setCanNarrate(ok);
    });
    return () => {
      live = false;
    };
  }, []);

  const askPanel = async () => {
    setAsking(true);
    setNarrativeError(null);
    try {
      const written = await requestNarrative(report, inputs);
      setNarratives(written);
    } catch (error) {
      setNarrativeError(
        error instanceof Error ? error.message : 'The panel could not be reached.',
      );
    } finally {
      setAsking(false);
    }
  };

  return (
    <>
      <div className={`architectureStatus ${VERDICT_CLASS[report.verdict] ?? ''}`.trim()}>
        <div>
          <span>PANEL VERDICT</span>
          <b>{VERDICT_LABEL[report.verdict]}</b>
        </div>
        <p>{report.summary}</p>
      </div>

      <div className="actionBar agentBar">
        <div>
          {/* Counted, not written. This said "Three disciplines" over a row of
              five for as long as there were five, because a hand-typed number
              beside a derived list only has to be right once. */}
          <span>
            {report.agents.length} disciplines, one case
          </span>
          <b>
            {report.agents.map((a) => a.name.split(' ')[0]).join(' · ')} ·{' '}
            {report.handoffs.length} hand-offs
          </b>
        </div>
        <button type="button" className="actionPrimary" onClick={() => setGraphOpen(true)}>
          Open the working diagram
        </button>
        {canNarrate ? (
          <button type="button" className="outlineButton" onClick={askPanel} disabled={asking}>
            {asking ? 'Asking the panel…' : 'Ask each specialist to comment'}
          </button>
        ) : null}
      </div>

      {narrativeError ? <div className="technicalWarning">{narrativeError}</div> : null}
      {!narrativeError && Object.keys(narratives).length === 0 && canNarrate !== null ? (
        <p className="capexBasis agentNote">
          Every number below is computed. {narrativeAvailability(canNarrate)}
        </p>
      ) : null}

      {/* The lead. Five specialists each reporting their own silo is five
          reports; the value is where their numbers do not reconcile. */}
      <ContestChart contests={report.contests} pending={report.verdict === 'pending'} />

      <div className="agentGrid">
        {report.agents.map((agent) => (
          <AgentCard
            key={agent.discipline}
            agent={agent}
            narrative={narratives[agent.discipline]}
            inputs={inputs}
            results={results}
          />
        ))}
      </div>

      {graphOpen ? <AgentGraph report={report} onClose={() => setGraphOpen(false)} /> : null}
    </>
  );
}

function AgentCard({
  agent,
  narrative,
  inputs,
  results,
}: {
  agent: AgentReport;
  narrative?: string;
  // Carried down so a failing finding can offer its own resolution. The card reads the
  // case; it does not change it.
  inputs: ModelInputs;
  results: ModelResults;
}) {
  const fails = agent.findings.filter((f) => f.status === 'fail').length;
  const warns = agent.findings.filter((f) => f.status === 'warn').length;

  return (
    <article className={`agentCard is-${agent.discipline} is-${agent.verdict}`}>
      <header>
        <span className="agentDiscipline">{agent.discipline}</span>
        <h3>{agent.name}</h3>
        <em>{agent.role}</em>
        <p className="agentBrief">{agent.brief}</p>
      </header>

      <div className="agentVerdict">
        <b>{VERDICT_LABEL[agent.verdict]}</b>
        <span>
          {agent.findings.length} {agent.findings.length === 1 ? 'check' : 'checks'} · {fails}{' '}
          failing · {warns} to confirm
        </span>
      </div>

      <div className="agentHeadline">
        {agent.headline.map((h) => (
          <div key={h.label}>
            <span>{h.label}</span>
            <b>{h.value}</b>
            {h.note ? <em>{h.note}</em> : null}
          </div>
        ))}
      </div>

      <p className="agentSummary">{agent.summary}</p>

      {narrative ? (
        <div className="agentNarrative">
          <span>WRITTEN COMMENT</span>
          <p>{narrative}</p>
        </div>
      ) : null}

      <div className="agentFlow">
        <div>
          <span>Needs</span>
          <ul>
            {agent.consumes.map((h) => (
              <li key={h.id} className={h.feedback ? 'is-feedback' : undefined}>
                <b>{h.label}</b>
                <em>{h.value}</em>
              </li>
            ))}
          </ul>
        </div>
        <div>
          <span>Hands on</span>
          <ul>
            {agent.produces.map((h) => (
              <li key={h.id} className={h.feedback ? 'is-feedback' : undefined}>
                <b>{h.label}</b>
                <em>{h.value}</em>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <details className="agentFindings">
        <summary>
          {agent.findings.length} {agent.findings.length === 1 ? 'check' : 'checks'} this discipline
          owns
        </summary>
        <ul>
          {agent.findings.map((f) => (
            <li key={f.id} className={`is-${f.status}`}>
              <b>{f.label}</b>
              <em>{f.value}</em>
              <small>{f.detail}</small>
              {/*
                No apply handler here: the panel is a reading surface and the stages that
                own these inputs are elsewhere. Every step names the stage it is on, so the
                guidance still lands — it just does not change the case from under a reader
                who came here to read.
              */}
              <GuidedResolution
                issue={{ id: f.id, label: f.label, detail: f.detail }}
                failed={f.status === 'fail'}
                inputs={inputs}
                results={results}
              />
            </li>
          ))}
        </ul>
      </details>
    </article>
  );
}
