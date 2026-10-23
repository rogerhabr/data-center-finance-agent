import { COOLING, ELECTRICAL_REDUNDANCY } from './reference.js';
import { nvidiaProvenance } from './nvidia/requirements.js';
import { scenarioProvenance } from './scenarios.js';
/**
 * Where every reference value came from.
 *
 * The model carries hundreds of constants and a reader has no way to tell which
 * were read off a published table and which were somebody's judgement. Until this
 * file existed the distinction lived in prose at the top of `reference.ts` — "Cost
 * index, land, and achievable colocation price are STRUCTURED ESTIMATES" — which
 * is honest but unenforceable and invisible on screen.
 *
 * So provenance is data now. Every reference field has an entry, `npm run
 * audit:provenance` fails on any that does not, and the benchmark chip beside the
 * field quotes the entry rather than the words "reference profile".
 *
 * **The three bases, and the rule about the third.** A value is `published` only
 * if the figure was actually read from the cited source. It is `derived` if it
 * falls out of published values or first-principles physics, and the derivation
 * is written down where the value lives. Anything else is `estimated`, and an
 * estimate must say so — a citation to a source nobody has opened is worse than
 * an admitted guess, because it looks unfalsifiable.
 *
 * `verified` therefore means something narrow: somebody has opened `url` and seen
 * this number. It is not a claim that the number is plausible. Most entries here
 * are `verified: false` with a `verifyAt` pointing at the source that settles
 * them, because the sandbox this was built in blocks nearly every publisher —
 * ashrae.org, ashrae-meteo.info, climate.onebuilding.org, energyplus.net, every
 * vendor, every cost consultancy. That is a network policy, not a judgement about
 * the sources, and the entries are written so the work is mechanical once it lifts.
 */

export type Basis =
  /** Read from the cited publication. The figure quoted is the figure used. */
  | 'published'
  /** Computed from published values or physics. The derivation is at the value. */
  | 'derived'
  /** Nobody's published number. Must be labelled everywhere it is shown. */
  | 'estimated';

export interface Provenance {
  /** Dotted path to the value, e.g. `regions.kuwait-city.climate.cooling04C`. */
  id: string;
  /** Human label for the quantity. */
  label: string;
  basis: Basis;
  /** The publication, named precisely enough to find the figure in it. */
  source: string;
  /** Where to read it. Omitted only when the source is not online. */
  url?: string;
  /**
   * How the number was obtained: which table, which row, what was done to it.
   * For `derived`, the arithmetic. For `estimated`, what the estimate rests on
   * and what would settle it.
   */
  method: string;
  /** Has somebody opened `url` and seen this number? */
  verified: boolean;
  /** ISO day of that check. Required when `verified` is true. */
  verifiedOn?: string;
  /** Where to go to settle an unverified or estimated value. */
  verifyAt?: string;
}

/**
 * Chiller performance, cooling loops and heat rejection.
 *
 * The COP curve is the one place in the model where a published rating point does
 * all the calibration work, which is deliberate: it means a reviewer can check the
 * anchor in the AHRI directory and then check the physics by hand.
 */
