/**
 * One taxonomy for every review layer, so a finding can be scored.
 *
 * The audit has four layers — the engine's design checks, the lender criteria,
 * the integrity identities, and Claude's review — and without a shared vocabulary
 * there is no way to say whether any of them caught a given problem. Every
 * finding from every layer carries one of these tags; the evaluation
 * (scripts/audit-eval) seeds a defect, says which tags would count as catching
 * it, and measures each layer against that.
 *
 * Self-contained (no imports) so it loads in a serverless function.
 */

export const AUDIT_TAGS = [
  'data-integrity',
  'exit-valuation',
  'returns',
  'covenant',
  'debt-structure',
  'reserve',
  'horizon',
  'revenue-pricing',
  'occupancy',
  'capex',
  'energy-pue',
  'opex',
  'tax',
  'technical-design',
] as const;

export type AuditTag = (typeof AUDIT_TAGS)[number];

/** Engine design checks (src/engine/checks.ts) by id. */
export const CHECK_TAGS: Record<string, AuditTag> = {
  'air-handler-redundancy': 'technical-design',
  'build-inside-horizon': 'horizon',
  'capex-benchmark': 'capex',
  'capex-financing-closes': 'capex',
  'cdu-approach': 'technical-design',
  'debt-repaid-in-horizon': 'debt-structure',
  'debt-tenor-vs-lease-term': 'debt-structure',
  'density-vs-cooling': 'technical-design',
  'discount-vs-wacc': 'returns',
  'dscr-covenant': 'covenant',
  'dsra-funded': 'reserve',
  'ebitda-margin': 'opex',
  'free-cooling': 'energy-pue',
  'fws-air-delta': 'technical-design',
  gearing: 'covenant',
  'indirects-plausible': 'capex',
  'irr-vs-hurdle': 'returns',
  'lease-term-vs-exit': 'exit-valuation',
  'liquid-fraction-vs-topology': 'technical-design',
  'price-vs-levelised-cost': 'revenue-pricing',
  'pue-vs-climate': 'energy-pue',
  'pue-vs-topology': 'energy-pue',
  // Replaces 'pue-vs-loops', which compared an entered PUE against the derived one and
  // went when the entered figure did. Tagged technical-design rather than energy-pue
  // because what it judges is installed plant: whether the generators and the incomer
  // carry the design-day draw. The energy line is costed on the annual figure and is not
  // what this check is about.
  'plant-carries-design-day': 'technical-design',
  'reaches-stabilised': 'occupancy',
  'redundancy-balance': 'technical-design',
  'redundancy-vs-tier': 'technical-design',
  'return-without-terminal-value': 'exit-valuation',
  'tcs-delta': 'technical-design',
  'tenor-vs-horizon': 'debt-structure',
  'tier-target': 'technical-design',
  // Plausibility (src/engine/plausibility.ts)
  'price-vs-market': 'revenue-pricing',
  'tariff-vs-market': 'energy-pue',
  'tax-vs-statute': 'tax',
  'capex-vs-market': 'capex',
  'exit-multiple-vs-market': 'exit-valuation',
  'occupancy-vs-market': 'occupancy',
  'dsra-vs-market': 'reserve',
  'margin-drift': 'opex',
  'covenant-headroom': 'covenant',
};

/** Lender criteria (src/engine/financing.ts) by id. */
export const CRITERION_TAGS: Record<string, AuditTag> = {
  'dscr-covenant': 'covenant',
  'dscr-lockup': 'covenant',
  icr: 'covenant',
  llcr: 'covenant',
  plcr: 'covenant',
  gearing: 'covenant',
  'debt-to-ebitda': 'covenant',
  'reserve-tail': 'debt-structure',
  'debt-life': 'debt-structure',
  'equity-irr': 'returns',
  'development-yield': 'returns',
};

/** Integrity identities (api/_lib/integrity.ts) by id. */
export const INTEGRITY_TAGS: Record<string, AuditTag> = {
  'horizon-covers-build': 'horizon',
  'uses-drawn': 'data-integrity',
  'sources-uses': 'data-integrity',
  'debt-drawn': 'data-integrity',
  'equity-injection': 'data-integrity',
  'debt-rollforward': 'data-integrity',
  'debt-service': 'data-integrity',
  'debt-repaid': 'debt-structure',
  ebitda: 'data-integrity',
  cfads: 'data-integrity',
  'equity-cash': 'data-integrity',
  tax: 'tax',
  dsra: 'reserve',
  'tv-dominance': 'exit-valuation',
  'irr-defined': 'returns',
};
