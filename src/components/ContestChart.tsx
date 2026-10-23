import { useId, useState } from 'react';
import { formatContestValue, type Contest } from '../agents/contest.js';

/**
 * Where the disciplines disagree.
 *
 * **The form.** One row per contested quantity, two marks per row: what the case
 * is built on, and what the challenging discipline computes instead. That is a
 * dumbbell, which is the form for "two positions on one quantity" — the reader's
 * job here is to judge a distance, and a distance is what a dumbbell draws.
 *
 * **Why each row has its own scale.** The quantities are in different units — a
 * PUE, a megavolt-ampere, a month, a dollar. There is no honest shared axis
 * across them, and inventing one by normalising to a percentage would make a
 * 5% PUE gap and a 5% cost gap look like the same argument when one is worth
 * $322k a year and the other $7.9M. Each row is therefore its own small
 * multiple, labelled at both ends with its own real number, and the magnitudes
 * are compared in the one place they genuinely share a unit: the money column.
 *
 * **Why the marks are not coloured by severity.** Severity is a status, and a
 * status ships as a chip with a word in it, never as colour alone. Putting it in
 * the mark would also have spent the only free channel on something the row
 * already says, and the two status hues this palette has for it — amber and
 * coral — fail the colourblind separation check against each other at the sizes
 * used here. The marks instead use the emphasis form: the incumbent position in
 * the de-emphasis grey, the challenge in the accent. The challenge is the news.
 */

interface Props {
  contests: Contest[];
  /** Shown instead of the chart when the case has nothing to argue about yet. */
  pending?: boolean;
}

const SEVERITY_LABEL: Record<Contest['severity'], string> = {
  material: 'Material',
  watch: 'Worth asking',
  aligned: 'Agreed',
};

