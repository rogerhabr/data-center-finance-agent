import { useEffect, useMemo, useState } from 'react';
import { AI_PLATFORMS } from '../engine/platforms.js';
import { REGIONS, TIER_LABELS } from '../engine/reference.js';
import { populateProject, type ProjectBrief } from '../agents/populate.js';
import { applyKnowledge, type ConversationKnowledge } from '../knowledge/apply.js';
import { DocumentsChecklist } from './DocumentsChecklist.js';
import type { Patch } from './types.js';
import type { ModelInputs, RegionKey } from '../engine/types.js';

interface Props {
  inputs: ModelInputs;
  /** Replaces the whole case, so it sets its own way rather than field by field. */
  onPopulate: (inputs: ModelInputs) => void;
  /** Where to send the user once they accept. */
  onDone: () => void;
  /** The same single-field writer every stage uses; the documents checklist writes through it. */
  patch: Patch;
  /** Approved knowledge this case may draw on; laid over the references when the case is filled. */
  knowledge?: ConversationKnowledge;
}

/**
 * The first stage: four decisions in, a whole case out, and the working shown.
 *
 * The brief on the left is the part a human actually knows. The list on the right
 * is everything that follows from it, worst basis first, so the fields that need
 * attention are at the top rather than wherever the user happens to scroll. Nothing
 * is written into the case until they press the button.
 *
 * The list is the point. An agent that filled eighty fields silently would be a
 * convenience with a hidden cost; one that fills eighty fields and shows the basis
 * of each is an audit trail that happens to save an afternoon.
 */

/**
 * The populate agent's own progress bar.
 *
 * The strip at the top of every stage carries the five reviewing disciplines, and
 * the populate agent is not one of them — it does not review a case, it writes one.
 * But it has a measure that moves, and it is the measure that matters about it:
 * **how much of the case rests on something better than an estimate.**
 *
 * Name a platform and it fills by one, because rack power stops being half a
 * topology ceiling and becomes a figure off a vendor's specification. So the reader
 * watches it move as they answer the brief, which is the point — the bar is the
 * agent telling them which answers are worth giving.
 *
 * Not every answer moves it, and that is correct rather than a gap. Stating the
 * availability target changes *which* redundancy is derived and moves the capex with
 * it, but it does not replace an estimate with a source, so the bar holds. A bar
 * that rose for every field filled in would be measuring typing.
 *
 * It uses the same travel and the same colours as the panel strip, because a bar
 * that means "settled" should look the same wherever it appears.
 */
function GroundedBar({ tally }: { tally: Record<string, number> }) {
  const grounded = (tally.published ?? 0) + (tally.derived ?? 0);
  const total = grounded + (tally.estimated ?? 0);
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    const id = requestAnimationFrame(() => setMounted(true));
    return () => cancelAnimationFrame(id);
  }, []);
  const pct = total === 0 || !mounted ? 0 : Math.round((grounded / total) * 100);

  return (
    <div
      className={`pulseBar is-populate is-${grounded === total ? 'settled' : 'working'}`}
      title={`${grounded} of ${total} fields rest on a published source or a derivation; the rest are estimates.`}
    >
      <span className="pulseLabel">
        Grounded in a source
        <em>
          {grounded}/{total}
        </em>
      </span>
      <span className="pulseTrack">
        <i style={{ width: `${pct}%` }} />
      </span>
    </div>
  );
}

const BASIS_COPY: Record<string, { label: string; blurb: string }> = {
  published: { label: 'Published', blurb: 'Read from a public source' },
  derived: { label: 'Derived', blurb: 'Computed from published values or physics' },
  estimated: { label: 'Estimated', blurb: 'Nobody publishes this. Replace it.' },
};

