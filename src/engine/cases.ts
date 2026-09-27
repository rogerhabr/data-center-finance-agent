import { defaultInputs } from './defaults';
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
 * **What it does not fix.** On the standing $170/kW/month and the default
 * gearing this case does not service its debt — minimum DSCR lands near 0.7×.
 * That is a real result at this scale, not a defect in the case: 6.5 MW carries
 * the land, the shell and the incoming HV of a site several times its size. The
 * financial agent blocks it on exactly that, which is what it is for.
 */
const kuwaitGoogliquid: StarterCase = {
  id: 'kuwait-googliquid',
  name: 'Kuwait GOOGLIQUID',
  summary: '6.5 MW · 80% direct-to-chip liquid, 20% air · Kuwait City',
  build: () => {
    const base = defaultInputs('kuwait-city');
    return {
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
    };
  },
};

export const STARTER_CASES: readonly StarterCase[] = [kuwaitGoogliquid];
