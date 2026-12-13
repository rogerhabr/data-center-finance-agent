import type { RefFormat } from '../agent/valueRef.js';
import type { ModelResults } from '../engine/types.js';
import type { Quantity } from './figureGate.js';

/**
 * The headline figures the case chat states without a tool call, read from the engine.
 *
 * Restored from the removed voice registry. Each figure has a fixed sentence around it so
 * the summary the model reads already says what a figure is, and a figure the gate can
 * check comes out in a form the gate accepts.
 *
 * `zeroMeansUnset` is set only where zero cannot be a real value (a facility cannot cost
 * nothing or hold no racks), so an unentered input is said as not set rather than as zero.
 * It is NOT set on figures that can be zero or negative, such as an NPV or an IRR.
 */
export interface MetricQuery {
  key: string;
  /** How the question gets asked. Kept for the eval set; the chat does not route on it. */
  phrases: readonly string[];
  /** Dotted path into `ModelResults`. */
  path: string;
  format: RefFormat;
  /** The sentence around the figure. Contains no digits. */
  lead: string;
  tail?: string;
  zeroMeansUnset?: true;
  unsetBecause?: string;
}

export const METRICS: readonly MetricQuery[] = Object.freeze([
  {
    key: 'itLoad',
    phrases: ['total it load', 'critical it load', 'it load', 'critical load', 'it capacity', 'how many megawatts', 'how big is the hall', 'size of the hall'],
    path: 'architecture.deployment.totalItKw',
    format: 'kw',
    lead: 'The critical IT load is ',
    zeroMeansUnset: true,
    unsetBecause: 'no liquid or air load has been entered yet',
  },
  {
    key: 'minDscr',
    phrases: ['minimum dscr', 'min dscr', 'lowest dscr', 'dscr', 'debt service cover', 'cover ratio'],
    path: 'minDscr',
    format: 'ratio',
    lead: 'The minimum debt service cover ratio is ',
  },
  {
    key: 'equityIrr',
    phrases: ['equity irr', 'equity return', 'return on equity', 'irr'],
    path: 'equityIrrWithTvPct',
    format: 'percent',
    lead: 'The equity internal rate of return, including the terminal value, is ',
  },
  {
    key: 'projectIrr',
    phrases: ['project irr', 'project return', 'unlevered return'],
    path: 'projectIrrWithTvPct',
    format: 'percent',
    lead: 'The project internal rate of return is ',
  },
  {
    key: 'capex',
    phrases: ['total capex', 'capex', 'capital cost', 'what does it cost to build', 'build cost'],
    path: 'capex.total',
    format: 'usd',
    lead: 'Total capital expenditure is ',
    zeroMeansUnset: true,
    unsetBecause: 'no cost basis has been entered, so the works are unpriced \u2014 which is not the same as costing nothing',
  },
  {
    key: 'capexPerMw',
    phrases: ['capex per megawatt', 'cost per megawatt', 'capex per mw', 'per megawatt'],
    path: 'capex.usdPerMwIt',
    format: 'usd',
    lead: 'Capital expenditure is ',
    zeroMeansUnset: true,
    unsetBecause: 'no cost basis has been entered, so there is no rate per megawatt to report',
    tail: ' per megawatt of critical IT load.',
  },
  {
    key: 'pue',
    phrases: ['effective pue', 'pue', 'power usage effectiveness'],
    path: 'effectivePue',
    format: 'ratio',
    lead: 'The effective power usage effectiveness is ',
    zeroMeansUnset: true,
    unsetBecause: 'no load has been entered, so there is no facility draw to divide by it, and a power usage effectiveness below one is not physically possible',
  },
  {
    key: 'npv',
    phrases: ['net present value', 'npv', 'present value'],
    path: 'projectNpv',
    format: 'usd',
    lead: 'The project net present value is ',
  },
  {
    key: 'wacc',
    phrases: ['wacc', 'weighted average cost of capital', 'cost of capital', 'discount rate'],
    path: 'waccPct',
    format: 'percent',
    lead: 'The weighted average cost of capital is ',
    zeroMeansUnset: true,
    unsetBecause: 'no cost of debt or equity has been entered, and capital with no cost is not a case',
  },
  {
    key: 'revenue',
    phrases: ['stabilised revenue', 'stabilized revenue', 'revenue', 'top line'],
    path: 'stabilisedRevenue',
    format: 'usd',
    lead: 'Revenue at run rate is ',
    zeroMeansUnset: true,
    unsetBecause: 'no colocation price has been entered, so there is no revenue to report rather than none to earn',
    tail: ' a year.',
  },
  {
    key: 'ebitda',
    phrases: ['stabilised ebitda', 'stabilized ebitda', 'ebitda'],
    path: 'stabilisedEbitda',
    format: 'usd',
    lead: 'Earnings before interest, tax, depreciation and amortisation at run rate are ',
    tail: ' a year.',
  },
  {
    key: 'margin',
    phrases: ['ebitda margin', 'margin'],
    path: 'stabilisedEbitdaMarginPct',
    format: 'percent',
    lead: 'The margin on earnings at run rate is ',
  },
  {
    key: 'payback',
    phrases: ['equity payback', 'payback', 'how long to pay back'],
    path: 'equityPaybackYears',
    format: 'years',
    lead: 'Equity pays back in ',
    zeroMeansUnset: true,
    unsetBecause: 'there is no capital outlay and no revenue yet, so nothing has to be paid back',
  },
  {
    key: 'moic',
    phrases: ['moic', 'multiple on invested capital', 'money multiple'],
    path: 'equityMoic',
    format: 'ratio',
    lead: 'The multiple on invested capital is ',
  },
  {
    key: 'facilityLoad',
    phrases: ['facility load', 'total load', 'load at the meter', 'grid load'],
    path: 'architecture.facilityLoadMw',
    format: 'mw',
    lead: 'The facility load at the meter is ',
    zeroMeansUnset: true,
    unsetBecause:
      'the design power usage effectiveness has not been entered, and the load at the meter is the IT load multiplied by it',
  },
  {
    key: 'racks',
    phrases: ['how many racks', 'rack count', 'racks'],
    path: 'architecture.deployment.totalRacks',
    format: 'integer',
    lead: 'The deployment is ',
    zeroMeansUnset: true,
    unsetBecause: 'no rack density has been entered, so the load cannot be divided into racks',
    tail: ' racks.',
  },
  {
    key: 'energyCost',
    phrases: ['blended energy cost', 'energy cost', 'cost of power', 'power cost'],
    path: 'blendedEnergyCostUsdPerKwh',
    format: 'usdPerUnit',
    lead: 'The blended energy cost is ',
    tail: ' US dollars per kilowatt hour.',
  },
]);

