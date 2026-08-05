/**
 * The usage guide. Written for someone who knows data centres and project
 * finance but has not used this tool — so it explains the tool's conventions,
 * not the underlying disciplines.
 */

export interface GuideSection {
  heading: string;
  /** Paragraphs. */
  body?: string[];
  /** Ordered steps, rendered numbered. */
  steps?: Array<{ title: string; detail: string }>;
  /** Unordered points. */
  points?: string[];
}

export const GUIDE: GuideSection[] = [
  {
    heading: 'What this is',
    body: [
      'An engineering-led project finance model for data centre developments. You describe the facility — load, cooling, redundancy, climate — and the model derives the plant, the energy, the cost and the returns from it, then exports a ten-sheet Excel workbook where every schedule is a live formula reading from one Inputs sheet.',
      'Nothing is assumed on your behalf. A new case starts completely empty, and the model tells you when an answer cannot be computed rather than filling a gap with a plausible number.',
    ],
  },
  {
    heading: 'The six stages, in order',
    steps: [
      {
        title: '01 Architecture — what you are building',
        detail:
          'Enter the DLC and air-cooled loads in kW, rack densities, redundancy on each discipline, PUE, site ambient and the loop temperatures. Critical IT load is the sum of the two loads and is never typed. Set the model horizon here too — with it at zero the model stays blank.',
      },
      {
        title: '02 Cost basis — what it costs',
        detail:
          'Four direct costs in USD per MW, then indirects as percentages. The build-up multiplies your rates by the IT load from stage 01, and states the multiplier at the top of the panel so a total is always traceable back to a rate.',
      },
      {
        title: '03 Assumptions — what it earns and how it is funded',
        detail:
          'Commercial terms, energy and operating cost, then financing. Debt / equity, interest, tenor, tax, depreciation, discount rate and the exit all live here. This is the stage people miss: with occupancy at zero the case earns nothing however high the price.',
      },
      {
        title: '04 Sensitivity — what breaks it',
        detail:
          'Pick a metric and two inputs to vary. Axis values follow the model automatically until you type your own; clear a box to hand it back to auto. The break-even solver answers "what price clears 15%?" directly.',
      },
      {
        title: '05 Review — does it stand up',
        detail:
          'Every return measure, the cash flow profile, and the engineering and credit checks. A check that fails names the value it tested, so you can trace the verdict back to an input.',
      },
      {
        title: '06 Excel model — take it away',
        detail:
          'Ten linked sheets. Change a cell on Inputs and every schedule recalculates, because the workbook carries formulas rather than pasted values.',
      },
    ],
  },
  {
    heading: 'Conventions worth knowing',
    points: [
      'Loads are in kW, not MW. A 10 MW hall is 8000 + 2000, not 8 + 2.',
      'Construction costs are rates per MW. The funded cost build-up multiplies them by the IT load, so a $2M/MW shell on 10 MW is $20M.',
      'Land is a total in USD. It is the one cost that is not a rate.',
      'Soft cost and contingency are percentages of cost, not amounts. Typing 1500000 there means one and a half million percent.',
      'Zero is a real answer in two places: lease term 0 means an evergreen contract with no expiry, and exit year 0 means hold to the horizon. Neither is a missing input.',
      'Critical IT load, facility load, rack counts, installed plant and PUE floor are derived. If one looks wrong, the input behind it is what to change.',
      'Loop temperatures are yours. Changing the cooling topology will not overwrite them; there is an explicit button to seed typical values if you want them.',
    ],
  },
  {
    heading: 'Reading the returns',
    body: [
      'Four IRRs are quoted, not one, because a case can look strong on one and fail on another. Levered includes debt, unlevered does not; "with TV" includes the sale proceeds, "without TV" is operations alone. A case that only clears the hurdle with terminal value is a case that depends on selling well.',
      'Development yield — stabilised EBITDA over total funded cost — is the cleanest comparison between schemes, because it carries no financing or exit assumption at all.',
      'Compare levelised revenue against levelised cost, never against the year-one contract price. The two levelised figures are struck on the same NPV basis; the headline price is not.',
    ],
  },
  {
    heading: 'When a number looks wrong',
    points: [
      'A total ten times your rate: check the IT load on 01 Architecture. The cost build-up names the multiplier it used.',
      'A whole sensitivity grid reading n/a: the page says why. Usually stabilised occupancy is zero, or the lease expires long before the horizon with no exit set.',
      'Rows in the sensitivity grid that are all identical: the exit year caps them. Past the exit the extra lease years are never reached.',
      'Capex far outside the benchmark band: check that soft cost and contingency are percentages.',
      'The export refusing to generate: the banner states the reason and nothing is written to disk.',
    ],
  },
  {
    heading: 'Saving your work',
    body: [
      'Save writes to this browser first, so it never depends on the network, then syncs to your account. The confirmation tells you which happened — if the sync fails you keep the local copy and see why.',
      'Saved models are listed by name on the landing page. Saving under an existing name overwrites that model rather than creating a duplicate.',
      'Nothing is restored automatically. Every session starts empty until you open a model by name.',
    ],
  },
];
