/**
 * The usage guide. Written for someone who knows data centres and project
 * finance but has not used this tool — so it explains the tool's conventions,
 * not the underlying disciplines.
 *
 * The stage numbers here are the ones in `STAGES` in `src/state.ts`, and there is
 * a test that holds them to it. They have been wrong before: this guide described
 * six stages and numbered Architecture 01 for some time after the flow grew to
 * eleven and Architecture became 02, so a reader following it was hunting for
 * fields on the wrong page.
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
      'An engineering-led project finance model for data centre developments. You describe the facility — load, cooling, redundancy, climate — and the model derives the plant, the energy, the cost, the programme, the procurement and the returns from it, then exports a linked Excel workbook where every schedule is a live formula reading from one Inputs sheet.',
      'Nothing is assumed on your behalf. A new case starts completely empty, and where an answer cannot be computed the model says so instead of filling the gap with a plausible number. That distinction runs through everything here: a missing measurement is reported as unknown, never as zero.',
      'Every reference figure carries its basis — read from a publication, derived from physics, or an estimate — and the estimates are labelled wherever they appear rather than only in a commit message. `npm run audit:provenance` fails on a value that has no recorded basis at all.',
    ],
  },
  {
    heading: 'The thirteen stages, in order',
    steps: [
      {
        title: '01 New project — let the model fill it in',
        detail:
          'Four decisions — region, load, cooling split and target tier — and the populate agent writes roughly eighty fields from them: the architecture, a cost basis from regional benchmarks, the commercial terms, the energy and operating build-up, a first programme and a first procurement schedule. Every field it writes carries its basis and a note on what would settle it, so you can see which figures are benchmarks standing in for a priced position. Skip this stage and fill the fields yourself if you have a real brief.',
      },
      {
        title: '02 Case grid — the whole case, and what each figure stands on',
        detail:
          'Every input on the case down one page, in the order a greenfield project decides them, with its basis, its source, the document that would settle it and who wrote it beside the value. The populator, a form, Rodge and the document reader each record what they write, so a figure typed over an estimate reads as a hand edit with no source rather than as the estimate it replaced. Edit a value here and it is written through the same path as a form; state a source and the basis is yours to raise — but a basis above an estimate with no source is refused. A field with no record is shown as unrecorded, which is a state and not a guess.',
      },
      {
        title: '03 Architecture — what you are building',
        detail:
          'The DLC and air-cooled loads in kW, rack densities, redundancy on each discipline, PUE, site ambient and the loop temperatures. Critical IT load is the sum of the two loads and is never typed. Set the model horizon here too — with it at zero the model stays blank. Selecting a platform fills the load split from a published rack specification. Liquid and air cooling capacity are separate from the loads and are entered here too, and the Air cooling rubric carries the fan walls for the hall and the CRAHs for the electrical rooms: see "Air cooling is two systems, not one" and "Cooling capacity is not the load split" below.',
      },
      {
        title: '04 Cost basis — what it costs',
        detail:
          'Four direct costs in USD per MW, then indirects as percentages. The build-up multiplies your rates by the IT load from 02 and states the multiplier at the top, so a total is always traceable back to a rate. Capitalised interest and the arrangement fee are solved in closed form rather than iterated, because the funded cost depends on the debt and the debt depends on the funded cost.',
      },
      {
        title: '05 Bill of quantities — what it costs, measured',
        detail:
          'The other instrument for direct cost, beside the four rates per MW on 03. Forty-odd line items in four disciplines — electrical, mechanical, systems, and indirects and contingencies — normalised from priced bills for real projects. Quantities come from 03 Architecture wherever the architecture settles them: the fan wall count, the CRAH count, the CDU count, the installed cooling tonnage, the UPS and generator capacities. Those are marked derived and are not typed twice, because a bill that asked for them again could disagree with the plant the model says is being built. Everything else is typed. Every rate carries its own basis — allowance, benchmark, measured, quoted or awarded — with the vendor, project or QS reference beside it and the date it was struck, because a quotation nobody can produce is an allowance and a rate from the last cycle is not the price. The bill is reported at its weakest priced line rather than its strongest, and the share of priced value a counterparty has committed to is struck on value rather than line count. Every rate starts empty, an empty rate makes its line unpriced rather than free, and the bill cannot drive the cost until every line is priced — a part-priced bill divided by the load understates the cost per MW by exactly what is missing. Until then the case stays on its rates and 11 Review says so.',
      },
      {
        title: '06 Assumptions — what it earns, what it costs to run, how it is funded',
        detail:
          'Commercial terms, energy and operating cost, then financing and returns: debt/equity, interest, tenor, fees, tax, depreciation, the discount rate and the exit. This is the stage people miss: with occupancy at zero the case earns nothing however high the price. Lease term 0 is a real answer — a rolling book with no expiry — and is not a missing input.',
      },
      {
        title: '07 Programme — when it lands',
        detail:
          'A Primavera P6 baseline, built for you to argue with rather than from scratch. Seventeen activities on a critical path method network with real relationships and lags, calibrated so the programme’s commercial operation dates match the ones the cash flow already uses. Export it as an XER and open it in P6; import your contractor’s programme and the model reads that instead. Float, the driving path and any negative float against a must-finish-by date are reported.',
      },
      {
        title: '08 Procurement — what has to be bought, and by when',
        detail:
          'Two halves. The commercial side is packages, budgets, quotes and awards. The tracking side is TARPS — a tracking and reporting procurement schedule — which works backwards from each package’s install date through shipment, factory acceptance, manufacture, award, evaluation and tender to the day the requisition has to be raised. A package whose requisition date has already passed is reported with the float it has lost.',
      },
      {
        title: '09 Financing — what a lender will test it against',
        detail:
          'The lender’s view of the structure you entered on 04. The cover series year by year, the funded position, and the covenant package a credit committee judges it against: DSCR, the distribution lock-up, interest cover, loan life and project life cover, leverage, gearing, reserve tail, debt life and the return floors. Each threshold is yours to edit. Where the structure breaches one, the page offers both remedies rather than picking for you — resize the debt to what the cash flow carries, or move the covenant to what the structure achieves.',
      },
      {
        title: '10 Sensitivity — what breaks it',
        detail:
          'Pick a metric and two inputs to vary. Axis values follow the model until you type your own; clear a box to hand it back to auto. The break-even solver answers "what price clears 15%?" directly, and the downside pack reports how far each assumption can move before a covenant binds.',
      },
      {
        title: '11 Review — does it stand up',
        detail:
          'Every return measure, the cash flow profile, and the engineering and credit checks. A check that fails names the value it tested, so the verdict traces back to an input.',
      },
      {
        title: '12 Expert panel — five specialists argue about it',
        detail:
          'Electrical, mechanical, private equity, delivery and procurement each read the same case from their own discipline, and disagree where the case is inconsistent. Each names what it needs from the others, so a contested figure — a PUE the two engineers compute differently — is shown as a disagreement with what the gap costs, rather than silently resolved. Where a discipline can name a remedy, it offers it.',
      },
      {
        title: '13 Excel model — take it away',
        detail:
          'Linked sheets. Change a cell on Inputs and every schedule recalculates, because the workbook carries formulas rather than pasted values. The workbook is held to the same answers as the engine by a parity harness that recalculates it and compares every cell.',
      },
    ],
  },
  {
    heading: 'Air cooling is two systems, not one',
    body: [
      'The Air cooling rubric on 03 Architecture covers both of them, because they are cooled by different plant against different loads and only one of them is IT load.',
      'The data hall is cooled by fan wall arrays, sized to the air delivery capacity you entered rather than to the air load the racks make today. Those are the same figure on a hall built to its load and they are not on a hall built for a liquid ramp, which is the point of entering capacity separately. On a hall with no liquid cooling at all, air is the whole of the cooling: the air share reads 100%, the rubric says so, and the air capacity has to reach 100% on its own because there is no second path to make up a shortfall.',
      'The electrical rooms are cooled by their own CRAHs against the UPS and switchgear losses. That heat is not IT load. It is produced by the electrical topology whatever the racks are cooled by, so a hall with every rack on liquid cooling still has UPS rooms to cool — and the model carried no electrical room cooling load at all until this rubric existed, which meant that heat was being produced and rejected by nothing.',
      'UPS loss is struck as IT × (1/efficiency − 1), the loss as a share of throughput rather than of input. The other form understates the heat by a factor of the efficiency itself, which is about 4% on a 96% unit — the difference between sizing the UPS room right and sizing it short. Switchgear loss is struck on the facility load, not the IT load, because the switchgear carries the mechanical plant too: a worse PUE means more switchgear loss at the same IT load.',
      'Whether that heat reaches the chillers is yours to set. On the central chilled water plant it joins the rejection duty, so the duty is the IT load plus the losses; on dedicated DX it is rejected outside the chiller duty and the duty is the IT load alone. Either way the rooms are cooled. What does not change is that the delivery overlap never enters the rejection duty at all — the overlap buys delivery plant, and what has to be rejected is what the building makes.',
      'Both unit duties are entered because they set the equipment counts directly, and a count nobody can change is a count nobody can correct. Both defaults are labelled estimates: a fan wall selection at your own air temperatures and a CRAH selection at the electrical room condition are what settle them.',
      'One limitation worth knowing: the fan wall and CRAH counts are reported, and they drive the rejection duty, but they do not drive the capex. Mechanical cost is still a rate per MW, so buying more fan walls does not itself move the cost line — only a cooling capacity overlap does, through the delivery share on 04 Cost basis. A count that looks expensive is telling you about the plant, not about the budget.',
    ],
  },
  {
    heading: 'Cooling capacity is not the load split',
    body: [
      'The two rack loads say what the hall is cooling today. The two cooling capacities say what each delivery path is built to carry, as a percentage of the total IT cooling requirement, and they are entered separately because only the client\u2019s deployment roadmap sets them.',
      'They may sum to more than 100%, and on a hall let to a hyperscaler they usually do. A tenant filling a hall with liquid-cooled racks over several years wants the liquid path built for the end state and the air path still built for the start, so it can ramp liquid up and air down without returning to site. That overlap is real plant, really paid for, and stranded by design — it buys flexibility, not duty.',
      'Three things hold at once and the model keeps all three. Delivery capacity can exceed 100%. The hall never operates above 100%, because whatever mixture of loops carries it, the heat in the room is the IT load. And heat rejection is always 100% of the total IT cooling requirement — chillers, towers and the primary side are struck on the IT load and never on the overlapped delivery figure, because the heat leaving the building does not care which loop brought it to the plant room.',
      'So an overlap moves the equipment counts and the mechanical capex, and leaves the chiller duty alone. CDUs are counted off the liquid capacity and air handlers off the air capacity, each still carrying its own redundancy. Only the delivery share of the mechanical rate scales — the figure the model used is shown on the Architecture stage and on the workbook\u2019s Inputs sheet, and it is a labelled estimate meant to be replaced from your own bill of quantities, because it is the number the whole cost of an overlap turns on.',
      'Capacity below what the hall needs is an error, not a saving: the model reports the shortfall and does not reduce the cost. A total that covers the hall can still be split the wrong way — liquid capacity cannot cool a network rack and air capacity cannot cool a cold plate — so the two are checked separately against the heat already deployed on each path.',
      'A case built exactly to its load, and any case saved before these fields existed, prices exactly as it did before: the overlap is nil and the mechanical factor is exactly one.',
    ],
  },
  {
    heading: 'Conventions worth knowing',
    points: [
      'Loads are in kW, not MW. A 10 MW hall is 8000 + 2000, not 8 + 2.',
      'Construction costs are rates per MW. The funded cost build-up multiplies them by the IT load, so a $2M/MW shell on 10 MW is $20M.',
      'Land is a total in USD. It is the one cost that is not a rate.',
      'Soft cost and contingency are percentages of cost, not amounts. Typing 1500000 there means one and a half million percent.',
      'Zero is a real answer in three places: lease term 0 means a rolling book with no expiry, exit year 0 means hold to the horizon, and a covenant threshold of 0 means there is no covenant of that kind. None of the three is a missing input.',
      'Critical IT load, facility load, rack counts, installed plant, the PUE floor and the funded gearing are derived. If one looks wrong, the input behind it is what to change.',
      'Loop temperatures are yours. Changing the cooling topology will not overwrite them; there is an explicit button to seed typical values if you want them.',
      'A figure the model cannot compute reads n/a, never 0. No tariff means the energy cost is unknown; no quote means the package is unpriced, not free.',
      'Cooling capacities are percentages of the total IT cooling requirement, not of each other, and their sum may exceed 100%. Heat rejection stays at 100% of the IT load whatever they are set to.',
    ],
  },
  {
    heading: 'Reading the returns',
    body: [
      'Four IRRs are quoted, not one, because a case can look strong on one and fail on another. Levered includes debt, unlevered does not; "with TV" includes the sale proceeds, "without TV" is operations alone. A case that only clears the hurdle with terminal value is a case that depends on selling well.',
      'The exit multiple you enter is the reversionary one: what the asset fetches once its contracted run is over and the space has to find a tenant on the open market. Any lease still running at the sale is capitalised on top of that, at a tighter yield, because signed rent is safer than rent that has to be found. So the implied multiple the model reports reads above the one you typed by however much unexpired term the buyer is inheriting, and equals it exactly when the lease expires at the exit or the book is rolling. Compare the implied figure against a transaction comparable, not the one you entered.',
      'Development yield — stabilised EBITDA over total funded cost — is the cleanest comparison between schemes, because it carries no financing or exit assumption at all.',
      'Compare levelised revenue against levelised cost, never against the year-one contract price. The two levelised figures are struck on the same NPV basis; the headline price is not.',
      'The panel reports the return after the promote as well as before it, decomposed the way a monitoring team reads one: paid-in, TVPI, DPI and RVPI, with the share of the return that depends on the exit stated separately. A high TVPI that is nearly all RVPI has not returned anything yet.',
      'The value bridge accounts for the whole gain with nothing left over — every line is named, including the one that used to be an unexplained residual.',
    ],
  },
  {
    heading: 'What a lender will test, and how the model reads it',
    points: [
      'Debt is sized to the cover ratio, not chosen. You enter a gearing on 06 Assumptions; where the cover test will not carry it, 09 Financing says so and offers the figure the cash flow does support. A case the populate agent wrote is already sized, and the note beside the gearing names which of the two tests bound it.',
      'A covenant the model could not evaluate is reported as untested, not as cleared. A case whose horizon ends before the debt amortises has no stabilised cover to measure, and saying nothing would let it read as compliant.',
      'A case sized to its covenant sits on it: the cushion to that covenant is nil by construction, which is what sizing means rather than a defect. The cushion that carries information is the one to the lock-up, and headroom above it is bought by gearing below what cover supports.',
      'Cover, leverage, reserve tail, debt life, gearing and the return floors are each judged against a threshold you can edit. A threshold of zero switches that test off and is reported as not applicable rather than as a pass.',
      'Where a structure breaches a covenant the model offers both remedies — resize the debt, or move the covenant to what the structure achieves — because which is right is a commercial decision, not an arithmetic one. It will not offer a covenant below 1.00x, where the cash flow no longer covers its own service.',
    ],
  },
  {
    heading: 'When a number looks wrong',
    points: [
      'A total ten times your rate: check the IT load on 03 Architecture. The cost build-up names the multiplier it used.',
      'A whole sensitivity grid reading n/a: the page says why. Usually stabilised occupancy is zero, or the lease expires long before the horizon with no exit set.',
      'Rows in the sensitivity grid that barely move on lease term: check the unexpired term at the exit, not the term you entered. What a buyer pays for is the lease they inherit, so a term running well past the exit adds value only through the years still to run at the sale — real, but a fraction of the movement the terms inside the exit year show, because those pull the sale forward as well.',
      'Rows in the sensitivity grid that are exactly identical on lease term: expected on three of the six metrics, and the page now says which and why beside the grid. The two IRRs "without TV" exclude the sale, which is the only thing a lease longer than the holding period changes, so every term past the exit year is genuinely the same case. Development yield carries no exit and no financing at all, so it is flat on every row including the short ones. Minimum DSCR and the three measures carrying terminal value do respond. If a column is constant and no note explains it, that is a defect worth reporting.',
      'Capex far outside the benchmark band: check that soft cost and contingency are percentages.',
      'Gearing lower than you expected on a populated case: the cover test cut it. The field’s own note states the covenant it was sized to and what the ceiling would have cleared.',
      'A covenant showing as marginal on a case you have just sized: expected. Sizing lands cover on the covenant, so there is no headroom left against it.',
      'The export refusing to generate: the banner states the reason and nothing is written to disk.',
      'A failed check you cannot place: open the guided resolution beside it. It walks the specific inputs that drive that value, in the order that resolves it.',
    ],
  },
  {
    heading: 'How much of this is measured',
    body: [
      'The engine is run against randomised cases and checked against stated invariants rather than expected values, because nobody knows what a case they have not looked at should produce. A sweep runs on every change and no case has failed; what that bounds is modest — a few thousand cases bound the rate near one in six hundred — and it is stated that way deliberately, because zero failures in ten cases and zero in ten million are not the same claim. A campaign of over three million cases did once close with no invariant violated, below one in a million at 95% confidence, but it measured an engine from October 2026 and not this one, so it is history rather than a claim about what you are looking at.',
      'The debt sizing has a bounded run of its own, because it costs about nineteen model runs a case. It supports a weaker bound, and says so. That run earned its cost: it found a case where taking debt out made the cover ratio worse, because the worst year switches — so the sizing now verifies that the gearing it reports clears the covenant, rather than inferring it from an assumption that more debt always means less cover.',
      'Every clean result here was mutation-tested: the source is deliberately broken, one change at a time, to confirm each test catches its own mutation. A test suite that has never been shown to fail is not evidence.',
      'The workbook is recalculated and compared cell by cell against the engine, so a figure on screen and the same figure in Excel cannot disagree quietly.',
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