function money(v: number): string {
  if (!Number.isFinite(v)) return 'n/a';
  const abs = Math.abs(v);
  const sign = v < 0 ? '−' : '';
  if (abs >= 1e9) return `${sign}$${(abs / 1e9).toFixed(2)}bn`;
  if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(1)}M`;
  if (abs >= 1e3) return `${sign}$${Math.round(abs / 1e3).toLocaleString('en-US')}k`;
  return `${sign}$${Math.round(abs)}`;
}

const DISCIPLINE_LABEL: Record<string, string> = {
  electrical: 'Electrical',
  mechanical: 'Mechanical',
  financial: 'Private equity',
  pmo: 'Delivery',
  procurement: 'Procurement',
};

/** Track geometry, in the row's own local units. */
const TRACK_W = 100;
const PAD_PCT = 18;

/**
 * Where the two marks sit on a row's local track.
 *
 * The domain is the two values with a margin, so neither mark lands on the edge
 * of the track and a reader can tell a dot from a clipped end.
 */
function positions(contest: Contest): { held: number; challenged: number } {
  const lo = Math.min(contest.held.value, contest.challenged.value);
  const hi = Math.max(contest.held.value, contest.challenged.value);
  const span = hi - lo;
  if (!(span > 0)) return { held: 50, challenged: 50 };
  const place = (v: number) => PAD_PCT + ((v - lo) / span) * (TRACK_W - 2 * PAD_PCT);
  return { held: place(contest.held.value), challenged: place(contest.challenged.value) };
}

export function ContestChart({ contests, pending = false }: Props) {
  const live = contests.filter((c) => c.severity !== 'aligned');
  const [showTable, setShowTable] = useState(false);
  const titleId = useId();

  if (pending) {
    return (
      <section className="contestPanel is-empty" aria-labelledby={titleId}>
        <h2 id={titleId}>Where the disciplines disagree</h2>
        <p>
          Nothing to argue about yet. Enter a load, a design PUE and a cost basis, and every
          quantity two specialists both have a number for is held against the other&apos;s.
        </p>
      </section>
    );
  }

  if (live.length === 0) {
    return (
      <section className="contestPanel is-empty" aria-labelledby={titleId}>
        <h2 id={titleId}>Where the disciplines disagree</h2>
        <p>
          {contests.length === 0
            ? 'No quantity in this case is held by two disciplines with different numbers. Import a programme or a bill of quantities and the delivery disciplines get something to argue with.'
            : `All ${contests.length} contested ${contests.length === 1 ? 'quantity reconciles' : 'quantities reconcile'} to within 1%. The disciplines agree.`}
        </p>
      </section>
    );
  }

  // The money column is the one axis every row genuinely shares.
  const worst = Math.max(...live.map((c) => Math.abs(c.consequenceUsd ?? 0)), 1);

  return (
    <section className="contestPanel" aria-labelledby={titleId}>
      <header>
        <div>
          <span>THE ARGUMENT</span>
          <h2 id={titleId}>
            Where the disciplines disagree · {live.length}{' '}
            {live.length === 1 ? 'quantity' : 'quantities'}
          </h2>
        </div>
        {/* A table twin, because a chart is never the only way to read a value. */}
        <button type="button" className="outlineButton" onClick={() => setShowTable((v) => !v)}>
          {showTable ? 'Show the chart' : 'Show as a table'}
        </button>
      </header>

      {/* Two marks means a legend, always. Identity is never colour alone: each
          mark is named here and direct-labelled on its own row. */}
      <div className="contestLegend">
        <span className="is-held">
          <i aria-hidden="true" /> What the case is built on
        </span>
        <span className="is-challenged">
          <i aria-hidden="true" /> What the other discipline computes
        </span>
        <em>Each row is on its own scale — the units differ. The money column is shared.</em>
      </div>

      {showTable ? (
        <table className="contestTable">
          <thead>
            <tr>
              <th scope="col">Quantity</th>
              <th scope="col">Held by</th>
              <th scope="col">Held</th>
              <th scope="col">Challenged by</th>
              <th scope="col">Computed</th>
              <th scope="col">Gap</th>
              <th scope="col">What it costs</th>
            </tr>
          </thead>
          <tbody>
            {live.map((c) => (
              <tr key={c.id}>
                <th scope="row">{c.quantity}</th>
                <td>{DISCIPLINE_LABEL[c.held.discipline]}</td>
                <td className="num">{formatContestValue(c.held.value, c.unit)}</td>
                <td>{DISCIPLINE_LABEL[c.challenged.discipline]}</td>
                <td className="num">{formatContestValue(c.challenged.value, c.unit)}</td>
                <td className="num">
                  {formatContestValue(c.gap, c.unit)}
                  {c.gapPct === null ? '' : ` (${c.gapPct.toFixed(1)}%)`}
                </td>
                <td className="num">
                  {c.consequenceUsd === null
                    ? 'not priced'
                    : `${money(c.consequenceUsd)}${c.consequenceBasis === 'per year' ? '/yr' : ''}`}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <ol className="contestRows">
          {live.map((c) => {
            const p = positions(c);
            const lo = Math.min(p.held, p.challenged);
            const hi = Math.max(p.held, p.challenged);
            const cost = Math.abs(c.consequenceUsd ?? 0);
            return (
              <li key={c.id} className={`contestRow is-${c.severity}${c.derivedFrom ? ' is-derived' : ''}`}>
                <div className="contestRowHead">
                  <b>
                    {c.derivedFrom ? <i className="contestDerived" aria-hidden="true" /> : null}
                    {c.quantity}
                  </b>
                  {/* Status as a word, not a colour. */}
                  <span className={`contestChip is-${c.severity}`}>{SEVERITY_LABEL[c.severity]}</span>
                </div>

                <div className="contestTrack">
                  <div className="contestAxis" aria-hidden="true" />
                  <div
                    className="contestGap"
                    style={{ left: `${lo}%`, width: `${hi - lo}%` }}
                    aria-hidden="true"
                  />
                  <span
                    className="contestMark is-held"
                    style={{ left: `${p.held}%` }}
                    title={`${DISCIPLINE_LABEL[c.held.discipline]} holds ${formatContestValue(c.held.value, c.unit)} — ${c.held.basis}`}
                  >
                    <em>{formatContestValue(c.held.value, c.unit)}</em>
                    <small>{DISCIPLINE_LABEL[c.held.discipline]}</small>
                  </span>
                  <span
                    className="contestMark is-challenged"
                    style={{ left: `${p.challenged}%` }}
                    title={`${DISCIPLINE_LABEL[c.challenged.discipline]} computes ${formatContestValue(c.challenged.value, c.unit)} — ${c.challenged.basis}`}
                  >
                    <em>{formatContestValue(c.challenged.value, c.unit)}</em>
                    <small>{DISCIPLINE_LABEL[c.challenged.discipline]}</small>
                  </span>
                </div>

                <div className="contestCost">
                  <span>WHAT THE GAP COSTS</span>
                  {/* No bar when there is nothing to plot. A 2px stub beside
                      "not priced" reads as a very small cost, which is the one
                      thing the row is saying it cannot tell you. */}
                  {c.consequenceUsd === null ? null : (
                    <div className="contestCostBar" aria-hidden="true">
                      <i style={{ width: `${(cost / worst) * 100}%` }} />
                    </div>
                  )}
                  <b className={c.consequenceUsd === null ? 'is-unpriced' : undefined}>
                    {c.consequenceUsd === null ? 'not priced' : money(c.consequenceUsd)}
                    {c.consequenceBasis === 'per year' && c.consequenceUsd !== null ? (
                      <small> a year</small>
                    ) : null}
                  </b>
                </div>

                <p className="contestSoWhat">{c.soWhat}</p>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