const THERMAL: Provenance[] = [
  {
    id: 'reference.DLC_PUE_OVERHEAD_RATIO',
    label: 'Share of air-cooled PUE overhead a full cold-plate hall keeps',
    basis: 'estimated',
    source:
      'Uptime Institute Global Data Center Survey 2025 population average PUE 1.54, cited ' +
      'secondarily; published direct-to-chip PUE range 1.10-1.20 from vendor and ' +
      'practitioner material. Read 2026-10-19.',
    method:
      'Overhead, not PUE, is what a liquid hall removes, so the ratio is taken on the part ' +
      'above 1: (1.15 - 1) / (1.54 - 1) = 0.278, with 1.15 the midpoint of the published ' +
      'DLC range. Interpolated on the deployed liquid heat share in `pueBandFor`. ' +
      'Checkable by hand and stated in reference.ts. The weaker anchor is the DLC figure: ' +
      'no site-level metered annual PUE for a liquid-cooled facility was found in any ' +
      'climate, and none at all for the Gulf, so it rests on vendor and secondary ranges. ' +
      'Settle both against the Uptime survey itself and an operator disclosure for a ' +
      'liquid-cooled site.',
    verified: false,
    verifyAt: 'Uptime Institute Global Data Center Survey (annual PUE distribution); operator sustainability disclosure for a DLC site',
  },
  {
    id: 'reference.AIR_COOLING_DESIGN.fanWallUnitKw',
    label: 'Data hall fan wall unit sensible duty',
    basis: 'estimated',
    source: 'Vendor fan wall ranges (Stulz, Vertiv, Munters, Airedale) — not read off a selection',
    method:
      '250 kW sensible for one data hall fan wall unit. Fan wall units in halls of this ' +
      'scale run broadly in the low hundreds of kW sensible and 250 sits inside that, but ' +
      'it has not been read off a selection for a named unit, which is what would make it ' +
      'published. It sets the fan wall count directly, so it is an input the user can ' +
      'move. Settle it from a vendor selection at the hall own supply and return air ' +
      'temperatures, because the sensible duty of a given unit moves with them.',
    verified: false,
    verifyAt: 'A vendor fan wall selection at the project air-side design conditions.',
  },
  {
    id: 'reference.AIR_COOLING_DESIGN.electricalRoomCrahKw',
    label: 'Electrical room CRAH sensible duty',
    basis: 'estimated',
    source: 'Vendor downflow CRAH ranges — not read off a selection',
    method:
      '60 kW sensible for one electrical room CRAH. UPS and switchgear rooms are cooled ' +
      'by far smaller units than a data hall, and 60 kW is an ordinary downflow CRAH. ' +
      'Settle it from a vendor selection at the electrical room design condition, which ' +
      'is a warmer and drier room than a data hall and so a different duty for the same ' +
      'unit.',
    verified: false,
    verifyAt: 'A vendor CRAH selection at the electrical room design condition.',
  },
  {
    id: 'reference.AIR_COOLING_DESIGN.upsEfficiencyPct',
    label: 'UPS conversion efficiency at the design load',
    basis: 'estimated',
    source: 'UPS vendor efficiency curves (Vertiv, Schneider, ABB, Eaton) — not read off one',
    method:
      '96% for a modern double-conversion UPS in the load band a data centre runs at. It ' +
      'drives the UPS room heat as IT x (1/efficiency - 1), the loss as a share of ' +
      'throughput rather than of input — the other form understates the heat by a factor ' +
      'of the efficiency itself. Deliberately not 95 or 97, either of which would read as ' +
      'a round choice. Settle it from the vendor efficiency curve at the actual design ' +
      'load factor: the figure moves several points between 25% and 75% loading, and a ' +
      'nameplate efficiency quoted at full load flatters the room cooling.',
    verified: false,
    verifyAt: 'The UPS vendor efficiency curve, read at the project design load factor.',
  },
  {
    id: 'reference.AIR_COOLING_DESIGN.switchgearLossPct',
    label: 'Transformer, switchgear and distribution loss',
    basis: 'estimated',
    source: 'None read. A transformer schedule is what carries the real figure.',
    method:
      '1.2% of facility load across the medium- and low-voltage transformers, the ' +
      'switchgear and the distribution between them. Struck on the facility load rather ' +
      'than the IT load because the switchgear carries everything the site draws, the ' +
      'mechanical plant included. Settle it from the transformer schedule: cast resin and ' +
      'oil-filled units publish no-load and load losses, which with the actual loading ' +
      'gives a derived figure rather than an allowance.',
    verified: false,
    verifyAt: 'The project transformer schedule, with no-load and load losses at the design loading.',
  },
  {
    id: 'coolingDelivery.DEFAULT_MECHANICAL_DELIVERY_SHARE_PCT',
    label: 'Default delivery share of the mechanical plant package',
    basis: 'estimated',
    source:
      'None. Searched for and not found — see the method, which records what was ' +
      'attempted rather than implying a source that does not exist.',
    method:
      '45% of the mechanical rate taken as cooling delivery — CDUs, CRAHs, secondary ' +
      'pumps and in-hall pipework — with the balance as heat rejection and the primary ' +
      'side. Only the delivery share scales with a cooling capacity overlap, because ' +
      'rejection is struck on the IT load however the delivery is split. It is now the ' +
      'DEFAULT for cost.mechanicalDeliverySharePct, which a project fills in from its ' +
      'own bill of quantities, rather than a constant the model applies regardless: the ' +
      'real split is a property of the scheme, since an air-heavy hall on packaged DX ' +
      'has almost no primary side and a liquid-heavy hall on a central plant and towers ' +
      'has a great deal, so one global figure would be wrong in a different direction ' +
      'on each. ' +
      'Sourcing was attempted and failed. A mechanical BOQ or cost plan with the ' +
      'delivery and rejection packages separately priced could not be reached, and ' +
      'neither could the per-unit costs from which the split could have been derived: ' +
      'what is publicly indexed is vendor marketing and cost blogs disagreeing by more ' +
      'than an order of magnitude, with CDU prices spanning roughly $24 to $350/kW and ' +
      'installed chilled-water plant from $300 to $1,800/ton, which this repository ' +
      'does not accept as a citation. Every host that might carry a real one is refused ' +
      'by the sandbox egress policy — Turner & Townsend, RLB, Linesight, Arcadis, ' +
      'ASHRAE, Schneider Electric, LBNL, NREL, OSTI, NIST, WBDG and the public tender ' +
      'portals all fail to resolve — and this session cannot use GitHub code search, so ' +
      'the mirror route is closed as well. The figure is the midpoint of the band that ' +
      'practitioner material clusters in, kept for its one defensible property: at an ' +
      'overlap of zero it has no effect at all, so no case that leaves the capacity ' +
      'feature alone can be moved by it.',
    verified: false,
    verifyAt:
      "The project's own mechanical BOQ or cost plan, with the CDU/CRAH/secondary " +
      'pumping package priced separately from the chiller-plant and primary package — ' +
      'which is where the real number exists, and is why this is an input. Failing ' +
      "that, Turner & Townsend's International Construction Market Survey or an " +
      'RLB/Linesight data centre cost report at line-item level, both unreachable from ' +
      'this sandbox: ask for network access to be widened to those hosts.',
  },
  {
    id: 'thermal.CHILLER_COP_AT_AHRI',
    label: 'Air-cooled chiller COP at the AHRI rating point',
    basis: 'estimated',
    source: 'AHRI 550/590 certified ratings; AHRI Directory of Certified Product Performance',
    url: 'https://www.ahridirectory.org/',
    method:
      'COP 3.0 full-load at the AHRI 550/590 air-cooled rating condition (7°C leaving ' +
      'chilled water, 35°C entering condenser air). Air-cooled screw and scroll machines ' +
      'in this class certify broadly around COP 2.8-3.2 full load, so 3.0 sits mid-band — ' +
      'but the figure has not been read off a certified rating for a named model, which is ' +
      'what would make it published. Settle it by selecting a representative machine in ' +
      'the AHRI directory or a vendor selection tool and quoting its certified full-load COP.',
    verified: false,
    verifyAt: 'https://www.ahridirectory.org/ (Water-Cooled and Air-Cooled Chillers)',
  },
  {
    id: 'thermal.CONDENSER_APPROACH_C',
    label: 'Ambient to condensing temperature approach, air-cooled',
    basis: 'estimated',
    source: 'Vendor application manuals (Trane, Carrier, Daikin Applied air-cooled chillers)',
    method:
      '12 K between entering condenser air and saturated condensing temperature at full ' +
      'load, covering the air-side rise across the coil plus the refrigerant-to-air ' +
      'approach. Settle it from a vendor condenser selection at a stated ambient, which ' +
      'gives the condensing temperature directly.',
    verified: false,
    verifyAt: 'Trane/Carrier/Daikin air-cooled chiller application manual, condenser data',
  },
  {
    id: 'thermal.PARASITIC_INPUT_FRACTION',
    label: 'Chiller input that does not scale with lift',
    basis: 'estimated',
    source: 'Vendor chiller component power breakdowns',
    method:
      '0.10 of total chiller input at the rating point, standing for condenser fans, oil ' +
      'pump and controls. This term is load-bearing rather than cosmetic: without it a ' +
      'Carnot-fraction curve returns 13 at the small lifts a 32°C liquid loop runs at and ' +
      'the ceiling clamps every region to the same COP. Settle it from a vendor power ' +
      'breakdown, which lists condenser fan kW separately from compressor kW.',
    verified: false,
    verifyAt: 'Vendor selection output listing compressor kW and condenser fan kW separately',
  },
  {
    id: 'thermal.COMPRESSOR_CARNOT_FRACTION',
    label: 'Fraction of Carnot the compressor achieves',
    basis: 'derived',
    source: 'Solved from the AHRI anchor and the parasitic fraction',
    method:
      'Carnot COP at the rating point is T_cold/(T_hot-T_cold) = 280.15/(47-7) = 7.004. ' +
      'Requiring 1/COP_total = 1/(eta*carnot) + parasitic to return COP 3.0 gives ' +
      'eta = 1/(7.004 * (1/3.0 - 0.10)) = 0.611. Not fitted to any answer: the rating ' +
      'point is the only degree of freedom and it pins this exactly.',
    verified: true,
    verifiedOn: '2026-09-27',
  },
  {
    id: 'thermal.FREE_COOLING_COP',
    label: 'Effective COP rejecting heat with fans and pumps only',
    basis: 'estimated',
    source: 'Dry cooler fan power against duty, vendor selections',
    method:
      'COP 20, i.e. 5% of rejected heat as fan and pump input. Settle it from a dry cooler ' +
      'selection: duty in kW against total fan kW at the design approach.',
    verified: false,
    verifyAt: 'Dry cooler vendor selection (e.g. Guntner, Alfa Laval, Thermokey) duty vs fan kW',
  },
  {
    id: 'thermal.DRY_COOLER_APPROACH_C',
    label: 'Dry cooler approach over ambient',
    basis: 'estimated',
    source: 'Dry cooler vendor selections',
    method:
      '5 K between ambient dry-bulb and achievable leaving fluid temperature. This sets the ' +
      'free-cooling threshold and therefore the hour count, so it is one of the highest ' +
      'leverage estimates in the model. Settle it from a selection at the design flow.',
    verified: false,
    verifyAt: 'Dry cooler vendor selection: leaving fluid temperature vs entering air',
  },
  {
    id: 'thermal.CDU_APPROACH_C',
    label: 'CDU heat exchanger approach, FWS to TCS',
    basis: 'estimated',
    source: 'CDU vendor datasheets (Vertiv, Motivair, CoolIT, Stulz)',
    method:
      '2 K across the CDU plate heat exchanger. Settle it from a CDU datasheet, which states ' +
      'secondary supply temperature against primary supply at rated duty.',
    verified: false,
    verifyAt: 'CDU datasheet: rated duty, primary and secondary temperatures',
  },
  {
    id: 'climate.CDF_POINTS',
    label: 'Cumulative frequencies of the ASHRAE design percentiles',
    basis: 'published',
    source: 'ASHRAE Handbook of Fundamentals, Ch. 14, Climatic Design Information',
    url: 'https://www.ashrae.org/technical-resources/bookstore/ashrae-handbook',
    method:
      'ASHRAE defines cooling design conditions at 0.4%, 1% and 2% annual cumulative ' +
      'frequency of occurrence and heating at 99.6% and 99%. Those percentiles are the ' +
      'definition of the published columns, so mapping them to cumulative 0.996/0.99/0.98 ' +
      'and 0.004/0.01 is the standard itself rather than an assumption about it.',
    verified: true,
    verifiedOn: '2026-09-27',
  },
  {
    id: 'climate.COLD_TAIL_C',
    label: 'Extrapolation below the 99.6% heating point',
    basis: 'estimated',
    source: 'None',
    method:
      '6 K below the 99.6% dry-bulb taken as the annual minimum, closing the CDF at zero. ' +
      'The 99.6% point is exceeded 8,725 hours a year, so the remaining 35 sit below it and ' +
      'this only sets how they are spread. Settle it against an actual TMY or station record ' +
      'annual minimum, which an EnergyPlus .stat file reports directly.',
    verified: false,
    verifyAt: 'EnergyPlus .stat file for the station: extreme annual minimum dry-bulb',
  },
  {
    id: 'climate.WARM_TAIL_C',
    label: 'Extrapolation above the 0.4% cooling point',
    basis: 'estimated',
    source: 'None',
    method:
      '4 K above the 0.4% dry-bulb taken as the annual maximum. This one does reach the ' +
      'answer: it sets the ambient the last compressor hours are priced at, and on a cool ' +
      'site where the economiser threshold sits above the 0.4% point it sets it entirely. ' +
      'Settle it from the station extreme annual maximum.',
    verified: false,
    verifyAt: 'EnergyPlus .stat file for the station: extreme annual maximum dry-bulb',
  },
];

