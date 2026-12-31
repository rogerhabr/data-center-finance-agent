import { describe, expect, it } from 'vitest';
import { judge, numeralsIn, rounds } from '../guard.js';

/**
 * The gate between the model and the speaker. Each case is one way a composed line could
 * say something the screen did not, and the refusal is the product: an admitted line is
 * only trusted because every one of these is refused.
 */
const SCREEN = `Right, here's where the case stands. It owes 10 things: 2 don't pass, 8 are warnings. I'd start with the debt cover against the covenant.
Starting with Minimum DSCR above covenant; Price vs levelised cost ($85/MWh against $4,375,800/MW)`;

describe('numerals', () => {
  it('reads figures with separators and decimals as one number each', () => {
    expect(numeralsIn('$4,375,800/MW at 1.2x and 65%')).toEqual([4375800, 1.2, 65]);
  });
  it('lets a spoken figure round a written one at a scale a person uses, and no further', () => {
    expect(rounds(4.38, 4375800)).toBe(true);
    expect(rounds(4.4, 4375800)).toBe(true);
    expect(rounds(4.3, 4375800)).toBe(false);
    expect(rounds(9.85, 0.0985)).toBe(true);
    expect(rounds(65, 0.65)).toBe(true);
    expect(rounds(1.25, 1_250_000_000)).toBe(true);
    expect(rounds(5, 4375800)).toBe(false);
  });
});

describe('judge admits', () => {
  it('a plain line whose figures are all on screen', () => {
    expect(judge('Two things are actually broken and 8 are warnings. I would start with the debt cover.', SCREEN)).toEqual({ ok: true, reason: null });
  });
  it('a figure said in millions when the screen prints it in full, and refuses the scale word when nothing that size is on screen', () => {
    expect(judge('The electrical is sitting at 4.38 million dollars a megawatt.', SCREEN).ok).toBe(true);
    expect(judge('Call it 2 million.', 'It owes 10 things: 2 fail.').reason).toBe('number word not on screen: million');
  });
  it('a number word that is on screen as a word', () => {
    expect(judge('It touches one other thing.', 'It touches one other thing too. What is the tariff?').ok).toBe(false);
    expect(judge('It touches one other thing. What is the tariff?', 'It touches one other thing too. What is the tariff?').ok).toBe(true);
  });
  it('a question that ends the line, when the screen asked one', () => {
    expect(judge('Same thing as before, the return. Where does the electrical land, a megawatt?', 'It is what settles the return. Where does the electrical land, per MW?').ok).toBe(true);
  });
});

describe('judge refuses', () => {
  it('a figure that is not on screen', () => {
    expect(judge('Three things are broken.', SCREEN).reason).toMatch(/number word not on screen: three/);
    expect(judge('It is sitting at 4.5 million.', SCREEN).reason).toMatch(/figure not on screen: 4.5/);
    expect(judge('Call it 12 percent.', SCREEN).reason).toMatch(/figure not on screen: 12/);
  });
  it('an abbreviation or a symbol the screen may print and the voice may not say', () => {
    expect(judge('The DSCR is thin.', SCREEN).reason).toMatch(/abbreviation: DSCR/);
    expect(judge('It is 85 dollars/MWh.', SCREEN).reason).toMatch(/abbreviation|symbol/);
    expect(judge('That is 65% gearing.', SCREEN + ' 65%').reason).toMatch(/symbol: %/);
  });
  it('a question moved off the end, doubled, or invented', () => {
    const asked = 'It is what settles the return. Where does the electrical land, per MW?';
    expect(judge('Where does the electrical land, a megawatt? It settles the return.', asked).reason).toBe('question not last');
    expect(judge('Electrical? Where does it land, a megawatt?', asked).reason).toBe('2 questions');
    expect(judge('Shall we start with the debt cover?', SCREEN).reason).toBe('question invented');
  });
  it('an empty, shouted or overlong line', () => {
    expect(judge('   ', SCREEN).reason).toBe('empty');
    expect(judge('Right then!', SCREEN).reason).toBe('exclamation');
    expect(judge('word '.repeat(70).trim(), SCREEN).reason).toBe('too long: 349 characters');
  });
});
