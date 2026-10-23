import { Fragment, useMemo, useState } from 'react';
import { AssumptionRow, InfoHint } from '../components/fields.js';
import { ActionBalloon } from '../components/ActionBalloon.js';
import { ResolutionBalloon } from '../components/ResolutionBalloon.js';
import { resolveCriterion, type ResolutionStep } from '../help/resolve.js';
import { MIN_DEFENSIBLE_DSCR_COVENANT, coverShortfall } from '../engine/debtSizing.js';
import {
  GROUP_LABEL,
  criteriaSummary,
  runFinancing,
  type Criterion,
  type CriterionGroup,
} from '../engine/financing.js';
import type { SensitivityAxis } from '../engine/sensitivity.js';
import type { ModelInputs, ModelResults } from '../engine/types.js';
import { usd } from '../format.js';
import type { FieldEdit } from '../collab.js';
import type { Patch } from './types.js';

interface Props {
  inputs: ModelInputs;
  results: ModelResults;
  patch: Patch;
  /**
   * Applies a guided-resolution step, which moves a sensitivity axis rather than a field.
   *
   * An axis carries couplings a field patch cannot: the lease price also sets the pricing
   * mode, and without it a case priced in yield mode would ignore the change entirely and
   * the button would appear broken.
   */
  onApplyAxis: (axis: SensitivityAxis, value: number) => void;
  editOn: (section: string, key: string) => FieldEdit | undefined;
}

/**
 * The covenant table, which is what a credit committee actually reads.
 *
 * Every figure on this page is computed from the cash flows the rest of the
 * model produced — not one of them is entered here. What is entered are the
 * thresholds, and a threshold is a policy about what is acceptable rather than
 * a claim about what is true, which is why moving one changes no number on the
 * page except a verdict.
 */

const ORDER: CriterionGroup[] = ['cover', 'leverage', 'structure', 'return'];

const STATUS_LABEL: Record<Criterion['status'], string> = {
  pass: 'Clears',
  marginal: 'Marginal',
  fail: 'Breaches',
  'n/a': 'Not applicable',
};

function show(value: number | null, unit: string): string {
  if (value === null || !Number.isFinite(value)) return 'n/a';
  if (unit === '%') return `${value.toFixed(1)}%`;
  if (unit === 'years') return `${value.toFixed(1)}y`;
  return `${value.toFixed(2)}x`;
}

function threshold(c: Criterion): string {
  const word = c.sense === 'min' ? 'min' : 'max';
  return `${word} ${show(c.threshold, c.unit)}`;
}