/**
 * Per-region reference data.
 *
 * Every region shares the same provenance story for a given field — the same
 * publication, the same reason — so the entries are generated per field rather
 * than written 21 times. What differs between regions is the station, and that
 * belongs beside the values.
 */
const REGION_FIELDS: Array<Omit<Provenance, 'id'> & { field: string }> = [
  {
    field: 'station',
    label: 'The met station the design conditions belong to',
    basis: 'published',
    source:
      'klimaat/StationFinder (MIT), js/stations_2025.json — a third-party mirror of the ' +
      'ASHRAE climate database station list, NOT ASHRAE itself',
    url: 'https://github.com/klimaat/StationFinder',
    method:
      'Identified for all 21 regions. Read directly: the repository was cloned and ' +
      'js/stations_2025.json opened, 12,424 rows of {WMO, Name, Lat, Lon, Elev}. Each ' +
      'region was matched to the principal airport station for its city and the name, WMO ' +
      'number and elevation copied across exactly as that file gives them. Three were ' +
      'resolved by nearest-coordinate rather than by name, which is also what caught the ' +
      'one trap in the set: the only station named RABAT in the list is CIRIK-RABAT in ' +
      "Kazakhstan at 44.1N 62.9E, and a name match would have cited it for Morocco's " +
      'capital. Rabat is WMO 601350 SALE, 9 km away. Johor Bahru is WMO 486790 SULTAN ' +
      'ISMAIL, 22 km. Abuja has no station in the 2021 edition at all — the nearest is ' +
      '463 km — and appears only in 2025, which is why the whole set is keyed to 2025.' +
      '\n\n' +
      'SINCE RECONCILED against a second, independent primary source: NOAA’s own station ' +
      'history file, isd-history.csv, in the ISD archive. Every one of the 21 was looked up ' +
      'by USAF id and its elevation compared. Eighteen agreed within 0.5 m, which is the ' +
      'strongest evidence available here that the mirror copied the list faithfully. Three ' +
      'did not, and all three now carry NOAA’s figure, because the design conditions are ' +
      'computed from NOAA’s observations at NOAA’s station and the elevation has to be the ' +
      'one that station actually sits at: Muscat 8 m to 14.6 m, Frankfurt 100 m to 110.9 m, ' +
      'and Abuja, below. Elevations are no longer round, which is the point — each is now ' +
      'the exact figure in isd-history.csv rather than something tidied.' +
      '\n\n' +
      'ABUJA CHANGED STATION. The ASHRAE list gave 651251 ABUJA at 332 m. No such id exists ' +
      'in ISD; the two candidates are 651250 ABUJA, a sparse synoptic station whose best ' +
      'year carries 3,300 observations and which never once reaches the 80% QC floor, and ' +
      '651125 NNAMDI AZIKIWE INTL at 342.3 m, the airport actually serving the city, 28 km ' +
      'away and the correct site for a data centre load. This repository now uses 651125. ' +
      'That is a deliberate departure from the ASHRAE list, made because the ASHRAE id ' +
      'could not be resolved in the dataset the figures come from, and it is why Abuja has ' +
      'the shortest period of record in the set.' +
      '\n\n' +
      'WHAT THIS IS AND IS NOT. This settles the station IDENTITY, which is geographic fact ' +
      'and freely redistributable. It does NOT make the design temperatures ASHRAE’s: those ' +
      'are derived from NOAA observations at these stations, and ASHRAE’s own published ' +
      'values remain licensed data nobody here has read.',
    verified: true,
    verifiedOn: '2026-10-13',
    verifyAt:
      'Both station identity and elevation now agree between two independent sources — ' +
      'klimaat/StationFinder’s ASHRAE 2025 mirror and NOAA isd-history.csv — for 18 of 21, ' +
      'with the three disagreements resolved to NOAA. What is still unchecked against ' +
      'ASHRAE itself is whether ASHRAE keys each city to the station assumed here; ' +
      'ashrae-meteo.info would settle it and is refused by this sandbox’s egress policy.',
  },
  {
    field: 'climate',
    label: 'Annual design dry-bulb, six percentiles, computed from NOAA hourly observations',
    basis: 'derived',
    source:
      'NOAA Integrated Surface Database (ISD-Lite), hourly surface observations, via the ' +
      'AWS Open Data mirror of the NCEI archive. US Government work, public domain',
    url: 'https://noaa-isd-pds.s3.amazonaws.com/isd-lite/data/',
    method:
      'Computed here, not read off a table. For each region the station USAF id was taken ' +
      'from the `station` field, every available ISD-Lite station-year from 1995 to 2024 ' +
      'downloaded, and the hourly dry-bulb pooled across years. A station-year enters the ' +
      'pool only if at least 80% of that year’s hours carry a valid (non -9999) air ' +
      'temperature; observations are deduplicated on (year, month, day, hour), because the ' +
      'ISD merge defect documented in the archive’s own NOTICE-ISD-MERGE-ISSUE.TXT can ' +
      'emit repeated and unsorted hours for 2005 onward.' +
      '\n\n' +
      'The percentile definitions are ASHRAE’s and the arithmetic is nearest-rank on the ' +
      'pooled series, no interpolation, so every figure is an observed hourly temperature: ' +
      'cooling at p% is the dry-bulb EXCEEDED p% of the pooled hours, i.e. the (100-p)th ' +
      'percentile; heating at 99.6% is the value exceeded 99.6% of hours, i.e. the 0.4th ' +
      'percentile; meanC is the arithmetic mean of the pooled hours. The two tail functions ' +
      'were checked by hand against a synthetic 1000-hour ramp where the answer is known by ' +
      'counting, and an off-by-one mutation in the warm-tail index was confirmed to change ' +
      'the result — a percentile function that cannot fail its own test is not evidence.' +
      '\n\n' +
      'WHAT THESE ARE NOT. They are not ASHRAE’s published design conditions and must never ' +
      'be labelled as such: ASHRAE’s values are licensed data and no licensed copy was ' +
      'available here. They will not match ASHRAE’s, for three reasons worth stating to a ' +
      'reviewer — a different period of record, different QC, and ISD-Lite carrying one ' +
      'observation near each hour mark rather than an average over the hour, which leaves a ' +
      'small sampling bias in meanC in particular. `audit:climate` check 3 refuses a ' +
      '`published` claim on any of these outright.' +
      '\n\n' +
      'PERIOD OF RECORD DIFFERS BY STATION and is recorded in each `station.edition`. ' +
      'Eleven regions span the full 1995-2024. The other ten start later because the ' +
      'hourly record does, from 1996 at Doha and Muscat through 2000 at Casablanca and ' +
      'Rabat to 2023 at Abuja, whose entry is overridden separately because a two-year ' +
      'sample is the weakest basis in the set. Years used can be fewer than the span: the ' +
      'QC floor drops 2003 at Frankfurt and 1999 at Singapore from inside an otherwise ' +
      'full window. `npx tsx scripts/climate/derive-climate.ts --verify` prints the count ' +
      'and fails if any block here disagrees with the manifest. The QC floor ' +
      'was tested rather than assumed: recomputing Abuja, Lagos and Mumbai at floors of ' +
      '0.80, 0.60, 0.40, 0.20 and 0 moved no cooling percentile by more than 1.0°C and left ' +
      'most identical, so the floor is not carrying the answer. It does move Mumbai’s ' +
      'heating tail by 1.6°C, which is the one place the choice shows.',
    verified: true,
    verifiedOn: '2026-10-13',
    verifyAt:
      'Re-run the derivation against the same bucket, or reconcile against ASHRAE itself ' +
      'with a licensed Handbook of Fundamentals Ch. 14 copy or vendor selection data. ' +
      'ashrae-meteo.info and climate.onebuilding.org are both refused by this sandbox’s ' +
      'egress policy, and ASHRAE’s figures are licensed in any case.',
  },
  {
    field: 'tariffUsdPerKwh',
    label: 'All-in delivered industrial power tariff',
    basis: 'estimated',
    source: 'National utility and regulator published tariff schedules',
    method:
      'All-in delivered large-industrial rates converted to USD. Gulf tariffs are regulated ' +
      'and published, so these are settleable precisely; the Saudi figure is anchored to the ' +
      'roughly SAR 0.20/kWh industrial rate reported in late 2025. Settle each from the ' +
      'utility schedule current at the case date, and prefer wiring a live source as ' +
      'api/_lib/sources/ember.ts already does for grid intensity.',
    verified: false,
    verifyAt: 'DEWA, ADDC/AADC, SEC, Kahramaa, MEW Kuwait, EWA, ESB tariff schedules',
  },
  {
    field: 'gridIntensityKgPerKwh',
    label: 'Grid carbon intensity',
    basis: 'published',
    source: 'Our World in Data energy dataset (carries Ember electricity data)',
    url: 'https://raw.githubusercontent.com/owid/energy-data/master/owid-energy-data.csv',
    method:
      '`carbon_intensity_elec` in gCO2e/kWh for the region\'s country at its latest year in ' +
      'the dataset, divided by 1000. Fetched and applied 2026-09-27; latest year is 2024 for ' +
      'the UAE, Saudi Arabia and Bahrain and 2025 for the rest. Twenty of the 21 rows changed ' +
      'when they were first checked against this — Bahrain by 33%, Saudi and Qatar by 13-16%, ' +
      'Singapore by 18% — so the previous figures were judgement values near the published ' +
      'ones, not the published ones. Abu Dhabi is excluded and keeps a lower figure than the ' +
      'UAE average: Barakah nuclear and large solar sit on that grid, recorded as a local ' +
      'override in benchmark.ts. The same field is wired live at api/_lib/sources/ember.ts, ' +
      'which supersedes this at runtime, so this is the offline fallback.',
    verified: true,
    verifiedOn: '2026-09-27',
  },
  {
    field: 'taxRatePct',
    label: 'Corporate income tax rate',
    basis: 'estimated',
    source: 'PwC / KPMG / Deloitte worldwide tax summaries',
    method:
      'Headline statutory corporate rates. The most reliable column in the table and the ' +
      'easiest to settle, since the big-four summaries publish them per jurisdiction and ' +
      'update annually. Free zone and sector-specific regimes are not modelled.',
    verified: false,
    verifyAt: 'https://taxsummaries.pwc.com/ — corporate income tax rate by jurisdiction',
  },
  {
    field: 'costIndex',
    label: 'Construction cost index relative to a 1.00 baseline',
    basis: 'estimated',
    source: 'Turner & Townsend International Construction Market Survey; Arcadis; RLB; Linesight',
    method:
      'A structured estimate, stated as such in reference.ts since the table was written. ' +
      'These consultancies publish city-level construction cost comparisons annually and ' +
      'free, which would replace this with a cited index.',
    verified: false,
    verifyAt: 'Turner & Townsend International Construction Market Survey, city cost comparison',
  },
  {
    field: 'landUsdPerMw',
    label: 'Serviced land cost per MW of IT load',
    basis: 'estimated',
    source: 'None',
    method:
      'A structured estimate. Land is the least transferable figure in the table — it is ' +
      'plot-specific, not city-specific — so this is the field most in need of replacement ' +
      'by an actual quote for an actual site rather than by any published index.',
    verified: false,
    verifyAt: 'Site-specific valuation; no public source substitutes for a plot',
  },
  {
    field: 'priceUsdPerKwMonth',
    label: 'Achievable colocation price',
    basis: 'estimated',
    source: 'Cushman & Wakefield Global Data Center Market Comparison; CBRE; JLL; datacenterHawk',
    method:
      'A structured estimate, stated as such in reference.ts. Wholesale colocation pricing ' +
      'for these markets is thinly published, which is why it is an estimate — but the ' +
      'market reports above do give ranges per metro and would at least bound it.',
    verified: false,
    verifyAt: 'Cushman & Wakefield Global Data Center Market Comparison (annual, free)',
  },
  {
    field: 'puePlausible',
    label: 'Plausible annualised PUE band for the climate, air-cooled',
    basis: 'estimated',
    source: 'Uptime Institute Global Data Center Survey; operator disclosures',
    method:
      'A judgement band for a well-run AIR-COOLED facility in this climate, which is what ' +
      'the general population it describes overwhelmingly is. It no longer flags an entered ' +
      'PUE — there is none — so it judges a derived figure, and it is read through ' +
      '`pueBandFor`, which scales the overhead above 1 for the deployed liquid heat share. ' +
      'Compared directly against the derived figure, 18 of 21 regions fell below their own ' +
      'band and none above: a one-sided miscalibration rather than 18 optimistic designs. ' +
      'Settle it against the Uptime Institute annual survey, which publishes measured PUE ' +
      'distributions, and against operator sustainability disclosures.',
    verified: false,
    verifyAt: 'Uptime Institute Global Data Center Survey, annual PUE distribution',
  },
  {
    field: 'waterUsdPerMwYear',
    label: 'Water cost per MW of IT load per year',
    basis: 'estimated',
    source: 'National water authority tariff schedules',
    method:
      'A structured estimate. Note the model rejects heat dry throughout, so water is a flat ' +
      'WUE assumption rather than anything derived from a wet-bulb or a tower selection; ' +
      'settling this field matters less than removing that limitation.',
    verified: false,
    verifyAt: 'DEWA / Kahramaa / MEW water tariff schedules',
  },
];

