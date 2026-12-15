import { describe, expect, it } from 'vitest';
import { identityOf, readsAsALabel, restatementOf, uniqueRef } from '../identity.js';
import type { Requirement } from '../../agent/requirements.js';

function requirement(over: Partial<Requirement> = {}): Requirement {
  return {
    ref: 'R-06',
    quote: 'The provider shall hold Uptime Institute Tier III certification.',
    demand: 'Hold Tier III certification for each facility.',
    obligation: 'mandatory',
    topic: 'compliance',
    page: null,
    ...over,
  };
}

describe('identityOf', () => {
  it('reads one clause quoted twice as one requirement', () => {
    const inSection3 = requirement({ ref: '3' });
    const inOverlapOfSection4 = requirement({ ref: '7.1 item 10' });
    expect(identityOf(inSection3)).toBe(identityOf(inOverlapOfSection4));
  });

  it('reads two clauses sharing a bare section number as two requirements', () => {
    const a = requirement({ ref: '3', quote: 'Each unit needs its own hall.' });
    const b = requirement({ ref: '3', quote: 'Capacity figures are planning values.' });
    expect(identityOf(a)).not.toBe(identityOf(b));
  });

  it('ignores a re-wrap across a section boundary', () => {
    const wrapped = requirement({ quote: 'The provider shall hold\n  Uptime Institute\tTier III certification.' });
    expect(identityOf(wrapped)).toBe(identityOf(requirement()));
  });

  it('ignores case', () => {
    expect(identityOf(requirement({ quote: 'THE PROVIDER SHALL HOLD UPTIME INSTITUTE TIER III CERTIFICATION.' })))
      .toBe(identityOf(requirement()));
  });

  it('falls back to reference and demand for a refused requirement with no quote', () => {
    const noQuote = requirement({ quote: '', refused: 'stated a requirement with no quote' });
    expect(identityOf(noQuote)).toBe('r:r-06|hold tier iii certification for each facility.');
  });

  it('keeps two quoteless refusals apart when they demand different things', () => {
    const a = requirement({ quote: '', demand: 'Hold Tier III.' });
    const b = requirement({ quote: '', demand: 'Hold ISO 27001.' });
    expect(identityOf(a)).not.toBe(identityOf(b));
  });

  it('does not confuse a quote with a quoteless refusal of the same words', () => {
    const quoted = requirement({ ref: 'x', demand: 'y' });
    const quoteless = requirement({ ref: 'q:' + quoted.quote, quote: '', demand: '' });
    expect(identityOf(quoted)).not.toBe(identityOf(quoteless));
  });
});

describe('uniqueRef', () => {
  it('leaves a free reference alone', () => {
    expect(uniqueRef('R-06', new Set(), '4')).toBe('R-06');
  });

  it('names the section when the reference is taken', () => {
    expect(uniqueRef('3', new Set(['3']), '7')).toBe('3 (section 7)');
  });

  it('counts when one section collides with itself', () => {
    expect(uniqueRef('3', new Set(['3', '3 (section 7)']), '7')).toBe('3 (section 7) #2');
    expect(uniqueRef('3', new Set(['3', '3 (section 7)', '3 (section 7) #2']), '7')).toBe('3 (section 7) #3');
  });

  it('never returns a reference already in use', () => {
    const used = new Set(['3']);
    for (const section of ['1', '2', '3', '3', '3']) {
      const ref = uniqueRef('3', used, section);
      expect(used.has(ref)).toBe(false);
      used.add(ref);
    }
    expect(used.size).toBe(6);
  });
});

/*
 * The ten references that collided in the first real document read, verbatim. Six were a clause
 * and its summary-table row; four were genuinely separate obligations under one reference. A rule
 * that folds the first six and keeps the last four apart is the whole job, so the real strings are
 * the test rather than invented ones.
 */
const SUMMARY_TABLE_ROWS = [
  'Access for verification visits by Infinia, suppliers and authorities',
  'Named contact and inspection file',
  'Annual compliance audit by Infinia',
  'Immediate suspension of access and connectivity on instruction',
  'Compliance schedule and termination right in the hosting agreement',
  'Indemnity and flow-down to sub-contractors',
];

const SEPARATE_OBLIGATIONS = [
  'The procedure is written down and tested.',
  'If the measured ratio is lower, Infinia adds racks in the same fabric.',
  'No reservation is asked for now; state when the power could be made available.',
  'It is not an order and creates no obligation on either party until a reservation or hosting agreement is signed.',
];

describe('readsAsALabel', () => {
  it('reads every summary-table row of the real document as a label', () => {
    expect(SUMMARY_TABLE_ROWS.filter((q) => !readsAsALabel(q))).toEqual([]);
  });

  it('reads none of the real separate obligations as a label', () => {
    expect(SEPARATE_OBLIGATIONS.filter(readsAsALabel)).toEqual([]);
  });

  it('reads long prose as prose even without a full stop', () => {
    expect(readsAsALabel('a'.repeat(121))).toBe(false);
  });

  it('reads nothing as a label', () => {
    expect(readsAsALabel('   ')).toBe(false);
  });

  it('allows a closing quote or bracket after the full stop', () => {
    expect(readsAsALabel('The procedure is tested.”')).toBe(false);
    expect(readsAsALabel('The procedure is tested.)')).toBe(false);
  });
});

describe('restatementOf', () => {
  const clause = 'Infinia may audit the provider\'s compliance with this section.';

  it('folds a summary row into the clause, whichever is read first', () => {
    expect(restatementOf('Annual compliance audit by Infinia', clause)).toBe('candidate');
    expect(restatementOf(clause, 'Annual compliance audit by Infinia')).toBe('existing');
  });

  it('keeps two clauses under one reference apart', () => {
    expect(restatementOf(SEPARATE_OBLIGATIONS[0], clause)).toBe('separate');
  });

  it('keeps two table rows under one reference apart', () => {
    expect(restatementOf(SUMMARY_TABLE_ROWS[0], SUMMARY_TABLE_ROWS[1])).toBe('separate');
  });

  it('folds every real summary row into every real clause, and never the reverse', () => {
    for (const row of SUMMARY_TABLE_ROWS) {
      for (const sentence of SEPARATE_OBLIGATIONS) {
        expect(restatementOf(row, sentence)).toBe('candidate');
        expect(restatementOf(sentence, row)).toBe('existing');
      }
    }
  });
});
