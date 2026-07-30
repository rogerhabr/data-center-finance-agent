import type { DealAnalysis } from '../deals/types';
import type { ModelInputs } from '../engine/types';

interface Props {
  deals: readonly DealAnalysis[];
  attachedDealId: string | null;
  onLoad: (deal: DealAnalysis, inputs: ModelInputs) => void;
  onDetach: () => void;
}

/**
 * Loads a costed deal variant into the model and attaches its analysis to the
 * export. Renders nothing when no deal files are present, which is the case in
 * any clone of the repository — see src/deals/private/README.md.
 */
export function DealPicker({ deals, attachedDealId, onLoad, onDetach }: Props) {
  if (deals.length === 0) return null;
  const attached = deals.find((deal) => deal.id === attachedDealId);

  return (
    <section className="formSection dealSection">
      <h2>Attached deal analysis</h2>
      <div className="dealBody">
        {attached ? (
          <p className="dealMarking">{attached.classification}</p>
        ) : (
          <p className="fieldNote">
            Load a costed case to populate every assumption from a proposal, and to carry that
            proposal&rsquo;s own figures onto an extra sheet in the exported workbook.
          </p>
        )}

        {deals.map((deal) => (
          <div key={deal.id} className="dealRow">
            <div>
              <b>{deal.label}</b>
              <small>{deal.source}</small>
            </div>
            <div className="dealVariants">
              {deal.variants.map((variant) => (
                <button
                  key={variant.id}
                  type="button"
                  className="outlineButton"
                  onClick={() => onLoad(deal, variant.inputs)}
                >
                  Load {variant.label}
                </button>
              ))}
            </div>
          </div>
        ))}

        {attached ? (
          <div className="dealAttached">
            <span>
              <b>{attached.label}</b> will be written to a <b>Deal Analysis</b> sheet in the export,
              with the source figures, this model&rsquo;s answer for the same case, and the
              methodology differences between them.
            </span>
            <button type="button" className="outlineButton" onClick={onDetach}>
              Detach
            </button>
          </div>
        ) : null}
      </div>
    </section>
  );
}