/**
 * Regions whose story for a field differs from the rest.
 *
 * Without these, a region carrying a deliberate local adjustment would inherit
 * the generic entry and claim to be straight off the dataset when it is not —
 * which is the exact dishonesty the `published`/`derived` split exists to prevent.
 * Keyed by full id so the audit can find them.
 */
const REGION_OVERRIDES: Record<string, Omit<Provenance, 'id'>> = {
  /*
   * Abuja's design conditions rest on two years. Every other region gets the shared
   * `climate` entry; this one is separated because the shared entry would overstate it.
   */
  'regions.abuja.climate': {
    label: 'abuja — Annual design dry-bulb, two-year sample, the weakest in the set',
    basis: 'derived',
    source:
      'NOAA Integrated Surface Database (ISD-Lite), station 651125 NNAMDI AZIKIWE INTL, ' +
      'via the AWS Open Data mirror. US Government work, public domain',
    url: 'https://noaa-isd-pds.s3.amazonaws.com/isd-lite/data/',
    method:
      'Same derivation as the shared climate entry — pooled hourly dry-bulb, nearest-rank ' +
      'ASHRAE percentiles — but only 2023 and 2024 clear the 80% QC floor, so the figures ' +
      'rest on 14,555 hours and the 0.4% cooling tail on roughly 58 of them. Two years is ' +
      'not a climate normal and this entry exists to say so where somebody will see it.' +
      '\n\n' +
      'WHY THE FIGURES ARE USED RATHER THAN WITHHELD. The sample was stress-tested before ' +
      'being trusted: recomputing with the floor dropped to 0.60, 0.40, 0.20 and 0 — 6, 8, ' +
      '16 and 20 years, up to 72,313 pooled hours with all 24 hours of the day represented ' +
      'throughout — returns heating996C 18.0, heating99C 19.0 and cooling04C 38.0 ' +
      'unchanged at every floor, with cooling2C moving once between 36.0 and 37.0 and meanC ' +
      'inside 0.3°C. Twenty years of data agree with the two, so the figures are not an ' +
      'artefact of the short window even though the window is short.' +
      '\n\n' +
      'The alternative station was tried and is worse: 651250 ABUJA, the synoptic site the ' +
      'ASHRAE list points at, carries 30,268 valid observations across 24 years, its best ' +
      'year reaching 3,300, and it clears the QC floor in no year at all. There is no ' +
      'longer usable hourly record for this city in ISD.',
    verified: false,
    verifyAt:
      'A licensed ASHRAE Handbook of Fundamentals Ch. 14 entry for Abuja — which the 2021 ' +
      'edition does not carry at all and 2025 does — or this same derivation re-run once ' +
      'Nnamdi Azikiwe has accumulated more complete years. Marked unverified not because ' +
      'the derivation is unchecked but because a two-year period of record is not something ' +
      'this repository should let itself call settled.',
  },
  'regions.abu-dhabi.gridIntensityKgPerKwh': {
    label: 'abu-dhabi — Grid carbon intensity',
    basis: 'derived',
    source: 'OWID/Ember UAE national average, adjusted for the generation on this grid',
    url: 'https://raw.githubusercontent.com/owid/energy-data/master/owid-energy-data.csv',
    method:
      'Held at 0.360 kg/kWh against the UAE national average of 0.468 (OWID, 2024) because ' +
      'Barakah nuclear and large solar sit on the Abu Dhabi grid and the national average ' +
      'does not reflect them. This is a deliberate local override, registered in ' +
      'LOCAL_OVERRIDES in benchmark.ts so a coarser country figure cannot displace it. The ' +
      'adjustment itself is a judgement about how much of that generation serves this load, ' +
      'not a published emirate-level figure — which is what would settle it.',
    verified: false,
    verifyAt:
      'ADNOC/EWEC or DoE Abu Dhabi generation mix disclosure, or a published emirate-level ' +
      'grid emission factor',
  },
  'regions.northern-virginia.gridIntensityKgPerKwh': {
    label: 'northern-virginia — Grid carbon intensity',
    basis: 'published',
    source: 'Our World in Data energy dataset — United States national average',
    url: 'https://raw.githubusercontent.com/owid/energy-data/master/owid-energy-data.csv',
    method:
      '0.384 kg/kWh, the US national average for 2025. This is the weakest row in the column: ' +
      'Northern Virginia sits in PJM on the Dominion system, whose mix is not the national ' +
      'one, and a national average for a single metro is a real approximation rather than a ' +
      'rounding. EPA eGRID publishes subregional emission factors (SRVC / PJM) free, which ' +
      'would replace this properly.',
    verified: true,
    verifiedOn: '2026-09-27',
    verifyAt: 'https://www.epa.gov/egrid — subregional output emission rates (SRVC/RFCW)',
  },
};

