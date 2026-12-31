/**
 * What a check is called out loud.
 *
 * Every check and finding carries a `label`: the title the platform prints on the panel,
 * written for a column heading and a reviewer's eye. "Minimum DSCR above covenant" is exact,
 * searchable, and not a thing anybody has ever said. The voice used to read those titles
 * verbatim, in lists, after every answer, which is where the machine was heard.
 *
 * The spoken name is DERIVED from the title rather than written beside it, so a new check
 * arrives with a name without anyone remembering to supply one, and the rule is small enough
 * to read: expand the acronyms a person would not say, drop the qualifier a column heading
 * needs and a sentence does not ("plausible", "within lender appetite"), and put an article
 * on the front. Where the rule still produces something nobody would say, `BY_ID` holds the
 * phrase a person would, keyed by the check's own id so it survives a relabel. The test in
 * `saidNames.test.ts` runs every label the engine and the panel can produce through this and
 * holds the result to a bar — short, no spelled acronym, no heading-word — so a title that
 * falls through unsaid fails a test rather than reaching an ear.
 *
 * The label itself is untouched and still shown: the eye gets the exact title, the ear gets
 * the name. Nothing is hidden, only said differently.
 */

/** A phrase nobody would say, keyed by the bare id (the `check:` or discipline prefix stripped). */
const BY_ID: Readonly<Record<string, string>> = {
  /* engine checks */
  'redundancy-vs-tier': 'concurrent maintainability on both sides',
  'redundancy-balance': 'whether electrical and mechanical redundancy match',
  'liquid-fraction-vs-topology': 'the liquid share against the topology',
  'cdu-approach': 'the approach across the CDU',
  'tcs-delta': 'the technology loop temperature rise',
  'fws-air-delta': 'the air side water temperature rise',
  'free-cooling': 'the free cooling hours',
  'plant-carries-design-day': 'whether the plant carries the design day',
  'air-handler-redundancy': 'the fan wall redundancy',
  'electrical-room-cooling': 'the electrical room cooling',
  'boq-priced-for-cost-basis': 'whether the big packages are priced',
  'boq-basis-declared': 'what the priced rates rest on',
  'boq-rates-current': 'how recent the priced rates are',
  'cooling-capacity-covers-hall': 'whether the cooling covers the hall',
  'cooling-capacity-vs-deployed': 'whether each cooling path carries its load',
  'heat-rejection-at-total-it': 'the heat rejection basis',
  'capex-financing-closes': 'the construction financing',
  'price-vs-levelised-cost': 'whether the price clears the cost',
  'build-inside-horizon': 'whether the last phase opens in time',
  'tenor-vs-horizon': 'the debt tenor against the horizon',
  'dsra-funded': 'the reserve account',
  'discount-vs-wacc': 'the discount rate you entered',
  'return-without-terminal-value': 'the return without the terminal value',
  'capex-vs-market': 'the capex against the market',
  'price-vs-market': 'the price against the market',
  'tariff-vs-market': 'the tariff against the regulated rate',
  'exit-multiple-vs-market': 'the exit multiple against the evidence',
  'occupancy-vs-market': 'the room left for vacancy',
  'dsra-vs-market': 'the reserve against market size',
  'margin-drift': 'whether price and cost escalate together',
  'covenant-headroom': 'the headroom over the covenant',
  'nvidia-requirements': 'the NVIDIA requirements for the platform',
  'lease-term-vs-exit': 'whether the lease runs to the exit',
  'debt-tenor-vs-lease-term': 'the debt against the lease term',
  'debt-repaid-in-horizon': 'whether the debt is repaid in time',
  'reaches-stabilised': 'whether it fills before the lease ends',
  /* electrical */
  'elec-cooling-share': 'the electrical share serving cooling',
  'elec-distribution-density': 'the rack density on the distribution',
  'elec-genset-loading': 'the generator loading',
  'elec-intake': 'the incoming capacity against the load',
  'elec-ups-sizing': 'the UPS sizing',
  /* mechanical */
  'mech-design-day': 'whether the design day matches the site',
  'mech-installed-duty': 'the installed heat rejection',
  /* financial */
  'pe-covenant-cushion': 'the cash flow cushion',
  'pe-dpi-rvpi': 'the cash returned so far',
  'pe-j-curve': 'the J curve',
  'pe-net-of-promote': 'the return after the promote',
  'pmo-to-financial': 'the schedule against the phasing',
  /* procurement */
  'proc-committed': 'the committed spend against the programme',
  'proc-empty': 'whether a bill of quantities is loaded',
  'proc-long-lead-exposure': 'the long lead exposure',
  'proc-tarps-planning-lead-times': 'the dates on a planning lead time',
  'proc-tarps-tight': 'the packages with tight tender cover',
  /* programme */
  'pmo-first-revenue': 'the time from closing to first capacity',
  'pmo-no-baseline': 'whether a delivery programme is loaded',
  'pmo-vs-model': 'the programme against the phasing',
};

/**
 * Acronyms a person says as a word or a phrase, never letter by letter.
 *
 * WACC is not here: the trade says "wack", and the speech layer already does.
 */
const EXPAND: readonly (readonly [RegExp, string])[] = [
  [/\bMinimum DSCR\b/, 'debt cover'],
  [/\bDSCR\b/g, 'debt cover'],
  [/\bIRR\b/g, 'return'],
  [/\bEBITDA\b/g, 'operating'],
  [/\bCOD\b/g, 'go-live date'],
  [/\bCOP\b/g, 'efficiency'],
  [/\bMW\b/g, 'megawatt'],
];

/** What a column heading needs and a sentence does not. */
const QUALIFIERS: readonly (readonly [RegExp, string])[] = [
  [/ (plausible|workable)$/, ''],
  [/ within (benchmark band|cooling envelope|lender appetite)$/, ''],
  [/ achievable for /, ' for the '],
  [/ consistent with climate band$/, ' against the climate'],
  [/ above (the )?/, ' against the '],
];

/** Words a phrase can open on without an article in front. */
const OPENS_ITSELF = /^(the|a|an|what|how|whether|when|where|each|every|which|who)\b/i;

/** The id as the registries spell it, whichever prefix the agenda put on it. */
const bare = (id: string): string => id.replace(/^(check|electrical|mechanical|financial|pmo|procurement):/, '');

/** The derivation alone, with no table behind it; exported so the test can show where it falls short. */
export function derivedName(label: string): string {
  let s = label.trim();
  for (const [from, to] of EXPAND) s = s.replace(from, to);
  for (const [from, to] of QUALIFIERS) s = s.replace(from, to);
  /* Lower the first letter unless it opens on an acronym that is kept, like "UPS". */
  s = s.replace(/^[A-Z](?![A-Z])/, (c) => c.toLowerCase());
  return OPENS_ITSELF.test(s) ? s : `the ${s}`;
}

/** What this check is called when spoken: a noun phrase that fits "that cleared X" and "I'd start with X". */
export function spokenName(id: string, label: string): string {
  return BY_ID[bare(id)] ?? derivedName(label);
}
