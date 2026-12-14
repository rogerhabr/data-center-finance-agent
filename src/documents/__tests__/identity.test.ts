import { describe, expect, it } from 'vitest';
import { identityOf, uniqueRef } from '../identity.js';
import type { Requirement } from '../../../api/_lib/agent/requirements.js';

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