function regionEntries(regionKeys: readonly string[]): Provenance[] {
  return regionKeys.flatMap((key) =>
    REGION_FIELDS.map(({ field, ...rest }) => {
      const id = `regions.${key}.${field}`;
      const override = REGION_OVERRIDES[id];
      return override
        ? { ...override, id }
        : { ...rest, id, label: `${key} — ${rest.label}` };
    }),
  );
}

/**
 * The cooling topology profiles.
 *
 * These nine fields on three profiles were in `reference.COOLING` with no entry here at
 * all, and `npm run audit:provenance` passed, because the audit tallies the entries it
 * is given rather than enumerating the tables. Round numbers — 1.35, 1.10, 0.3, 250 —
 * with no stated basis, read by the capex line, the PUE check, the water line and the
 * rack-density ceiling. They are registered now as what they are: estimates with a
 * route to settling each.
 *
 * One premise is recorded here because the hybrid profile depends on it: a profile's
 * hall-level scalars (cost factor, PUE floor, WUE) describe a hall at that profile's
 * OWN `defaultHeatToLiquidPct`, not a pure liquid path. DLC's 1.35 is the factor for a
 * hall capturing 80% of its heat to liquid and leaving 20% on air. A hybrid at some
 * other capture therefore back-solves the pure-path value before weighting, rather
 * than weighting 1.35 as if it were the liquid path alone. That premise is itself an
 * estimate until the per-package figures replace it.
 */
const COOLING_FIELDS: Array<Omit<Provenance, 'id'> & { field: string }> = [
  {
    field: 'maxRackDensityKw',
    label: 'Rack density ceiling for the topology',
    basis: 'estimated',
    source: 'None read. Vendor rack and CDU envelopes are the source; none reachable from this sandbox.',
    method:
      'The highest per-rack load the topology is taken to cool without redesign: 0 where ' +
      'there is no liquid loop, 250 kW for direct-to-chip, 300 kW for single-phase ' +
      'immersion. Used as a ceiling in the checks and advice, never as a design value. ' +
      'Settled by a CDU or tank datasheet giving the rated heat load per rack or tank.',
    verified: false,
    verifyAt: 'CoolIT, Motivair, Vertiv CDU datasheets; GRC / Submer immersion tank datasheets',
  },
  {
    field: 'kwPerSqm',
    label: 'Deliverable white-space power density',
    basis: 'estimated',
    source: 'None read. Design guides and rack-layout practice; no figure cited.',
    method:
      'kW of IT per square metre of white space the topology supports once aisle, row ' +
      'pitch and containment are laid out. Only reached as a fallback when the deployment ' +
      'carries no white-space area of its own, which a populated case always does. ' +
      'Settled by a vendor reference design giving rack pitch and rows per hall.',
    verified: false,
    verifyAt: 'NVIDIA DGX SuperPOD reference architecture (rack pitch, rows); Uptime Institute density surveys',
  },
  {
    field: 'wueLitresPerKwh',
    label: 'Water usage effectiveness at the profile capture rate',
    basis: 'estimated',
    source: 'None read. The Green Grid WUE definition (white paper #35) sets the metric, not the value.',
    method:
      'Litres of water consumed per kWh of IT energy, for a hall at this profile\'s own ' +
      'default capture rate — the figure is hall-level, not per path. The air-only hall is ' +
      'taken on evaporative-assisted rejection; the liquid profiles lower; immersion lowest ' +
      'because the warm loop rejects dry for most of the year. Settled by a published ' +
      'operator WUE at a stated capture rate and rejection type.',
    verified: false,
    verifyAt: 'Operator sustainability reports stating WUE and cooling type; The Green Grid WP#35 for the definition',
  },
  {
    field: 'mechanicalCostFactor',
    label: 'Mechanical capex multiplier against the air baseline',
    basis: 'estimated',
    source: 'None read. Cost consultancies publish per-MW bands by cooling type; none reachable.',
    method:
      'Multiplier on BASE_DIRECT_COST_USD_PER_MW.mechanical for a hall at this profile\'s ' +
      'own default capture rate: 0.95 with no liquid loop, 1.35 for direct-to-chip at 80% ' +
      'capture, 1.6 for immersion at 95%. One number for rejection and delivery together, ' +
      'which is its known weakness: the liquid premium sits mostly in delivery (CDUs, ' +
      'manifolds, dual loops), so a per-package factor would be the honest form. Settled ' +
      'by a mechanical BOQ with delivery and rejection priced separately for each type.',
    verified: false,
    verifyAt: 'Turner & Townsend data centre cost index by cooling type; the project mechanical BOQ',
  },
  {
    field: 'pueFloor',
    label: 'Lowest PUE the topology realistically reaches',
    basis: 'estimated',
    source: 'None read. Uptime Institute survey PUE distributions; vendor claims; no figure cited.',
    method:
      'A floor, not a design value: the check fails a case claiming a PUE below it. 1.25 ' +
      'for an all-air hall, 1.10 for direct-to-chip at 80% capture, 1.03 for immersion. ' +
      'Hall-level at the profile\'s default capture rate. Settled by a published annualised ' +
      'PUE for a hall of the stated type in a comparable climate.',
    verified: false,
    verifyAt: 'Uptime Institute Global Data Center Survey (PUE by cooling type); operator-published annual PUE',
  },
  {
    field: 'defaultHeatToLiquidPct',
    label: 'Share of IT heat captured to liquid by the topology',
    basis: 'estimated',
    source: 'None read. Cold-plate vendors quote capture bands; none reachable.',
    method:
      'Capture rate of the topology at the coarse grain of a technology rather than a named ' +
      'platform: 0, 80 and 95. The 80% for direct-to-chip is the mid of the band vendors ' +
      'quote for cold plates on the accelerators and CPUs with memory, NICs and switch ' +
      'gear left on air; never 100 for immersion because switch gear stays on air. Replaced ' +
      'by the platform\'s own figure whenever a platform is selected. Settled by a vendor ' +
      'cold-plate coverage statement for a named rack. A 2026-10-18 web search surfaced ' +
      '"132 kW per rack, 115 kW liquid cooled and 17 kW air cooled" attributed to HPE\'s ' +
      'GB200 NVL72 page (87% to liquid), but buy.hpe.com and docs.nvidia.com are refused ' +
      'by the sandbox, so the page was not read and the figure is NOT adopted here.',
    verified: false,
    verifyAt: 'https://buy.hpe.com/us/en/compute/rack-scale-system/nvidia-nvl-system/nvidia-gb200-nvl72-by-hpe/p/1014890104 (quote the kW split); https://docs.nvidia.com/dgx/dgxgb200-user-guide/hardware.html',
  },
  {
    field: 'typicalTcs',
    label: 'Typical technology cooling system supply/return',
    basis: 'estimated',
    source: 'None read. ASHRAE TC 9.9 liquid cooling classes W32-W45 define the envelope.',
    method:
      'Supply and return to the cold plates, degC. Zero where there is no liquid loop. ' +
      'The DLC pair sits inside ASHRAE W32-W40; immersion warmer. Seeds the editable loop ' +
      'fields and nothing else. Settled by the ASHRAE class the platform is rated for.',
    verified: false,
    verifyAt: 'ASHRAE TC 9.9 Liquid Cooling Guidelines, facility water classes',
  },
  {
    field: 'typicalFwsLiquid',
    label: 'Typical facility water supply/return, liquid side',
    basis: 'estimated',
    source:
      'ASHRAE TC 9.9 liquid cooling classes, as described by secondary summaries read ' +
      '2026-10-19: the class number is the maximum allowable facility water SUPPLY ' +
      'temperature in degC - W17, W27, W32, W40, W45, W+ - renamed from W1-W5 in the 2021 ' +
      '5th edition, all sharing a 2degC lower limit. W32/W40 are described as typically ' +
      'operated without chillers in most locations; the class is a capability rather than ' +
      'an operating point, with day-to-day setpoints below it, typically 25-35degC.',
    method:
      'Supply and return of the facility loop serving the CDUs, degC, a few degrees below ' +
      'the TCS pair for the approach. Seeds the editable loop fields. The shipped 30/40 ' +
      'pair sits in class W32 and inside the 25-35degC operating range above, which is why ' +
      'it was NOT moved when 18 of 21 regions derived a PUE below their climate band: the ' +
      'band was the miscalibrated side, and there is no published figure that would justify ' +
      'a different temperature here. Two limitations stand. The pair hangs off the cooling ' +
      'TOPOLOGY, so all 21 climates share one loop, while the warmest exploitable class is ' +
      'a climate decision - a Dublin design would run both loops warmer than these. And the ' +
      'upper bound is the silicon: warming the loop requires warming the TCS pair the cold ' +
      'plates accept, and no per-platform facility-water requirement is published in this ' +
      'model, so neither can be raised without a vendor figure. Settled by the CDU approach ' +
      'temperature on its datasheet and the platform ASHRAE class.',
    verified: false,
    verifyAt: 'ASHRAE Thermal Guidelines 5th edition (2021), liquid cooling classes; CDU datasheet approach temperature; NVIDIA/AMD rack facility-water requirement',
  },
  {
    field: 'typicalFwsAir',
    label: 'Typical facility water supply/return, air side',
    basis: 'estimated',
    source: 'None read. Chilled-water practice; ASHRAE 90.1 and TC 9.9 A1-A4 air classes bound it.',
    method:
      'Supply and return of the chilled water serving CRAHs or fan walls, degC. Seeds the ' +
      'editable loop fields. Settled by the CRAH coil selection at the design supply air.',
    verified: false,
    verifyAt: 'CRAH / fan-wall coil selection data; ASHRAE TC 9.9 air classes',
  },
];

