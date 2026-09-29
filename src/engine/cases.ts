import { defaultInputs } from './defaults';
import { withSizedDebt } from './debtSizing';
import type { ModelInputs } from './types';

/**
 * Cases that ship with the model.
 *
 * A new model starts empty, which is right for someone with a brief in front of
 * them and wrong for someone who wants to see the engine run. A starter case is
 * a real configuration — a site, a load, a cooling split — carrying the standing
 * cost basis for its region, so it opens as something to argue with rather than
 * a page of zeros.
 *
 * What a starter case is not: a source of truth. Everything past the four or five
 * figures that define it comes from the regional defaults, which are benchmark
 * rates per MW, not a priced position. The panel says so on every one of them,
 * and it is right to.
 */

export interface StarterCase {
  id: string;
  name: string;
  /** One line, shown on the landing. What the case is, not how it performs. */
  summary: string;
  /**
   * Built on call rather than held as a constant, because the contract start
   * date defaults to the first of next January — a case frozen at module load
   * would carry whichever January was next when the tab was opened.
   */
  build: () => ModelInputs;
}

/**
 * Kuwait, 6.5 MW, 80% direct-to-chip liquid.
 *
 * The load split is the specification: 5.2 MW on liquid racks and 1.3 MW on air
 * for network, storage and management. Everything else is the Kuwait City
 * regional basis — including a 48°C design dry-bulb, which is the figure that
 * makes this a different case from the same hall in Dublin.
 *
 * **Why one phase.** `defaultInputs` opens on four phases nine months apart,
 * which is the shape of the 50 MW case it was written for. At 6.5 MW that means
 * four 1.6 MW phases and a final COD 49 months after closing — not a programme
 * anybody would run for a single hall. One phase, 22 months, is the honest
 * default here; it also brings capex per MW back inside the benchmark band,
 * because four phases charge four sets of phase-level indirects against the same
 * 6.5 MW.
 *
 * **The debt is sized, not assumed.** This comment used to say the case did not
 * service its debt — minimum DSCR near 0.7× — and that this was a real result at
 * this scale rather than a defect in the case. That was two things run together,
 * and only one of them was true.
 *
 * The cover was low because the debt had never been sized. The case carried the 65%
 * ceiling as though it were a funded position, and at 65% every one of the 21
 * regional bases breaches a 1.30× covenant, so the figure said nothing about Kuwait
 * or about 6.5 MW. Sized to its own covenant this case funds at 45.6% and clears at
 * 1.30×, which is what a lender would actually write.
 *
 * **What sizing does not fix.** The real result at this scale survives it: 6.5 MW
 * carries the land, the shell and the incoming HV of a site several times its size,
 * so on the standing $170/kW/month the case still does not create value, and the
 * financial agent still blocks it. That finding is now the only one on the case,
 * instead of being one of two with the louder of the pair self-inflicted.
 */
const kuwaitGoogliquid: StarterCase = {
  id: 'kuwait-googliquid',
  name: 'Kuwait GOOGLIQUID',
  summary: '6.5 MW · 80% direct-to-chip liquid, 20% air · Kuwait City',
  build: () => {
    const base = defaultInputs('kuwait-city');
    /*
     * Sized last, because cover depends on every other figure being in place.
     * Sizing the regional default and then dropping a 6.5 MW load into it would
     * size the debt for a case that does not exist.
     */
    return withSizedDebt({
      ...base,
      technical: {
        ...base.technical,
        projectName: 'Kuwait GOOGLIQUID',
        region: 'kuwait-city',
        // itLoadMw is derived from these two by withDerivedInputs; it is not
        // entered, and setting it here would be overwritten.
        dlcLoadKw: 5200,
        airLoadKw: 1300,
        phases: 1,
        phaseSpacingMonths: 0,
      },
    });
  },
};

export const STARTER_CASES: readonly StarterCase[] = [kuwaitGoogliquid];
