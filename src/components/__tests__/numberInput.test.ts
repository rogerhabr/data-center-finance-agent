import { describe, expect, it } from 'vitest';
import { stripLeadingZeros } from '../numberInput.js';

describe('stripLeadingZeros', () => {
  it('drops the zero a non-zero entry was appended to', () => {
    expect(stripLeadingZeros('040000')).toBe('40000');
    expect(stripLeadingZeros('01500000')).toBe('1500000');
    expect(stripLeadingZeros('05')).toBe('5');
  });

  it('collapses a run of zeros to a single one', () => {
    expect(stripLeadingZeros('00')).toBe('0');
    expect(stripLeadingZeros('0007')).toBe('7');
  });

  it('keeps a deliberate zero', () => {
    expect(stripLeadingZeros('0')).toBe('0');
    expect(stripLeadingZeros('')).toBe('');
  });

  it('leaves decimals below one alone', () => {
    expect(stripLeadingZeros('0.5')).toBe('0.5');
    expect(stripLeadingZeros('0.045')).toBe('0.045');
  });

  it('does not fight a half-typed number', () => {
    expect(stripLeadingZeros('1.')).toBe('1.');
    expect(stripLeadingZeros('1.50')).toBe('1.50');
    expect(stripLeadingZeros('-')).toBe('-');
  });

  it('handles a negative sign', () => {
    expect(stripLeadingZeros('-05')).toBe('-5');
    expect(stripLeadingZeros('-0.5')).toBe('-0.5');
  });
});