/**
 * The decomposition of the mechanical cost factor into rejection and delivery. The hall
 * factors above are the stored estimates; these two are the views derived from them.
 */
const COOLING_DECOMPOSITION: Provenance[] = [
  {
    id: 'coolingProfile.REJECTION_COST_FACTOR',
    label: 'Heat rejection cost factor, common to every technology',
    basis: 'estimated',
    source:
      'None. The anchor the decomposition rests on, taken from the physics the model ' +
      'already states: the heat leaving the building is the IT load whichever loop ' +
      'delivered it (coolingDelivery.ts).',
    method:
      'Taken as 1.0 for air, direct-to-chip and immersion alike, so the whole premium of a ' +
      'liquid technology sits in its delivery package. This is the simplest anchor and ' +
      'probably biased: warmer liquid return water buys dry-cooler hours and smaller ' +
      'chillers, so liquid rejection is likely cheaper per kW than air rejection, which ' +
      'would push the liquid delivery factor above the figure derived here. Settled by a ' +
      'mechanical BOQ with the rejection and delivery packages priced separately for each ' +
      'technology, which replaces both derived views at once.',
    verified: false,
    verifyAt: 'The project mechanical BOQ, rejection and delivery packages priced separately',
  },
  {
    id: 'coolingProfile.deliveryCostFactor',
    label: 'Delivery cost factor and delivery cost share, per technology',
    basis: 'derived',
    source: 'reference.COOLING.*.mechanicalCostFactor and coolingDelivery.DEFAULT_MECHANICAL_DELIVERY_SHARE_PCT',
    method:
      'Back-solved from each profile\'s hall-level factor at the 45% calibration share with ' +
      'the common rejection factor: f_del = (f_hall - 0.55 x 1.0) / 0.45, giving 0.889 for ' +
      'an air hall, 1.778 for direct-to-chip and 2.333 for immersion, and recomposing to ' +
      'the stored factor exactly. The delivery share of each hall\'s rate follows as 0.45 x ' +
      'f_del / f_hall: 42.1%, 59.3% and 65.6%. The pure liquid-path delivery factor is ' +
      'deconvolved from DLC\'s at its 80/20 delivery mix, (1.778 - 0.2 x 0.889) / 0.8 = 2.0, ' +
      'and a hybrid hall prices each path\'s surplus delivery at that path\'s own factor. ' +
      'Checkable by hand from the three figures above; the tests pin every number here.',
    verified: false,
    verifyAt: 'src/engine/coolingProfile.ts, and the project BOQ for the figures it would replace',
  },
];

/** The fields every cooling profile must account for. Used by the audit and its test. */
export const COOLING_PROVENANCE_FIELDS: readonly string[] = COOLING_FIELDS.map((f) => f.field);

/**
 * One entry per profile per field, quoting the figure carried so the registry cannot
 * drift from the table — a changed constant changes its own entry.
 */
function coolingEntries(): Provenance[] {
  return (Object.keys(COOLING) as Array<keyof typeof COOLING>).flatMap((key) =>
    COOLING_FIELDS.map(({ field, ...rest }) => ({
      ...rest,
      id: `reference.COOLING.${key}.${field}`,
      label: `${COOLING[key].label} — ${rest.label}`,
      method: `${rest.method} Value carried: ${JSON.stringify(
        (COOLING[key] as unknown as Record<string, unknown>)[field],
      )}.`,
    })),
  );
}

/** Cost basis, financing and returns. */
const FINANCE: Provenance[] = [
  {
    id: 'reference.BASE_DIRECT_COST_USD_PER_MW',
    label: 'Baseline direct construction cost per MW',
    basis: 'estimated',
    source: 'Turner & Townsend; Arcadis; published data centre build cost benchmarks',
    method:
      'A structured estimate scaled by cooling topology and redundancy. Electrical ' +
      'includes the standby generators, scaled by the electrical arrangement like the ' +
      'rest of the electrical plant (owner, 2026-10-16). The $7-15M/MW ' +
      'turnkey band the model checks against is widely quoted in market reports, so the ' +
      'band is better supported than the point figure inside it.',
    verified: false,
    verifyAt: 'Turner & Townsend data centre cost benchmarks; Cushman & Wakefield',
  },
  {
    id: 'financing.defaultCriteria',
    label: 'Gearing ceiling, tenor, DSCR covenant and hurdle',
    basis: 'estimated',
    source: 'Project finance precedent; lender term sheets',
    method:
      'Judgement defaults standing in for a term sheet. This entry used to record that ' +
      'they were the reason a 6.5 MW case reported a 0.73x DSCR — a generic structure, not ' +
      'sized to the case. The sizing is now done: a case is funded at the lower of the 65% ' +
      'ceiling and what its own covenant supports, so the gearing on any real case is ' +
      'derived rather than assumed, and the figure varies from 38.4% to 58.3% across the ' +
      'regional bases where one constant used to stand. What remains estimated is this set ' +
      'itself — the ceiling, the covenant, the tenor and the margin the sizing is done ' +
      'against, and 65% is round, which is the confession that no mandate sets it. Settle ' +
      'the set from an actual term sheet, or from published project finance precedent for ' +
      'comparable digital infrastructure.',
    verified: false,
    verifyAt: 'Lender term sheet; published DC project finance precedent',
  },
  {
    id: 'financing.discountRate',
    label: 'Discount rate and cost of equity inputs',
    basis: 'estimated',
    source: 'Damodaran (NYU Stern) betas, ERP and country risk premia; US Treasury',
    url: 'https://pages.stern.nyu.edu/~adamodar/New_Home_Page/datacurrent.html',
    method:
      'Settle the risk-free rate from the relevant sovereign curve and the equity risk and ' +
      'country risk premia from Damodaran, who publishes both free and updates them ' +
      'annually. This is the standard public reference for a discount rate and there is no ' +
      'reason for this input to remain an estimate.',
    verified: false,
    verifyAt: 'https://pages.stern.nyu.edu/~adamodar/New_Home_Page/datacurrent.html',
  },
];