export function PopulateStage({ inputs, onPopulate, onDone, patch, knowledge }: Props) {
  const [brief, setBrief] = useState<ProjectBrief>(() => ({
    projectName: inputs.technical.projectName || '',
    region: inputs.technical.region,
    itLoadMw: inputs.technical.itLoadMw > 0 ? inputs.technical.itLoadMw : 6.5,
    liquidSharePct: 80,
    targetTierLevel: undefined,
    platformId: undefined,
    constructionMonths: undefined,
    phases: undefined,
    startDate: undefined,
  }));
  const [applied, setApplied] = useState(false);

  const set = <K extends keyof ProjectBrief>(key: K, value: ProjectBrief[K]) => {
    setBrief((b) => ({ ...b, [key]: value }));
    setApplied(false);
  };

  /**
   * Recomputed live, so the list responds to the brief as it is typed.
   *
   * It runs the model a few dozen times to size the debt against the covenant, and
   * it is still comfortably fast enough to do on a keystroke — but the name is
   * excluded from the dependency so typing a project name does not re-solve the
   * gearing forty times.
   */
  const preview = useMemo(
    () => populateProject(brief),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      brief.region,
      brief.itLoadMw,
      brief.liquidSharePct,
      brief.targetTierLevel,
      brief.platformId,
      brief.constructionMonths,
      brief.phases,
      brief.startDate,
    ],
  );

  const ready = brief.projectName.trim().length > 0 && brief.itLoadMw > 0;

  const apply = () => {
    // Re-run with the current name, since the preview deliberately ignores it.
    const result = populateProject({ ...brief, projectName: brief.projectName.trim() });
    // Approved knowledge in place of the references' estimates, each cited in the ledger.
    const filled = knowledge ? applyKnowledge(result.inputs, knowledge.entries, { client: knowledge.client, at: new Date() }).inputs : result.inputs;
    onPopulate(filled);
    setApplied(true);
  };

  return (
    <>
      <section className="formSection">
        <h2>New project</h2>
        <div className="deliveryIntro">
          <p>
            A case carries about ninety inputs. Four of them are decisions somebody has made; the
            rest follow from the site&apos;s climate, a vendor&apos;s rack specification and published
            market data. Give the four and this fills the rest — and shows where every one came from,
            so you can argue with the weak ones instead of hunting for them.
          </p>
        </div>

        <div className="populateGrid">
          {/* ------------------------------------------------------ the brief */}
          <div className="populateBrief">
            <h3>What you know</h3>

            <label className="field">
              <span>Project name</span>
              <input
                type="text"
                value={brief.projectName}
                placeholder="Dubai South 30 MW"
                onChange={(e) => set('projectName', e.target.value)}
              />
            </label>

            <label className="field">
              <span>Region</span>
              <select value={brief.region} onChange={(e) => set('region', e.target.value as RegionKey)}>
                {Object.values(REGIONS).map((r) => (
                  <option key={r.key} value={r.key}>
                    {r.label} — {r.country}
                  </option>
                ))}
              </select>
              <small>Sets the climate, the tariff, the grid, the tax rate and the cost index.</small>
            </label>

            <label className="field">
              <span>IT load, MW</span>
              <input
                type="number"
                min={0}
                step={0.1}
                value={brief.itLoadMw}
                onChange={(e) => set('itLoadMw', Number(e.target.value))}
              />
            </label>

            <label className="field">
              <span>Liquid cooled, % of load</span>
              <input
                type="number"
                min={0}
                max={100}
                step={5}
                value={brief.liquidSharePct}
                onChange={(e) => set('liquidSharePct', Number(e.target.value))}
              />
              <small>
                The rest is air. At zero this is an all-air hall, which has chillers — not a hall
                with no cooling.
              </small>
            </label>

            <label className="field">
              <span>Availability target</span>
              <select
                value={brief.targetTierLevel ?? ''}
                onChange={(e) =>
                  set('targetTierLevel', e.target.value === '' ? undefined : (Number(e.target.value) as 1 | 2 | 3 | 4))
                }
              >
                <option value="">Not stated — assume Tier 3</option>
                {([1, 2, 3, 4] as const).map((t) => (
                  <option key={t} value={t}>
                    Tier {t} — {TIER_LABELS[t]}
                  </option>
                ))}
              </select>
              <small>Sets redundancy on both sides, which moves the electrical and mechanical capex.</small>
            </label>

            <label className="field">
              <span>Compute platform</span>
              <select
                value={brief.platformId ?? ''}
                onChange={(e) => set('platformId', e.target.value === '' ? undefined : e.target.value)}
              >
                <option value="">Not stated — rack power will be an estimate</option>
                {AI_PLATFORMS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.vendor} {p.label} — {p.rackKw} kW/rack
                  </option>
                ))}
              </select>
              <small>
                The single field most worth naming: rack power sizes the hall and it goes stale
                fastest.
              </small>
            </label>

            <div className="populateOptional">
              <label className="field">
                <span>Construction months</span>
                <input
                  type="number"
                  min={1}
                  step={1}
                  value={brief.constructionMonths ?? ''}
                  placeholder="18"
                  onChange={(e) =>
                    set('constructionMonths', e.target.value === '' ? undefined : Number(e.target.value))
                  }
                />
              </label>
              <label className="field">
                <span>Delivery phases</span>
                <input
                  type="number"
                  min={1}
                  step={1}
                  value={brief.phases ?? ''}
                  placeholder="asked, not assumed"
                  onChange={(e) => set('phases', e.target.value === '' ? undefined : Number(e.target.value))}
                />
              </label>
            </div>

            <button type="button" className="populateApply" disabled={!ready} onClick={apply}>
              {applied ? 'Populated — write again' : 'Populate the case'}
            </button>
            {!ready ? <small className="populateHint">A name and a load are needed.</small> : null}
            {applied ? (
              <div className="populateDone">
                <p>
                  Written. {preview.fields.length} fields set, and the bill of quantities and the
                  baseline programme are seeded from it.
                </p>
                <button type="button" onClick={onDone}>
                  Go to the Case grid
                </button>
              </div>
            ) : null}
          </div>

          {/* ------------------------------------------------- what it derives */}
          <div className="populatePreview">
            <h3>What that gives you</h3>
            <p className="populateSummary">{preview.summary}</p>

            <GroundedBar tally={preview.tally} />

            <div className="populateTally">
              {(['estimated', 'derived', 'published'] as const).map((basis) => (
                <span key={basis} className={`basisChip is-${basis}`}>
                  <b>{preview.tally[basis]}</b> {BASIS_COPY[basis]!.label.toLowerCase()}
                </span>
              ))}
            </div>

            <table className="populateFields">
              <thead>
                <tr>
                  <th>Field</th>
                  <th>Value</th>
                  <th>Basis</th>
                </tr>
              </thead>
              <tbody>
                {preview.fields.map((f) => (
                  <tr key={f.path} className={`is-${f.basis}`}>
                    <td>
                      <b>{f.label}</b>
                      <small>{f.source}</small>
                      {f.check ? <em>{f.check}</em> : null}
                    </td>
                    <td className="num">{f.value}</td>
                    <td>
                      <span className={`basisChip is-${f.basis}`}>{BASIS_COPY[f.basis]!.label}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            <DocumentsChecklist inputs={inputs} patch={patch} />

            {preview.assumptions.length > 0 ? (
              <details className="agentFindings" open>
                <summary>
                  Assumptions it had to make · {preview.assumptions.length}
                </summary>
                <ul>
                  {preview.assumptions.map((a) => (
                    <li key={a} className="is-warn">
                      <small>{a}</small>
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}

            <details className="agentFindings" open>
              <summary>
                What it will not decide for you · {preview.questions.length}
              </summary>
              <ul>
                {preview.questions.map((q) => (
                  <li key={q} className="is-note">
                    <small>{q}</small>
                  </li>
                ))}
              </ul>
            </details>
          </div>
        </div>
      </section>
    </>
  );
}