export function FinancingStage({ inputs, results, patch, editOn, onApplyAxis }: Props) {
  const position = useMemo(() => runFinancing(inputs, results), [inputs, results]);
  const summary = useMemo(() => criteriaSummary(position.criteria), [position.criteria]);
  /*
   * Which failing row has its guided resolution open, by criterion id. One at a time:
   * two balloons open beside two rows of the same table is a second thing to read, not
   * an answer to either.
   */
  const [helpFor, setHelpFor] = useState<string | null>(null);
  const c = inputs.criteria;
  const [coverDismissed, setCoverDismissed] = useState(false);

  /**
   * The one breach on this page the model can offer to fix.
   *
   * A cover ratio short of its covenant is not an opinion — the debt is simply too
   * large for the cash flow, and the size of debt that would clear is computable.
   * Every other criterion on the page needs a judgement the model does not have.
   *
   * The shipped reference case lands here: 65% gearing gives 1.11x against a 1.30x
   * covenant, and the terms support 56%. Reporting that and leaving the reader to
   * work out the 56% is leaving the job half done.
   *
   * The decision itself lives in the engine, so it can be tested without a browser
   * and so the two remedies are computed once rather than in the markup that offers
   * them. Only computed when there is a breach, because it bisects the model.
   */
  const shortfall = useMemo(
    () => coverShortfall(inputs, results.minDscrStabilised, position.ungeared),
    [inputs, results.minDscrStabilised, position.ungeared],
  );

  const verdict =
    summary.tested === 0
      ? 'pending'
      : summary.failed > 0
        ? 'not-aligned'
        : summary.marginal > 0
          ? 'conditional'
          : '';

  return (
    <>
      <div className={`architectureStatus ${verdict}`}>
        <span>FINANCING VERDICT</span>
        <b>
          {summary.tested === 0
            ? 'Nothing to test yet'
            : summary.failed > 0
              ? `${summary.failed} of ${summary.tested} criteria breached`
              : summary.marginal > 0
                ? `Clears, ${summary.marginal} with little headroom`
                : `All ${summary.tested} criteria clear`}
        </b>
        <small>
          {position.ungeared
            ? 'The case carries no debt, so every cover ratio is moot and only the return tests apply.'
            : `Debt repaid in year ${position.loanMaturityYear}, project to year ${position.projectEndYear}. Every figure below is read off the cash flows — only the thresholds are entered.`}
        </small>
      </div>

      {/*
        The prompt, above the table rather than inside it.
        
        A reader who sees "Breaches" in a row wants to know what to do about it, and
        the answer is the same whichever row they were looking at. It sits between the
        verdict and the detail because that is the order the question arrives in.
      */}
      {shortfall !== null && !coverDismissed ? (
        <ActionBalloon
          tone="fail"
          heading="The debt is larger than this cash flow supports"
          actions={[
            {
              label: `Size the debt to ${shortfall.supported.toFixed(1)}%`,
              detail: `the most this cash flow carries at a ${shortfall.covenant.toFixed(2)}× covenant`,
              onClick: () => patch('finance', 'gearingPct', shortfall.supported),
            },
            /**
             * Offered only when what the structure achieves is a covenant somebody
             * could write. Below 1.00x the cash flow does not cover the service at
             * all, and "judge it against what it achieves" would be offering to
             * relabel an unfundable structure as a compliant one.
             */
            ...(shortfall.achievable !== null
              ? [
                  {
                    label: `Set the covenant to ${shortfall.achievable.toFixed(2)}×`,
                    detail: 'keep the gearing and judge it against what it achieves',
                    onClick: () => patch('finance', 'dscrCovenant', shortfall.achievable as number),
                  },
                ]
              : []),
          ]}
          onDismiss={() => setCoverDismissed(true)}
        >
          <p>
            At <b>{shortfall.current.toFixed(0)}% gearing</b> the minimum stabilised cover is{' '}
            <b>{shortfall.cover.toFixed(2)}×</b> against a{' '}
            <b>{shortfall.covenant.toFixed(2)}×</b> covenant. A lender sizes the debt to the
            cover ratio rather than agreeing a gearing and hoping, so on these terms the facility
            would be written at about <b>{shortfall.supported.toFixed(1)}%</b> — not{' '}
            {shortfall.current.toFixed(0)}%.
          </p>
          {shortfall.achievable !== null ? (
            <p>
              Both routes out are legitimate and they are not the same decision. Taking debt out
              changes the structure and the equity return with it; moving the covenant changes the
              policy the structure is judged against, which is a conversation with the lender rather
              than a change to the model. Neither is the model&apos;s to choose.
            </p>
          ) : (
            <p>
              There is only one route out here. Moving the covenant is not offered, because what this
              structure achieves — <b>{shortfall.cover.toFixed(2)}×</b> — is below{' '}
              {MIN_DEFENSIBLE_DSCR_COVENANT.toFixed(2)}×, and a covenant under one is not a
              covenant: it says the asset cannot pay its own debt service out of operations. The debt
              has to come down.
            </p>
          )}
        </ActionBalloon>
      ) : null}

      {/* ------------------------------------------------------ the criteria */}
      {ORDER.map((group) => {
        const rows = position.criteria.filter((x) => x.group === group);
        if (rows.length === 0) return null;
        return (
          <section className="formSection" key={group}>
            <h2>{GROUP_LABEL[group]}</h2>
            <div className="gridScroll">
              <table className="deliveryTable criteriaTable">
                <thead>
                  <tr>
                    <th>Criterion</th>
                    <th>Value</th>
                    <th>Threshold</th>
                    <th>Test</th>
                    <th>Basis</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((x) => (
                    <Fragment key={x.id}>
                      <tr className={`is-${x.status.replace('/', '')}`}>
                        <td>
                          <b>{x.label}</b>
                          <small>{x.detail}</small>
                          {/*
                            Offered only on a breach. A marginal criterion clears, and a
                            passing one has nothing to resolve — putting the trigger on
                            either would turn it into furniture.
                          */}
                          {x.status === 'fail' ? (
                            <button
                              type="button"
                              className="resolutionTrigger"
                              aria-expanded={helpFor === x.id}
                              onClick={() => setHelpFor(helpFor === x.id ? null : x.id)}
                            >
                              {helpFor === x.id ? 'Hide the steps' : 'How to resolve this'}
                            </button>
                          ) : null}
                        </td>
                        <td className="criteriaValue">{show(x.value, x.unit)}</td>
                        <td>{threshold(x)}</td>
                        <td>
                          <span className={`criteriaBadge is-${x.status.replace('/', '')}`}>
                            {STATUS_LABEL[x.status]}
                          </span>
                        </td>
                        <td className="criteriaBasis">{x.basis}</td>
                      </tr>
                      {helpFor === x.id ? (
                        <tr className="resolutionRow">
                          <td colSpan={5}>
                            <ResolutionBalloon
                              label={x.label}
                              resolution={resolveCriterion(x, inputs, results)}
                              onApply={(step: ResolutionStep) => {
                                if (!step.apply) return;
                                onApplyAxis(step.apply.axis, step.apply.value);
                                // Closed on apply: the condition it described is gone, and a
                                // prompt that outlives its own resolution teaches people to
                                // ignore prompts.
                                setHelpFor(null);
                              }}
                              onClose={() => setHelpFor(null)}
                            />
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        );
      })}

      {/* ------------------------------------------------- the cover profile */}
      {!position.ungeared ? (
        <section className="formSection">
          <h2>Cover through the debt life</h2>
          <p className="deliveryIntro">
            The series a lender is presented on. DSCR and ICR are struck on the year&apos;s own
            cash; LLCR and PLCR discount every remaining year at the {inputs.finance.interestRatePct}
            % debt rate and divide by the debt outstanding, so they answer whether the cash to come
            covers the money already lent.
          </p>
          <div className="gridScroll">
            <table className="deliveryTable">
              <thead>
                <tr>
                  <th>Year</th>
                  <th>CFADS</th>
                  <th>Debt outstanding</th>
                  <th>DSCR</th>
                  <th>ICR</th>
                  <th>LLCR</th>
                  <th>PLCR</th>
                </tr>
              </thead>
              <tbody>
                {position.cover
                  .filter((y) => y.debtBalance > 0 || y.dscr !== null)
                  .map((y) => (
                    <tr
                      key={y.year}
                      className={
                        y.dscr !== null && y.dscr < inputs.finance.dscrCovenant ? 'is-late' : undefined
                      }
                    >
                      <td>{y.year}</td>
                      <td>{usd(y.cfads)}</td>
                      <td>{usd(y.debtBalance)}</td>
                      <td>{show(y.dscr, 'x')}</td>
                      <td>{show(y.icr, 'x')}</td>
                      <td>{show(y.llcr, 'x')}</td>
                      <td>{show(y.plcr, 'x')}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {/* --------------------------------------------------- the thresholds */}
      <section className="formSection">
        <h2>Thresholds</h2>
        <p className="deliveryIntro">
          What the structure has to clear. None of these moves a cash flow — they decide only
          whether the figures above are acceptable, which is why the verdict changes when you move
          one and nothing else does. The DSCR covenant itself is a term of the facility and lives
          with the debt package on <em>06 Assumptions</em>.
        </p>
        <div className="assumptionColumns">
          <div className="assumptionGroup">
            <h3>Cover</h3>
            <AssumptionRow
              label="Lock-up DSCR"
              hint="Below this, cash is trapped"
              value={c.lockupDscr}
              unit="×"
              step={0.05}
              edit={editOn('criteria', 'lockupDscr')}
              info="A lock-up is not a default. Below this cover the facility stops distributions to equity and traps the cash until cover recovers, which is why it is set above the covenant rather than at it."
              onChange={(v) => patch('criteria', 'lockupDscr', v)}
            />
            <AssumptionRow
              label="Minimum ICR"
              hint="Cash over interest alone"
              value={c.minIcr}
              unit="×"
              step={0.1}
              edit={editOn('criteria', 'minIcr')}
              info="Interest cover asks whether the coupon is affordable before any principal is repaid, so it always reads higher than DSCR on the same case. It is the test that bites on an interest-only or a bullet structure."
              onChange={(v) => patch('criteria', 'minIcr', v)}
            />
            <AssumptionRow
              label="Minimum LLCR"
              hint="PV of cash to maturity / debt"
              value={c.minLlcr}
              unit="×"
              step={0.05}
              edit={editOn('criteria', 'minLlcr')}
              info="Loan life cover takes every year of cash still to come before the facility matures, discounts it at the debt rate, adds the reserve, and divides by what is outstanding. Unlike DSCR it is forward-looking, so one bad year does not sink it and a structurally short case cannot hide behind one good one."
              onChange={(v) => patch('criteria', 'minLlcr', v)}
            />
            <AssumptionRow
              label="Minimum PLCR"
              hint="PV of cash to project end / debt"
              value={c.minPlcr}
              unit="×"
              step={0.05}
              edit={editOn('criteria', 'minPlcr')}
              info="The same ratio measured to the end of the project rather than the end of the loan. It is never below LLCR, and the gap between the two is the tail — the years of cash the lender is not lending against and would be repaid out of if the base case slipped."
              onChange={(v) => patch('criteria', 'minPlcr', v)}
            />
          </div>

          <div className="assumptionGroup">
            <h3>Leverage and structure</h3>
            <AssumptionRow
              label="Maximum gearing"
              hint="Debt over funded cost"
              value={c.maxGearingPct}
              unit="%"
              step={1}
              edit={editOn('criteria', 'maxGearingPct')}
              info="Measured on funded cost as drawn, so capitalised interest and the arrangement fee are inside it. That is usually a point or two above the gearing that was entered, and it is the number a lender sizes to."
              onChange={(v) => patch('criteria', 'maxGearingPct', v)}
            />
            <AssumptionRow
              label="Maximum debt / EBITDA"
              hint="Peak debt over stabilised earnings"
              value={c.maxDebtToEbitda}
              unit="×"
              step={0.25}
              edit={editOn('criteria', 'maxDebtToEbitda')}
              onChange={(v) => patch('criteria', 'maxDebtToEbitda', v)}
            />
            <AssumptionRow
              label="Minimum reserve tail"
              hint="Project life after the debt"
              value={c.minReserveTailYears}
              unit="years"
              step={0.5}
              edit={editOn('criteria', 'minReserveTailYears')}
              info="The years the asset keeps earning once the facility has amortised out. A lender with no tail is repaid only if the base case holds; a lender with one has somewhere to go if it does not."
              onChange={(v) => patch('criteria', 'minReserveTailYears', v)}
            />
            <AssumptionRow
              label="Maximum average debt life"
              hint="Principal-weighted years outstanding"
              value={c.maxWeightedAverageLifeYears}
              unit="years"
              step={0.5}
              edit={editOn('criteria', 'maxWeightedAverageLifeYears')}
              info="How long the money is really out, which a bullet and an amortiser of the same tenor answer very differently. It is what a margin is actually priced against."
              onChange={(v) => patch('criteria', 'maxWeightedAverageLifeYears', v)}
            />
          </div>

          <div className="assumptionGroup">
            <h3>Return</h3>
            <AssumptionRow
              label="Minimum equity IRR"
              hint="Levered, with terminal value"
              value={c.minEquityIrrPct}
              unit="%"
              step={0.5}
              edit={editOn('criteria', 'minEquityIrrPct')}
              onChange={(v) => patch('criteria', 'minEquityIrrPct', v)}
            />
            <AssumptionRow
              label="Minimum development yield"
              hint="Stabilised EBITDA over funded cost"
              value={c.minDevelopmentYieldPct}
              unit="%"
              step={0.25}
              edit={editOn('criteria', 'minDevelopmentYieldPct')}
              info="The spread of this over the debt rate is the margin the structure earns. A development yield below the cost of debt is a case that borrows to lose money, however well the exit multiple dresses it up."
              onChange={(v) => patch('criteria', 'minDevelopmentYieldPct', v)}
            />
          </div>
        </div>
      </section>

      <div className="actionBar">
        <div>
          <span>Weighted average debt life</span>
          <b>
            {position.weightedAverageLifeYears === null
              ? 'n/a'
              : `${position.weightedAverageLifeYears.toFixed(1)} years`}
          </b>
        </div>
        <div>
          <span>Gearing achieved</span>
          <b>{position.gearingAchievedPct.toFixed(1)}%</b>
        </div>
        <div>
          <span>
            Loan life cover at close
            <InfoHint label="LLCR at close">
              The first year the facility is outstanding, which is the one quoted in a term sheet.
            </InfoHint>
          </span>
          <b>{show(position.llcrAtClose, 'x')}</b>
        </div>
      </div>
    </>
  );
}