/** Electrical and mechanical losses charged against IT load. */
const LOSSES: Provenance[] = [
  {
    id: 'thermal.ELECTRICAL_LOSS_FRACTION',
    label: 'Electrical distribution losses as a share of IT load',
    basis: 'estimated',
    source: 'UPS and transformer efficiency datasheets (Schneider, Vertiv, ABB)',
    method:
      'UPS, transformer and cabling losses as a flat fraction. Settleable precisely: UPS ' +
      'double-conversion and eco-mode efficiencies and transformer no-load/load losses are ' +
      'all published per model, and the sum is a short calculation rather than a judgement.',
    verified: false,
    verifyAt: 'Schneider/Vertiv UPS efficiency curves; transformer loss datasheets',
  },
  {
    id: 'thermal.AUXILIARY_FRACTION',
    label: 'Auxiliary and house load as a share of IT load',
    basis: 'estimated',
    source: 'None',
    method: 'Lighting, controls, small power and BMS as a flat fraction. Settle from a load schedule.',
    verified: false,
    verifyAt: 'Project electrical load schedule',
  },
  {
    id: 'thermal.AIR_FAN_FRACTION',
    label: 'CRAH fan power as a share of air-side heat',
    basis: 'estimated',
    source: 'CRAH vendor datasheets (Vertiv, Stulz, Munters)',
    method:
      'Flat fan fraction on the air side. Settle it from a CRAH selection: sensible duty ' +
      'against fan kW at the design air temperature rise.',
    verified: false,
    verifyAt: 'CRAH datasheet: sensible cooling capacity vs fan input power',
  },
  {
    id: 'thermal.FACILITY_PUMP_FRACTION',
    label: 'Facility water system pumping as a share of heat',
    basis: 'estimated',
    source: 'None',
    method:
      'Flat fraction for FWS pumping. Note the TCS side is no longer a flat allowance — it ' +
      'is derived from flow, the entered loop pressure drops and pump efficiency in ' +
      'solveHydraulics — and this field is the remaining allowance that should be derived ' +
      'the same way from FWS head.',
    verified: false,
    verifyAt: 'Derive from FWS flow, head and pump efficiency as solveHydraulics does for TCS',
  },
];


/**
 * Programme and procurement timing.
 *
 * Every figure here is an `estimated` *share* of a duration the user sets, not a
 * prediction of one. The baseline programme distributes a construction window the
 * case already carries; the procurement log distributes the gap between today and
 * the day the programme needs the plant. So the quantity a reviewer should argue
 * with is the window and the lead time, both of which are inputs, and these shares
 * are how the work is laid out inside them.
 *
 * Nobody publishes "how long does superstructure take on a 30 MW data centre" or
 * "how long is a switchgear tender", because both are functions of the site, the
 * market, the contractor and the client's own approval chain. Claiming a citation
 * for either would be the unfalsifiable-looking kind of dishonesty this registry
 * exists to prevent. The route to settling them is not a publication, it is the
 * contractor's own programme and the client's own procurement procedure, and both
 * replace these wholesale rather than refining them.
 */
const PROGRAMME: Provenance[] = [
  {
    id: 'baseline.TEMPLATE_WINDOW_MONTHS',
    label: 'Construction window the programme template is authored against',
    basis: 'estimated',
    source: 'None',
    method:
      'Eighteen months, the duration a new-build data centre shell, core and fit-out is ' +
      'commonly programmed to, and the window the activity durations were laid out for. It is ' +
      'a reference and not a constraint: the generator reads constructionMonths off the case ' +
      'and scales every duration and lag to it, reporting the factor.',
    verified: false,
    verifyAt: "The contractor's own programme, which replaces the template entirely",
  },
  {
    id: 'baseline.TEMPLATE_CRITICAL_PATH_DAYS',
    label: 'Working days of work on the template driving path',
    basis: 'derived',
    source: 'Computed from the template, reproduced by a test',
    method:
      'The durations and lags in TEMPLATE were chosen so the forward pass occupies indices 0 ' +
      'to 389 and lands ready-for-service on index 390. 390 and not 391 because an eighteen-' +
      'month span holds 391 working days counted inclusively and the last of them is ready-' +
      'for-service itself, which is the day after the last day worked. A test recomputes it ' +
      'from the template rather than trusting the constant.',
    verified: true,
    verifiedOn: '2026-09-28',
  },
  {
    id: 'baseline.TEMPLATE.durations',
    label: 'Activity durations in the baseline programme template',
    basis: 'estimated',
    source: 'None. Structure follows conventional WBS practice and the five-level commissioning model',
    method:
      'Seventeen summary activities, each an estimated share of the construction window. The ' +
      'structure is defensible and stated: a deliverable-oriented breakdown at roughly the ' +
      "level of detail AACE International's RP 37R-06 calls a Level 2 management schedule, " +
      'with the L1-L5 commissioning sequence the industry uses and ASHRAE Guideline 0 and ' +
      'Standard 202 describe. The durations are not. Long-lead manufacture is set to gate the ' +
      'electrical and mechanical installation, which is the real condition of data centre ' +
      'delivery rather than an artefact of the layout.',
    verified: false,
    verifyAt: "The contractor's own programme; AACE RP 37R-06 for the level of detail",
  },
  {
    id: 'calendar.HOURS_PER_WORK_DAY',
    label: 'Hours in a P6 working day',
    basis: 'estimated',
    source: "Believed to be Primavera P6's default 'Standard 5 Day Workweek' global calendar",
    method:
      'Eight hours a day, five days a week. This repository has always divided .xer durations by ' +
      'eight to report days, and the writer now shares the constant with the reader so the two ' +
      'cannot disagree. It was first written here as `published`, which was wrong: Oracle\u2019s ' +
      'documentation is not reachable from this sandbox, the reference export in the test fixture ' +
      'carries no CALENDAR table to read it off, and the only evidence to hand was a prior comment ' +
      'in this repository asserting it. A convention the code has always assumed is not a citation. ' +
      'The figure is very likely right and the label says what is actually known about it.',
    verified: false,
    verifyAt: 'Oracle Primavera P6 documentation, Global Calendars; or any real .xer CALENDAR row',
  },
  {
    id: 'tarps.TENDER_CYCLE_DAYS',
    label: 'Working days from requisition to purchase order',
    basis: 'estimated',
    source: 'None',
    method:
      'Sixty working days in five stages: ten to finalise a specification and bid list, twenty ' +
      'for the tender period, ten for technical evaluation, ten for commercial evaluation and ' +
      'recommendation, ten for approval and order. Split rather than given as one number ' +
      'because the stages have different owners \u2014 engineering, procurement and the client \u2014 ' +
      'and a single twelve weeks hides which of the three is late. A client with a standing ' +
      'framework needs a fraction of it; one with a board gate needs more.',
    verified: false,
    verifyAt: "The client's own procurement procedure and delegated authority thresholds",
  },
  {
    id: 'tarps.TRANSIT_DAYS',
    label: 'Working days ex works to on site',
    basis: 'estimated',
    source: 'None',
    method:
      'Twenty working days: containerised sea freight to a Gulf port, customs clearance and ' +
      'inland haulage. Kept separate from manufacturing time because it is the part a buyer ' +
      'can buy back with money when a programme is in trouble \u2014 air freight is days.',
    verified: false,
    verifyAt: 'Freight forwarder quotation for the actual origin, port and incoterm',
  },
  {
    id: 'tarps.FAT_POSITION_IN_MANUFACTURE',
    label: 'Where the factory acceptance test falls in the manufacturing window',
    basis: 'estimated',
    source: 'None',
    method:
      'Four fifths of the way from order to shipment. The exact point matters less than that ' +
      'it is inside the window: a programme that schedules the factory test after despatch has ' +
      'witnessed nothing. The vendor states the real date in the manufacturing schedule.',
    verified: false,
    verifyAt: "The awarded vendor's manufacturing and inspection test plan",
  },
];

