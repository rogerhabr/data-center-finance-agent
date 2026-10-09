import { FormSection, SelectField } from '../components/fields';
import { BOQ_DISCIPLINE_LABELS, type BoqDiscipline } from '../boq/taxonomy';
import type { BoqLine } from '../boq/engine';
import type { ModelInputs, ModelResults } from '../engine/types';
import { usd } from '../format';
import { stageRef } from '../state';
import type { Patch } from './types';

interface Props {
  inputs: ModelInputs;
  results: ModelResults;
  patch: Patch;
  /** Set a rate, a manual quantity or an override on one line. */
  patchBoqLine: (id: string, change: { rate?: number | null; manualQuantity?: number | null; quantityOverride?: number | null }) => void;
}

const UNIT_LABEL: Record<string, string> = {
  lot: 'lot',
  nos: 'no.',
  MW: 'MW',
  MVA: 'MVA',
  ton: 'ton',
  kW: 'kW',
  sqm: 'm²',
  rack: 'rack',
  m: 'm',
  pct: '%',
};

/** Quantities are shown to the precision the unit deserves, not to six decimals. */
const qty = (value: number | null, unit: string): string => {
  if (value === null) return '—';
  if (unit === 'nos' || unit === 'rack') return Math.round(value).toLocaleString();
  if (unit === 'lot') return value === 1 ? '1' : value.toLocaleString();
  return value >= 100 ? Math.round(value).toLocaleString() : value.toFixed(2);
};

/**
 * The bill of quantities.
 *
 * Its own stage, and not a tab inside the cost basis, because the two are different
 * instruments for different moments and both stay available. A rate per MW is the honest
 * instrument before there are drawings to measure; a bill is the instrument once the
 * packages are real. Putting the bill inside the cost rubric would have implied it
 * replaces the rates, and it does not — a case chooses, on 03.
 *
 * Nothing here is priced on anybody's behalf. Every rate starts empty, an empty rate
 * makes its line unpriced rather than free, and a discipline with an unpriced line reports
 * its total as unknown. The bill cannot drive the cost until every line carries a rate,
 * because a part-priced bill divided by the load reads exactly like a cost per MW and
 * understates it by whatever is missing.
 */
export function BoqStage({ inputs, results, patch, patchBoqLine }: Props) {
  const bill = results.boq;
  const onBoq = inputs.cost.costBasis === 'boq';

  const row = (line: BoqLine) => {
    const derived = line.quantityBasis === 'derived';
    return (
      <tr key={line.id} className={line.rate === null ? 'boqUnpriced' : undefined}>
        <td>
          {line.description}
          {line.note ? <small className="fieldNote">{line.note}</small> : null}
        </td>
        <td>{UNIT_LABEL[line.unit] ?? line.unit}</td>
        <td className="boqQty">
          {/*
            A derived quantity is shown, not editable in place: it is settled on
            02 Architecture and typing it again here would make two copies of one
            quantity, free to disagree with the plant the model says is being built.
          */}
          {derived || line.quantityBasis === 'overridden' ? (
            <span title={derived ? 'From 02 Architecture' : 'Overridden'}>
              {qty(line.quantity, line.unit)}
              <small>{derived ? 'derived' : 'overridden'}</small>
            </span>
          ) : (
            <input
              type="number"
              min={0}
              value={line.quantity ?? ''}
              placeholder="—"
              onChange={(e) =>
                patchBoqLine(line.id, {
                  manualQuantity: e.target.value === '' ? null : Number(e.target.value),
                })
              }
            />
          )}
        </td>
        <td className="boqRate">
          <input
            type="number"
            min={0}
            value={line.rate ?? ''}
            placeholder="unpriced"
            onChange={(e) =>
              patchBoqLine(line.id, { rate: e.target.value === '' ? null : Number(e.target.value) })
            }
          />
        </td>
        <td className="boqTotal">{line.total === null ? <span className="fieldNote">unpriced</span> : usd(line.total)}</td>
      </tr>
    );
  };

  const section = (discipline: BoqDiscipline) => {
    const lines = bill.lines.filter((l) => l.discipline === discipline);
    const total = bill.disciplines.find((d) => d.discipline === discipline);
    if (!total) return null;
    return (
      <FormSection key={discipline} title={BOQ_DISCIPLINE_LABELS[discipline]}>
        <div className="gridScroll">
          <table className="boqTable">
            <thead>
              <tr>
                <th>Item</th>
                <th>Unit</th>
                <th>Quantity</th>
                <th>Rate</th>
                <th>Amount</th>
              </tr>
            </thead>
            <tbody>{lines.map(row)}</tbody>
            <tfoot>
              <tr>
                <th colSpan={4}>
                  {total.complete
                    ? `${BOQ_DISCIPLINE_LABELS[discipline]} — all ${total.lines} lines priced`
                    : `${BOQ_DISCIPLINE_LABELS[discipline]} — ${total.priced} of ${total.lines} lines priced`}
                </th>
                <th>
                  {total.pricedTotal === null ? (
                    <span className="fieldNote">unpriced</span>
                  ) : (
                    <>
                      {usd(total.pricedTotal)}
                      {total.complete ? null : <small className="fieldNote">priced lines only</small>}
                    </>
                  )}
                </th>
              </tr>
            </tfoot>
          </table>
        </div>
      </FormSection>
    );
  };

  return (
    <>
      <FormSection title="What this bill is for">
        <div className="engField loopImplied">
          <span>Pricing progress</span>
          <div>
            <b>
              {bill.pricedCount} / {bill.lineCount}
            </b>{' '}
            <span>lines priced</span>
          </div>
          <span className="fieldNote">
            {bill.pricedCount === 0
              ? `Nothing is priced yet, which is the state this bill ships in — the line items come from priced bills for real projects, the rates do not. Quantities marked "derived" come from ${stageRef('architecture')} and are not typed here.`
              : bill.complete
                ? `Every line is priced. The bill implies ${bill.impliedUsdPerMw === null ? 'n/a' : `${usd(bill.impliedUsdPerMw)}/MW`} of direct cost, and ${onBoq ? 'it is driving the case.' : `the case is still on its rates per MW — switch the cost basis on ${stageRef('cost')} to use it.`}`
                : `${bill.lineCount - bill.pricedCount} lines carry no rate. An unpriced line is unpriced, not free, so the bill cannot drive the cost yet: a part-priced bill over the load understates the cost per MW by exactly what is missing.`}
          </span>
        </div>
        <SelectField<string>
          label="Direct cost comes from"
          value={inputs.cost.costBasis}
          options={[
            { value: 'rates', label: 'Rates per MW (03 Cost basis)' },
            { value: 'boq', label: 'This bill of quantities' },
          ]}
          note={
            inputs.cost.costBasis === 'rates'
              ? 'The four rates per MW. Always available, and the right instrument before there are drawings to measure — a benchmark is more honest than a bill of forty guessed rates.'
              : bill.complete
                ? 'The bill. Soft cost and contingency from 03 are not added on top, because the bill carries preliminaries, project management, design fees, insurance, commissioning and its own contingency.'
                : 'Set to the bill, but the bill is incomplete, so the case is priced on its rates per MW meanwhile. Review reports this rather than letting it pass quietly.'
          }
          onChange={(value) => patch('cost', 'costBasis', value as 'rates' | 'boq')}
        />
      </FormSection>
      {(['electrical', 'mechanical', 'systems', 'indirect'] as BoqDiscipline[]).map(section)}
    </>
  );
}