const FORMAT_QUANTITY: Record<RefFormat, Quantity> = {
  number: 'unknown',
  integer: 'count',
  percent: 'share',
  usd: 'money',
  usdPerUnit: 'money',
  ratio: 'ratio',
  mw: 'power',
  kw: 'power',
  years: 'duration',
};

/** The presentation the grid uses, so a quoted figure is in a form the gate accepts. */
export function render(format: RefFormat, v: number): string {
  switch (format) {
    case 'integer':
      return Math.round(v).toLocaleString('en-US');
    case 'percent':
      return `${v.toFixed(2)}%`;
    case 'usd':
      return v !== 0 && Math.abs(v) < 1 ? `$${v.toFixed(4)}` : `$${Math.round(v).toLocaleString('en-US')}`;
    case 'usdPerUnit':
      return `$${v.toFixed(4)}`;
    case 'ratio':
      return `${v.toFixed(2)}×`;
    case 'mw':
      return `${v.toFixed(1)} MW`;
    case 'kw':
      return `${Math.round(v).toLocaleString('en-US')} kW`;
    case 'years':
      return `${v.toFixed(1)} years`;
    default:
      return v.toLocaleString('en-US', { maximumFractionDigits: 2 });
  }
}

export function at(root: unknown, path: string): unknown {
  let node = root;
  for (const key of path.split('.')) {
    if (!node || typeof node !== 'object') return undefined;
    node = (node as Record<string, unknown>)[key];
  }
  return node;
}

export interface Headline {
  key: string;
  /** The fixed sentence, with the engine's figure in it. */
  line: string;
  value: number | null;
  quantity: Quantity;
}

/** The headline figures, read from the engine's own results. */
export function headlines(results: ModelResults): Headline[] {
  const out: Headline[] = [];
  for (const m of METRICS) {
    const raw = at(results, m.path);
    const quantity = FORMAT_QUANTITY[m.format];
    if (raw === null) {
      out.push({ key: m.key, line: `${m.lead}unknown.`, value: null, quantity });
      continue;
    }
    if (typeof raw !== 'number' || !Number.isFinite(raw)) continue;
    if (m.zeroMeansUnset && raw === 0) {
      out.push({ key: m.key, line: `${m.lead}not set, because ${m.unsetBecause ?? 'nothing has been entered'}.`, value: null, quantity });
      continue;
    }
    out.push({ key: m.key, line: `${m.lead}${render(m.format, raw)}${m.tail ?? '.'}`, value: raw, quantity });
  }
  return out;
}