/** Every provenance entry the model claims. */
/** The figures each electrical arrangement carries that move capex and plant. */
export const ELECTRICAL_REDUNDANCY_PROVENANCE_FIELDS: readonly string[] = ['factor', 'costFactor'];

/** How many systems a distributed `xN/(x-1)` arrangement has, or null for any other. */
const distributedSystems = (key: string): number | null => {
  const m = key.match(/^(\d)N\/(\d)$/);
  return m && Number(m[1]) - Number(m[2]) === 1 ? Number(m[1]) : null;
};

/**
 * One entry per arrangement per figure, quoting the value carried so the registry cannot
 * drift from the table.
 *
 * Installed capacity is derived for the distributed family — x systems carrying x-1
 * systems' worth of load install x/(x-1) — and estimated for the rest, whose multiple
 * depends on a module count the model does not hold. Every cost factor is estimated:
 * none is sourced, and 6N/5 and 5N/4 are fitted to three of the others (reference.ts).
 */
function electricalRedundancyEntries(): Provenance[] {
  return Object.values(ELECTRICAL_REDUNDANCY).flatMap((r) => {
    const x = distributedSystems(r.key);
    const fitted = r.key === '5N/4' || r.key === '6N/5';
    return [
      x !== null
        ? {
            id: `reference.ELECTRICAL_REDUNDANCY.${r.key}.factor`,
            label: `${r.label} — installed capacity multiple`,
            basis: 'derived' as const,
            source: 'Definition of the arrangement',
            method: `${x} systems carry ${x - 1} systems' worth of load, so installed / required = ${x}/${x - 1} = ${(x / (x - 1)).toFixed(4)}. Value carried: ${r.factor}.`,
            verified: false,
            verifyAt: 'Checkable by hand from the arrangement name; confirm the system count on the single-line diagram',
          }
        : r.assumedModules === null
          ? {
              id: `reference.ELECTRICAL_REDUNDANCY.${r.key}.factor`,
              label: `${r.label} — installed capacity multiple`,
              basis: 'derived' as const,
              source: 'Definition of the arrangement',
              method: `The name fixes the ratio whatever N is. Value carried: ${r.factor}.`,
              verified: false,
              verifyAt: 'Checkable by hand from the arrangement name',
            }
          : {
              id: `reference.ELECTRICAL_REDUNDANCY.${r.key}.factor`,
              label: `${r.label} — installed capacity multiple`,
              basis: 'estimated' as const,
              source: `A module count of ${r.assumedModules}, stated in reference.ts as the arrangement's assumedModules`,
              /*
               * The estimate is the module COUNT, not the arithmetic on it. This used to
               * read "depends on how many modules make up N, which the model does not
               * hold", which disclosed the gap without saying what had been assumed in
               * its place — so the figure could not be argued with. Naming the count
               * makes the multiple checkable by hand and the assumption contestable.
               */
              method:
                `${r.key} does not fix a ratio: the spare modules divided by N depend on N. ` +
                `Struck on ${r.assumedModules} working modules, giving ${r.factor.toFixed(4)}. ` +
                `On two modules the same arrangement installs more and on six less. ` +
                `Every arrangement here is struck on the same count, which was not true ` +
                `until block redundancy was aligned from three blocks to four: it now ` +
                `installs what N+1 installs and differs in topology, not capacity. ` +
                `Settle from the single-line diagram.`,
              verified: false,
              verifyAt: 'The project single-line diagram: count the modules that make up N',
            },
      {
        id: `reference.ELECTRICAL_REDUNDANCY.${r.key}.costFactor`,
        label: `${r.label} — electrical capex multiple on N+1`,
        basis: 'estimated' as const,
        source: fitted ? 'Fitted to the 4N/3, 3N/2 and 2N cost factors' : 'Structured estimate',
        method: fitted
          ? `cost = 0.52 + 0.36 x installed multiple + 0.04 x systems, solved exactly through 4N/3 (1.16), 3N/2 (1.18) and 2N (1.32), which are themselves estimates. Value carried: ${r.costFactor}. Fits by construction and is validated by nothing; replace from a BOQ or vendor quote.`
          : `Relative electrical capex against N+1 at 1.00, generators included. Not sourced. Value carried: ${r.costFactor}.`,
        verified: false,
        verifyAt: 'Electrical BOQ priced for each arrangement; Turner & Townsend data centre cost index',
      },
    ];
  });
}

export function allProvenance(regionKeys: readonly string[]): Provenance[] {
  return [
    ...electricalRedundancyEntries(),
    ...THERMAL,
    ...LOSSES,
    ...FINANCE,
    ...PROGRAMME,
    ...regionEntries(regionKeys),
    ...coolingEntries(),
    ...COOLING_DECOMPOSITION,
    // Vendor requirements that have actually been read. Unread ones carry no figure and
    // are counted by `npm run audit:nvidia` instead, so they cannot pad this register
    // with estimates nobody made.
    ...nvidiaProvenance(),
    // Market movements the named scenarios apply. Emitted from the move
    // definitions in `scenarios.ts`, so the entry cannot drift from the constant.
    ...scenarioProvenance(),
  ];
}

/** The fields every region must account for. Used by the audit and its test. */
export const REGION_PROVENANCE_FIELDS: readonly string[] = REGION_FIELDS.map((f) => f.field);

export interface ProvenanceTally {
  total: number;
  published: number;
  derived: number;
  estimated: number;
  verified: number;
  /** Entries that assert a basis of `published` without anybody having checked. */
  unverifiedClaims: Provenance[];
  /** Entries with no route to settling them. */
  noRoute: Provenance[];
}

/**
 * Counts what the model is standing on.
 *
 * `estimated` is not a failure state — an honest estimate is the correct way to
 * carry a number nobody publishes. The failure states are an entry claiming
 * `published` that nobody has verified, and an entry with no `url` and no
 * `verifyAt`, which is an estimate with no plan to ever stop being one.
 */
export function tally(entries: readonly Provenance[]): ProvenanceTally {
  return {
    total: entries.length,
    published: entries.filter((e) => e.basis === 'published').length,
    derived: entries.filter((e) => e.basis === 'derived').length,
    estimated: entries.filter((e) => e.basis === 'estimated').length,
    verified: entries.filter((e) => e.verified).length,
    unverifiedClaims: entries.filter((e) => e.basis === 'published' && !e.verified),
    noRoute: entries.filter((e) => !e.verified && !e.url && !e.verifyAt),
  };
}

/**
 * One entry by id, for code that wants to quote a citation on screen.
 *
 * The benchmark chip beside every field used to read "<city> reference profile",
 * which names no publication and cannot be argued with. It now reads the entry's
 * own source, so what a reviewer sees on the field is the same claim the audit
 * checks — there is no second, friendlier version of the provenance for the UI.
 */
export function provenanceFor(
  id: string,
  regionKeys: readonly string[],
): Provenance | undefined {
  return allProvenance(regionKeys).find((e) => e.id === id);
}

/**
 * How to describe a basis to a reader in two words.
 *
 * An estimate has to look like one wherever it appears. This is the only place
 * that wording is decided, so it cannot drift between the field, the workbook and
 * the audit.
 */
export const BASIS_LABEL: Record<Basis, string> = {
  published: 'published figure',
  derived: 'derived figure',
  estimated: 'ESTIMATE, not a sourced figure',
};
