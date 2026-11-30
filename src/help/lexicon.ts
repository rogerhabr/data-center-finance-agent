/**
 * Every input and output the model exposes, in one line each.
 *
 * `where` names the stage a term is entered or read on, so a definition is also
 * directions. Terms are worded as they appear on screen — a lexicon that renames
 * things is a second vocabulary to learn, not a help page. Where a label already exists
 * as a constant, the entry imports it rather than retyping it, so renaming the field on
 * screen cannot leave the lexicon describing a term nobody can find.
 */
import { COOLING_FIELD_LABEL, PUE_ANNUAL_LABEL, PUE_DESIGN_DAY_LABEL } from '../engine/reference.js';

export interface LexiconEntry {
  term: string;
  where: string;
  unit?: string;
  meaning: string;
}

export interface LexiconGroup {
  group: string;
  entries: LexiconEntry[];
}

export const LEXICON: LexiconGroup[] = [
  {
    group: 'New project — 01',
    entries: [
      { term: 'Fill to typical', where: '01 New project', meaning: 'Runs the populate agent: four decisions in, about eighty fields out, each carrying the basis it was written on.' },
      { term: 'Basis', where: 'throughout', meaning: 'Where a figure came from — published means read from a cited source, derived means computed from published values or physics, estimated means nobody publishes it and it is labelled as a guess wherever it appears.' },
      { term: 'Seeded field', where: '01 New project', meaning: 'A field the agent wrote rather than you. It says what it rests on and what would settle it, so a benchmark standing in for a priced position is visible as one.' },
      { term: 'Check', where: '01 New project', meaning: 'What to do before trusting a seeded figure. A benchmark rate per MW is not a quotation, and the check says so.' },
    ],
  },
  {
    group: 'Case grid — 02',
    entries: [
      { term: 'Case grid', where: '02 Case grid', meaning: 'Every input on the case down one page, in the order a greenfield project decides them, with its basis, source, settling document and author beside the value. The forms are where a discipline is worked through; the grid is where the whole case is read at once.' },
      { term: 'Ledger', where: '02 Case grid', meaning: 'The per-case record of where each figure came from. The populator, a form, Rodge and the document reader each record what they write; the reference register says what the reference values stand on, the ledger says what this case’s fields stand on.' },
      { term: 'Unrecorded', where: '02 Case grid', meaning: 'A field with no ledger entry — a case written before the ledger existed, or a reference default never written through it. A state of its own, shown as one: a missing record is not an estimate any more than a missing tariff is a tariff of nought.' },
      { term: 'Written by', where: '02 Case grid', meaning: 'Which agent wrote the figure and when: the populator, the document reader, Rodge, or by hand. A hand edit records no source, so it is an estimate until the person states one.' },
      { term: 'Record', where: '02 Case grid', meaning: 'States the basis and source of a figure in the person’s own words. A basis above an estimate with no source is refused, because a citation nobody can open is worse than a labelled guess.' },
    ],
  },
  {
    group: 'Architecture — 03',
    entries: [
      { term: 'Project name', where: '03 Architecture', meaning: 'Label for the case; used on the Cover sheet and in the exported file name.' },
      { term: 'Region', where: '03 Architecture', meaning: 'Market the case sits in — sets the reference tariff, land, pricing, tax, grid carbon and climate data.' },
      { term: 'Model horizon', where: '03 Architecture', unit: 'years', meaning: 'How many years the cash flows run from contract closing; everything after is ignored.' },
      { term: 'Size from platform', where: '03 Architecture', meaning: 'Optional shortcut that fills the load split from a known accelerator platform (GB300, Vera Rubin, Helios, TPU v7).' },
      { term: 'DLC racks — total load', where: '03 Architecture', unit: 'kW', meaning: 'Total IT power on liquid-cooled (DLC) racks — the compute itself.' },
      { term: 'DLC rack density', where: '03 Architecture', unit: 'kW/rack', meaning: 'Power per liquid rack; divides the DLC load into a rack count.' },
      { term: 'Air-cooled racks — total load', where: '03 Architecture', unit: 'kW', meaning: 'Total IT power on air-cooled racks — network, storage, management, anything not on cold plates.' },
      { term: 'Air rack density', where: '03 Architecture', unit: 'kW/rack', meaning: 'Power per air rack; typically 10–15 kW for support kit.' },
      { term: 'Critical IT load', where: 'header', unit: 'MW', meaning: 'DLC load plus air load. Derived, never typed — it is the multiplier behind every USD/MW cost you enter.' },
      { term: 'Target Uptime tier', where: '03 Architecture', meaning: 'Resilience level the client is asking for (I–IV); a check tests whether your redundancy choices actually deliver it.' },
      { term: 'Electrical redundancy', where: '03 Architecture', meaning: 'Spare capacity on UPS, generation and distribution (N, N+1, 4N/3, 2N…); raises installed plant and cost.' },
      { term: 'Mechanical redundancy', where: '03 Architecture', meaning: 'Spare capacity on chillers, pumps and heat rejection; independent of the electrical choice.' },
      { term: 'Liquid cooling — built for', where: '03 Architecture', unit: '% of IT load', meaning: 'The share of the IT load the liquid path is built to carry, as you state it. The plant is sized on the heat that share puts into the loop at the capture rate, which the note names with its basis.' },
      { term: 'Air cooling — built for', where: '03 Architecture', unit: '% of IT load', meaning: 'The share of the IT load the air path is built for, as you state it; with liquid it may exceed the rest, and the excess is spare fan-wall capacity for a ramp. Together with the liquid share it may exceed 100% — the IT load never does.' },
      { term: COOLING_FIELD_LABEL, where: '03 Architecture', meaning: 'Which liquid loop the DLC load uses — cold plate, immersion, or none. Sets the rack density ceiling, the PUE floor and the WUE. It does not set the air/liquid split: that is derived from the DLC and air load totals, so every option but "none" is already a hybrid.' },
      { term: PUE_ANNUAL_LABEL, where: '03 Architecture', unit: '×', meaning: 'Facility power over IT power, averaged across the year with the economiser contributing what the climate allows. Derived from the loop temperatures and the site design conditions, not typed. This is the figure energy cost is struck on.' },
      { term: PUE_DESIGN_DAY_LABEL, where: '03 Architecture', unit: '×', meaning: 'The same plant on the design day, when the economiser contributes nothing — higher than the annual figure, and the one the plant is sized for. Shown in the note beside the annual figure and on the workbook Inputs sheet.' },
      { term: 'Average IT utilisation', where: '03 Architecture', unit: '%', meaning: 'Average draw against contracted capacity — energy cost scales with this, revenue does not.' },
      { term: 'Design ambient dry-bulb', where: '03 Architecture', unit: '°C', meaning: 'Peak site air temperature the plant is sized for; drives how many hours a year free cooling is available.' },
      { term: 'TCS supply to cold plates', where: '03 Architecture', unit: '°C', meaning: 'Technology Cooling System — water temperature leaving the CDU into the chips.' },
      { term: 'TCS return from cold plates', where: '03 Architecture', unit: '°C', meaning: 'Water temperature coming back from the chips; the gap to supply sets the required flow.' },
      { term: 'FWS supply to CDU', where: '03 Architecture', unit: '°C', meaning: 'Facility Water System — chilled water into the CDU heat exchanger; must be colder than TCS supply or no heat moves.' },
      { term: 'Racks (pressure drop)', where: '03 Architecture', unit: 'kPa', meaning: 'Resistance across the cold plates in series and the rack manifold. The largest of the three, and the one that rises fastest with rack density.' },
      { term: 'CDU (pressure drop)', where: '03 Architecture', unit: 'kPa', meaning: 'Resistance across the secondary side of the liquid-to-liquid heat exchanger.' },
      { term: 'TCS distribution (pressure drop)', where: '03 Architecture', unit: 'kPa', meaning: 'Resistance around the loop itself — headers, drops, valves, strainers and fittings. Long runs and tight hall layouts push this up.' },
      { term: 'Pressure drop band', where: '03 Architecture', meaning: 'Low, Typical or High restriction, each scaled from the rack density being deployed; or Vendor figure to enter the number off a supplier\'s pressure-drop curve.' },
      { term: 'Pump set efficiency', where: '03 Architecture', unit: '%', meaning: 'Wire to water — pump hydraulic efficiency, motor and drive together. 65% is a good variable-speed set on its curve.' },
      { term: 'Total pump head', where: '03 Architecture', unit: 'kPa', meaning: 'The three pressure drops added. Also shown in metres of water, which is how a pump curve is read.' },
      { term: 'Pump draw', where: '03 Architecture', unit: 'kW', meaning: 'Flow times head divided by efficiency. This is the TCS pumping term in PUE — it used to be a flat 1.5% allowance that no input could move.' },
      { term: 'CDU nominal duty', where: '03 Architecture', unit: 'kW', meaning: 'Rated capacity of one CDU. Row-level units run 300 to 700 kW, hall-level units reach 2.5 MW. Sets how many are on duty and therefore the flow each passes.' },
      { term: 'Specific flow', where: '03 Architecture', unit: 'l/min/kW', meaning: 'Litres per minute per kilowatt of liquid heat — the figure a cold plate is quoted against. Set entirely by the loop delta: about 1.4 at 10°C, half that at 20°C.' },
      { term: 'Flow per DLC rack', where: '03 Architecture', unit: 'l/min', meaning: 'What one liquid rack draws. Derived as loop flow over rack count, so it stays right whether the density field means the full rack power or only its liquid share.' },
      { term: 'Flow per CDU', where: '03 Architecture', unit: 'm3/h', meaning: 'Water through each duty unit. Standby units bought by mechanical redundancy raise the installed count but pass no flow.' },
      { term: 'FWS return from CDU', where: '03 Architecture', unit: '°C', meaning: 'Facility water returning to the chillers; warmer returns buy more free-cooling hours.' },
      { term: 'FWS supply to CRAHs', where: '03 Architecture', unit: '°C', meaning: 'Chilled water into the air handlers serving the air-cooled racks.' },
      { term: 'FWS return from CRAHs', where: '03 Architecture', unit: '°C', meaning: 'Chilled water returning from the air handlers.' },
      { term: 'Delivery phases', where: '03 Architecture', meaning: 'How many tranches the IT load is built in; capex and revenue step in with each one.' },
      { term: 'Months between phase starts', where: '03 Architecture', unit: 'months', meaning: 'Gap between consecutive phases beginning construction.' },
      { term: 'Construction duration per phase', where: '03 Architecture', unit: 'months', meaning: 'Notice-to-proceed to COD for one phase; sets the capex spend curve and interest during construction.' },
      { term: 'Contract closing', where: '03 Architecture', meaning: 'Month zero of the model. Dates every cash flow, which is what the XIRR weights by; it does not change any total.' },
      { term: 'Construction spend curve', where: '03 Architecture', meaning: 'How the works are billed across the build months — an S-curve (light at each end, peaking mid-programme) or an even line. Same total, different timing, so it moves interest during construction and the return.' },
    ],
  },
  {
    group: 'Cost basis — 04',
    entries: [
      { term: 'Cost basis', where: '04 Cost basis', meaning: 'Which instrument prices the case: the four rates per MW, or the bill. Rates stay the default and stay available — before there are drawings to measure, a benchmark is more honest than a bill of guessed rates.' },
      { term: 'Shell and civil', where: '04 Cost basis', unit: 'USD/MW', meaning: 'Building, groundworks and structure, per MW of critical IT load.' },
      { term: 'Electrical plant', where: '04 Cost basis', unit: 'USD/MW', meaning: 'Transformers, switchgear, UPS, generators and distribution, per MW.' },
      { term: 'Mechanical plant', where: '04 Cost basis', unit: 'USD/MW', meaning: 'Chillers, pumps, CDUs, pipework and heat rejection, per MW.' },
      { term: 'Fit-out and commissioning', where: '04 Cost basis', unit: 'USD/MW', meaning: 'White space build, containment, testing and integrated systems commissioning, per MW.' },
      { term: "Design, PM and owner's cost", where: '04 Cost basis', unit: '% of direct', meaning: 'Consultants, project management, legal and internal cost, as a percentage — not an amount.' },
      { term: 'Contingency', where: '04 Cost basis', unit: '% of direct + soft', meaning: 'Allowance for what is not yet known, as a percentage of direct plus soft cost.' },
      { term: 'Land', where: '04 Cost basis', unit: 'USD total', meaning: 'Site acquisition, spent at contract closing — a total, not a rate per MW.' },
      { term: 'Regional cost index', where: '04 Cost basis', unit: '×', meaning: 'Multiplier on all direct cost for local labour and materials; 1.00 is the entered basis.' },
      { term: 'Direct cost', where: '04 Cost basis', meaning: 'Shell + electrical + mechanical + fit-out, after the regional index.' },
      { term: 'Interest during construction', where: '04 Cost basis', meaning: 'Interest accrued on drawn debt before revenue starts, capitalised into the funded cost.' },
      { term: 'Total funded cost', where: '04 Cost basis', meaning: 'Everything the project must raise: direct + indirects + land + IDC + fees. The denominator of the development yield.' },
    ],
  },
  {
    group: 'Bill of quantities — 05',
    entries: [
      { term: 'Bill of quantities', where: '05 Bill of quantities', meaning: 'The second instrument for direct cost, beside the four rates per MW. Forty-odd line items in four disciplines, priced per project. It is a working document until every line carries a rate.' },
      { term: 'Derived quantity', where: '05 Bill of quantities', meaning: 'A quantity the architecture already settles — fan walls, CRAHs, CDUs, installed tonnage, UPS and generator capacity — shown rather than typed, so the bill cannot disagree with the plant the model says is being built.' },
      { term: 'Rate basis', where: '05 Bill of quantities', meaning: 'What a priced line rests on, distinct from the published/derived/estimated basis used for reference data because a rate\u2019s provenance is a commercial fact rather than a question of literature: allowance, benchmark, measured, quoted or awarded. Required the moment a rate exists, and the three strongest need a vendor, project or QS reference named beside them — a quotation nobody can produce is an allowance.' },
      { term: 'Weakest basis', where: '05 Bill of quantities', meaning: 'The weakest basis among the priced lines, which is what the bill is worth. Quoting the strongest would flatter every bill ever assembled.' },
      { term: 'Committed share', where: '05 Bill of quantities', meaning: 'Share of priced value a counterparty has committed to — quoted or awarded. Struck on value, not line count: thirty-nine awarded lines and one allowance carrying half the money is a weak bill that counts well.' },
      { term: 'Stale rate', where: '05 Bill of quantities', meaning: 'A rate older than the staleness window. An undated rate is reported separately, because its age is unknown rather than current.' },
      { term: 'Unpriced line', where: '05 Bill of quantities', meaning: 'A line with no rate. Unpriced, not free: it makes its discipline total unknown rather than low, and it stops the bill driving the cost.' },
      { term: 'Implied cost per MW', where: '05 Bill of quantities', meaning: 'The priced bill over the IT load. Reported only when every line is priced, because a part-priced bill over the load reads exactly like a cost per MW and understates it by whatever is missing.' },
    ],
  },
  {
    group: 'Commercial — 06',
    entries: [
      { term: 'Contract price', where: '06 Assumptions', unit: '$/kW/month', meaning: 'Colocation rate per kW of contracted IT capacity per month — the headline commercial term.' },
      { term: 'Price escalation', where: '06 Assumptions', unit: '%/yr', meaning: 'Annual contractual uplift on the rate.' },
      { term: 'Stabilised occupancy', where: '06 Assumptions', unit: '%', meaning: 'Share of delivered capacity actually contracted once let up; at zero the case earns nothing whatever the price.' },
      { term: 'Lease-up basis', where: '06 Assumptions', meaning: 'Whether those months are rent conceded free on a fully committed hall, or the time a multi-tenant hall takes to fill. The same number describes two very different deals.' },
      { term: 'Free rent conceded', where: '06 Assumptions', unit: 'months', meaning: 'Months given rent-free from COD instead of discounting the rate. Capacity is committed and running throughout — only the invoice waits.' },
      { term: 'Lease-up period', where: '06 Assumptions', unit: 'months', meaning: 'Under progressive absorption, the time from COD to stabilised occupancy as tenants are signed.' },
      { term: 'COD', where: 'throughout', meaning: 'Commercial Operation Date — the month a phase is built, commissioned and available to serve load. Your RFS. Opex, depreciation, debt amortisation and the lease term all start here.' },
      { term: 'Billed capacity', where: 'Cashflow sheet', unit: 'MW', meaning: 'Capacity actually being invoiced. Equal to contracted capacity except during conceded free rent, when it is zero.' },
      { term: 'Lease term', where: '06 Assumptions', unit: 'years', meaning: 'Contract length from each phase COD; capacity rolls off at expiry. Zero means a rolling book with no fixed expiry.' },
      { term: 'Churn', where: '06 Assumptions', unit: '%/yr', meaning: 'Capacity assumed permanently unlet each year.' },
      { term: 'Energy recharge', where: '06 Assumptions', unit: '%', meaning: 'Share of the power bill passed through to tenants; 100% makes energy cost margin-neutral.' },
    ],
  },
  {
    group: 'Energy and operating cost — 06',
    entries: [
      { term: 'Delivered tariff', where: '06 Assumptions', unit: '$/kWh', meaning: 'All-in power price including transmission and levies.' },
      { term: 'Tariff escalation', where: '06 Assumptions', unit: '%/yr', meaning: 'Annual increase in the power price.' },
      { term: 'Grid carbon intensity', where: '06 Assumptions', unit: 'kg CO₂e/kWh', meaning: 'Emissions per unit of grid electricity; drives the scope 2 figure.' },
      { term: 'Carbon price', where: '06 Assumptions', unit: '$/tonne', meaning: 'Cost applied to those emissions; zero if the market has no carbon charge.' },
      { term: 'Water cost', where: '06 Assumptions', unit: '$/MW/yr', meaning: 'Make-up water for evaporative heat rejection, per MW of IT load.' },
      { term: 'Site operations staff', where: '06 Assumptions', unit: '$/MW/yr', meaning: 'The shift team that runs the hall, per MW of delivered capacity. Security and the FM contract are separate lines, so keep this one to the operations headcount.' },
      { term: 'Facilities management', where: '06 Assumptions', unit: '$/MW/yr', meaning: 'The hard-services contract holding the M&E. Planned maintenance buys the parts; this buys the people and the management wrapper.' },
      { term: 'Security', where: '06 Assumptions', unit: '$/MW/yr', meaning: 'Manned guarding, access control and monitoring. Separate because a tenant requirement can move it a long way on its own.' },
      { term: 'Additional site staff', where: '06 Assumptions', unit: '$/yr', meaning: 'Flat headcount over the per-MW team — a resident engineer or contractual site manager. Does not halve when a phase slips.' },
      { term: 'Land lease', where: '06 Assumptions', unit: '$/yr', meaning: 'Ground rent on a leasehold site, charged from year one rather than from COD. Zero on freehold, where the land is capex instead.' },
      { term: 'Management fee', where: '06 Assumptions', unit: '% of revenue', meaning: 'Asset or platform management, on earned revenue only — never on recovered energy.' },
      { term: 'Planned maintenance', where: '06 Assumptions', unit: '% of capex/yr', meaning: 'Annual maintenance as a percentage of capex actually deployed.' },
      { term: 'Insurance', where: '06 Assumptions', unit: '% of capex/yr', meaning: 'Property and liability cover as a percentage of deployed capex.' },
      { term: 'Corporate overhead', where: '06 Assumptions', unit: '% of revenue', meaning: 'Head-office recharge to the project.' },
      { term: 'Sustaining capex', where: '06 Assumptions', unit: '% of deployed capex', meaning: 'Ongoing replacement spend; sits below EBITDA and reduces cash, not earnings. Struck on deployed plant, on the same base as planned maintenance — a compressor costs what it costs whether the hall is half let or full.' },
      { term: 'Operating cost escalation', where: '06 Assumptions', unit: '%/yr', meaning: 'Annual uplift applied to operating costs.' },
      /*
       * No bare 'PUE' entry. There was one here, defining the same quantity as the stage-03
       * entry in different words, and the two together are what made the help ambiguous:
       * "what is PUE" resolved to this one and "what is power usage effectiveness" to the
       * other, so one question had two answers pointing at two places. The output figure is
       * the annual one, which the Architecture group now defines; the spoken alias in
       * `explain.ts` sends the bare word there.
       */
      { term: 'WUE', where: 'output', unit: 'L/kWh', meaning: 'Water Usage Effectiveness — litres consumed per kWh of IT energy.' },
      { term: 'Free-cooling hours', where: 'output', unit: 'h/yr', meaning: 'Hours a year the chillers can be off or part-loaded because ambient is cold enough; computed from ASHRAE bin data and your loop temperatures.' },
    ],
  },
  {
    group: 'Financing and returns — 06',
    entries: [
      { term: 'Debt / equity', where: '06 Assumptions', unit: '% debt', meaning: 'Gearing — debt share of total funded cost. You enter debt; equity is the remainder.' },
      { term: 'Interest rate', where: '06 Assumptions', unit: '%/yr', meaning: 'All-in cost of debt including margin.' },
      { term: 'Debt tenor', where: '06 Assumptions', unit: 'years', meaning: 'Repayment period from COD; shorter tenor means heavier annual debt service and lower DSCR.' },
      { term: 'Arrangement fee', where: '06 Assumptions', unit: '%', meaning: 'Up-front lender fee on committed debt, capitalised into funded cost — so it also appears in the 04 Cost basis build-up, alongside capitalised interest.' },
      { term: 'DSCR covenant', where: '06 Assumptions', unit: '×', meaning: 'Cash available for debt service over debt service, at the level a breach is measured against. Debt is sized *to* it rather than chosen and checked against it, so raising it lowers the gearing the case can carry.' },
      { term: 'Corporate tax rate', where: '06 Assumptions', unit: '%', meaning: 'Tax on profit after depreciation, with losses carried forward.' },
      { term: 'Shell depreciation life', where: '06 Assumptions', unit: 'years', meaning: 'Straight-line life for building and civil works.' },
      { term: 'M&E depreciation life', where: '06 Assumptions', unit: 'years', meaning: 'Straight-line life for mechanical, electrical and fit-out — shorter than shell.' },
      { term: 'Discount rate', where: '06 Assumptions', unit: '%', meaning: 'Rate used to discount project cash flows to NPV.' },
      { term: 'Exit year', where: '06 Assumptions', unit: 'year', meaning: 'Year the asset is assumed sold; cash flows stop there. Zero means hold to the horizon.' },
      { term: 'Exit EBITDA multiple', where: '06 Assumptions', unit: '×', meaning: 'Sale price as a multiple of that year’s EBITDA — the terminal value driver.' },
      { term: 'Tax on exit proceeds', where: '06 Assumptions', unit: '%', meaning: 'Tax charged on the sale, deducted before debt is repaid.' },
    ],
  },
  {
    group: 'Returns, discount rates and the exit',
    entries: [
      { term: 'Contracted capacity', where: '11 Review', unit: 'MW', meaning: 'Delivered capacity actually under contract in a given year — online MW × occupancy, net of churn and expiry.' },
      { term: 'Levered IRR (with TV)', where: '11 Review', unit: '%', meaning: 'Return to equity including sale proceeds — the number an equity sponsor quotes.' },
      { term: 'Levered IRR (without TV)', where: '11 Review', unit: '%', meaning: 'Return to equity on operating cash alone; strips out any reliance on selling well.' },
      { term: 'Unlevered IRR (with TV)', where: '11 Review', unit: '%', meaning: 'Return on total project cost before financing — compares assets, not capital structures.' },
      { term: 'Unlevered IRR (without TV)', where: '11 Review', unit: '%', meaning: 'Project return from operations alone; the most conservative of the four.' },
      { term: 'Levered XIRR (dated)', where: '11 Review', unit: '%', meaning: 'The equity return struck on dated monthly cash rather than year-end annual cash. Same money, real timing — it is the more precise figure, and the gap to the annual IRR is the size of the year-end assumption.' },
      { term: 'Unlevered XIRR (dated)', where: '11 Review', unit: '%', meaning: 'The project return on the same dated monthly basis.' },
      { term: 'WACC', where: '06 Assumptions', unit: '%', meaning: 'Weighted average cost of capital — gearing x the after-tax cost of debt, plus the equity share x the cost of equity. What this capital structure costs to fund.' },
      { term: 'Discount rate basis', where: '06 Assumptions', meaning: 'Whether the NPV is struck at the derived WACC or at a rate you type. Derive it unless you are applying a committee hurdle, which sits above the WACC on purpose.' },
      { term: 'Cost of equity', where: '06 Assumptions', unit: '%', meaning: 'The return equity requires. The only term of the WACC the model cannot infer — gearing, cost of debt and tax are already inputs.' },
      { term: 'Debt service reserve', where: '06 Assumptions', unit: 'months', meaning: 'Months of the next year\'s debt service the lender requires held in a reserve account (DSRA). 6 and 12 are the usual asks; 0 means the facility carries none.' },
      { term: 'Cash trapped at peak', where: '06 Assumptions', unit: 'USD', meaning: 'The most the reserve ever holds. It is filled out of operating cash before any distribution — so the first revenue goes to the lender\'s account, not the sponsor — and released back to equity as the debt amortises or on a sale.' },
      { term: 'Required balance', where: '13 Excel model', unit: 'USD', meaning: 'On the Cashflow sheet: what the reserve must hold at each year end, being the stated months of the following year\'s debt service.' },
      { term: 'Cash trapped in the reserve', where: '13 Excel model', unit: 'USD', meaning: 'The year-on-year change in the reserve balance — a deposit equity does not receive, or a release or draw that it does. Subtracted from equity cash flow and nowhere else, so it never touches DSCR or the project return.' },
      { term: 'Monthly sheet', where: '13 Excel model', meaning: 'One row per month, dated: capex, debt drawn, revenue, opex, tax, debt service and both cash flows. Twelve rows sum back to the Cashflow year. It is what the workbook XIRR reads.' },
      { term: 'Development yield', where: '11 Review', unit: '%', meaning: 'Stabilised EBITDA over total funded cost — the yield on cost, before any exit assumption.' },
      { term: 'Build multiple', where: '11 Review', unit: '×', meaning: 'Total funded cost over stabilised EBITDA; the inverse of development yield.' },
      { term: 'Project NPV', where: '11 Review', unit: 'USD', meaning: 'Present value of project cash flows at the discount rate; positive means it clears the hurdle.' },
      { term: 'Equity MOIC', where: '11 Review', unit: '×', meaning: 'Multiple on invested capital — total cash back over cash in, ignoring timing.' },
      { term: 'Equity payback', where: '11 Review', unit: 'years', meaning: 'Years until cumulative equity cash flow turns positive.' },
      { term: 'Minimum DSCR', where: '11 Review', unit: '×', meaning: 'Worst annual debt service cover across the term; the number lenders size against.' },
      { term: 'Average DSCR', where: '11 Review', unit: '×', meaning: 'Mean cover over the debt term; a healthy average can still hide a breach year.' },
      { term: 'CFADS', where: 'Cashflow sheet', unit: 'USD', meaning: 'Cash Flow Available for Debt Service — EBITDA less tax and sustaining capex.' },
      { term: 'DSCR', where: 'Cashflow sheet', unit: '×', meaning: 'CFADS divided by that year’s debt service; below 1.00 means the year cannot pay its own debt.' },
      { term: 'EBITDA', where: '11 Review', unit: 'USD', meaning: 'Revenue less operating cost, before interest, tax, depreciation and amortisation.' },
      { term: 'Terminal value', where: '11 Review', unit: 'USD', meaning: 'Exit-year EBITDA × exit multiple, taxed, less debt outstanding — the equity proceeds on sale.' },
      { term: 'Levelised cost', where: '11 Review', unit: '$/kW/month', meaning: 'What a contracted kW must earn every month to cover capex and retained opex over the life. Carries no credit for the exit, so it describes the asset rather than the buyer.' },
      { term: 'Levelised revenue', where: '11 Review', unit: '$/kW/month', meaning: 'NPV of colocation revenue on the same basis; compare it against levelised cost, not against the year-1 price.' },
      { term: 'Funded cost per MW', where: '04 Cost basis', unit: 'USD/MW', meaning: 'Total funded cost divided by critical IT load — the number benchmarked against the market band.' },
    ],
  },
  {
    group: 'Engineering outputs',
    entries: [
      { term: 'Facility load', where: '03 Architecture', unit: 'MW', meaning: 'IT load × PUE — what the grid connection must actually carry.' },
      { term: 'UPS capacity', where: '03 Architecture', unit: 'MW', meaning: 'Installed UPS after applying the electrical redundancy factor.' },
      { term: 'Installed cooling', where: '03 Architecture', unit: 'tons', meaning: 'Heat rejection plant actually installed, after mechanical redundancy.' },
      { term: 'CDU approach', where: '03 Architecture', unit: '°C', meaning: 'Temperature gap across the CDU heat exchanger; too small and the loop cannot move the heat.' },
      { term: 'White space', where: '03 Architecture', unit: 'm²', meaning: 'Technical floor area occupied by racks.' },
      { term: 'Power density', where: '03 Architecture', unit: 'kW/m²', meaning: 'IT load per square metre of white space.' },
      { term: 'Tier equivalent', where: '03 Architecture', meaning: 'Uptime tier your redundancy choices actually support — the lower of the electrical and mechanical sides.' },
      { term: 'Concurrently maintainable', where: 'checks', meaning: 'Any component can be taken out for service without dropping critical load; the Tier III threshold.' },
      { term: 'Final COD month', where: '03 Architecture', meaning: 'Month the last phase reaches commercial operation.' },
    ],
  },
  {
    group: 'Sensitivity — 10',
    entries: [
      { term: 'Across the top →', where: '10 Sensitivity', meaning: 'The input varied along the grid columns.' },
      { term: 'Down the side ↓', where: '10 Sensitivity', meaning: 'The input varied down the grid rows.' },
      { term: 'Break-even target', where: '10 Sensitivity', meaning: 'The metric value to solve for; the model finds the column-axis value that reaches it.' },
      { term: 'Capex index', where: '10 Sensitivity', unit: '×', meaning: 'Multiplier stress on all direct cost — 1.2 tests a 20% overrun.' },
      { term: 'n/a', where: '10 Sensitivity', meaning: 'That combination has no solvable answer — usually no revenue, or a lease expiring long before the horizon with no exit.' },
    ],
  },
  {
    group: 'Programme — 07',
    entries: [
      { term: 'Baseline', where: '07 Programme', meaning: 'The seventeen-activity critical path network the model writes for you, calibrated so its commercial operation dates match the ones the cash flow already uses. A starting point to change, not an answer.' },
      { term: 'Critical path', where: '07 Programme', unit: 'work days', meaning: 'The chain of activities with no float. Shortening anything off it does not move the end date.' },
      { term: 'Total float', where: '07 Programme', unit: 'work days', meaning: 'How long an activity can slip before it delays the project end. Zero means it is on the critical path.' },
      { term: 'Free float', where: '07 Programme', unit: 'work days', meaning: 'How long an activity can slip before it delays its own successor — always less than or equal to total float.' },
      { term: 'Negative float', where: '07 Programme', unit: 'work days', meaning: 'The programme cannot meet a must-finish-by date. The figure is how much time has to be found, not a warning.' },
      { term: 'Driving path', where: '07 Programme', meaning: 'The activities actually pushing the end date, listed in the order they occur, so the first row is where to start.' },
      { term: 'XER export', where: '07 Programme', meaning: 'The baseline as a Primavera P6 exchange file. Open it in P6, change it, and import your own back — the model reads the contractor’s programme in preference to its own.' },
    ],
  },
  {
    group: 'Procurement and TARPS — 08',
    entries: [
      { term: 'Package', where: '08 Procurement', meaning: 'A scope of supply bought as one order — chillers, switchgear, CDUs. Carries a budget, the quotes received and the award.' },
      { term: 'TARPS', where: '08 Procurement', meaning: 'Tracking and reporting procurement schedule: every package’s dates worked backwards from the day it is needed on site to the day its requisition must be raised.' },
      { term: 'Requisition date', where: '08 Procurement', meaning: 'The last day the buying can start and still make the installation date. A date already passed is reported with the float lost, not hidden.' },
      { term: 'FAT', where: '08 Procurement', meaning: 'Factory acceptance test — witnessed at the works before shipment. It sits inside the manufacturing window, not after it.' },
      { term: 'Procurement float', where: '08 Procurement', unit: 'work days', meaning: 'Days between today and the requisition date. Negative means the package is already late before anybody has ordered anything.' },
      { term: 'Gating activity', where: '08 Procurement', meaning: 'The programme activity a package has to arrive for. It is what sets the on-site date the whole schedule is worked back from.' },
    ],
  },
  {
    group: 'Covenants a lender tests — 09',
    entries: [
      { term: 'Distribution lock-up', where: '09 Financing', unit: '×', meaning: 'Cover below which cash is trapped instead of paid out to equity. Below the DSCR covenant, so it bites first — and on a case sized to its covenant, it is the cushion that carries information.' },
      { term: 'Sized gearing', where: '09 Financing', unit: '%', meaning: 'The lower of your ceiling and what the cash flow carries at the stated covenant. The note says which of the two bound it.' },
      { term: 'Untested covenant', where: '09 Financing', meaning: 'The case has no stabilised period carrying debt service, so the cover ratio cannot be computed and the covenant was never applied. Reported as untested, never as cleared.' },
      { term: 'ICR', where: '09 Financing', unit: '×', meaning: 'Interest cover: cash available for debt service over interest alone, ignoring principal.' },
      { term: 'LLCR', where: '09 Financing', unit: '×', meaning: 'Loan life cover: the present value of cash to loan maturity over debt outstanding.' },
      { term: 'PLCR', where: '09 Financing', unit: '×', meaning: 'Project life cover: the same measure run to the end of the project rather than to maturity.' },
      { term: 'Reserve tail', where: '09 Financing', unit: 'years', meaning: 'Years the project runs on after the debt is repaid. Lenders want the asset to outlive the loan.' },
      { term: 'Weighted average life', where: '09 Financing', unit: 'years', meaning: 'Principal-weighted average time the debt is outstanding — a measure of how quickly it amortises.' },
      { term: 'Marginal', where: '09 Financing', meaning: 'Clears its threshold by less than five per cent. A case sized to its covenant reads marginal against that covenant by construction, which is what sizing means.' },
      { term: 'Not applicable', where: '09 Financing', meaning: 'The test does not apply — no debt drawn, or the threshold set to zero. Distinct from a pass, and never counted as one.' },
    ],
  },
  {
    group: 'The expert panel — 12',
    entries: [
      { term: 'Contested quantity', where: '12 Expert panel', meaning: 'A figure two disciplines compute differently from the same case. Shown as a disagreement with what the gap costs, rather than resolved silently in favour of one of them.' },
      { term: 'Hand-off', where: '12 Expert panel', meaning: 'A figure one discipline needs from another. Each specialist lists what it consumes and what it produces, so a missing input has an owner.' },
      { term: 'Verdict', where: '12 Expert panel', meaning: 'Clear, conditional, blocked or pending, per discipline. The panel is only as strong as its weakest leg, and a blocked discipline blocks the case.' },
      { term: 'TVPI / DPI / RVPI', where: '12 Expert panel', unit: '×', meaning: 'Total value, distributions and residual value, each over paid-in capital. TVPI is DPI plus RVPI; a high TVPI that is nearly all RVPI has returned nothing yet.' },
      { term: 'Exit dependence', where: '12 Expert panel', unit: '%', meaning: 'The share of total value that is still unrealised — RVPI over TVPI. How much of the case rests on selling well.' },
      { term: 'WALE at exit', where: '12 Expert panel', unit: 'years', meaning: 'Weighted average unexpired lease term on the day of sale, across the tranches still let. A ten-year lease on an asset sold in year ten has about three years left, because the phases came on stream across the build.' },
      { term: 'After the promote', where: '12 Expert panel', meaning: 'The return once the carried interest is paid. Gross of fund-level fees, which this model does not carry — so it is not a limited partner’s net.' },
      { term: 'NVIDIA MEP requirements', where: '12 Expert panel', meaning: 'The vendor’s mechanical, electrical and plumbing requirements for the selected platform. Reported as unchecked until the figures are read from the documents — compliance is unknown rather than assumed.' },
    ],
  },
];

/** Flat list for searching. */
export const LEXICON_ENTRIES: Array<LexiconEntry & { group: string }> = LEXICON.flatMap((g) =>
  g.entries.map((e) => ({ ...e, group: g.group })),
);
