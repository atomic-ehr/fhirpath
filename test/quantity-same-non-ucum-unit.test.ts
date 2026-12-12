import { describe, it, expect } from 'bun:test';
import { evaluate } from '../src/index.node';

// "Once the units are the same, the values can be compared using simple decimal comparison"
const S = 'http://terminology.hl7.org/CodeSystem/v3-orderableDrugForm';
const range = { low: { value: 1, unit: 'TAB', system: S, code: 'TAB' }, high: { value: 2, unit: 'TAB', system: S, code: 'TAB' } };

describe('quantities with the same non-UCUM unit', () => {
  it('compare by value', async () => {
    expect(await evaluate("1 'TAB' <= 2 'TAB'", {})).toEqual([true]);
    expect(await evaluate("2 'TAB' < 1 'TAB'", {})).toEqual([false]);
    expect(await evaluate("1 'TAB' = 1 'TAB'", {})).toEqual([true]);
    expect(await evaluate("1 'TAB' = 2 'TAB'", {})).toEqual([false]);
  });

  it('rng-2 holds on a FHIR Range in tablets', async () => {
    expect(await evaluate('low <= high', { input: range })).toEqual([true]);
    expect(await evaluate('low.empty() or high.empty() or (low <= high)', { input: range })).toEqual([true]);
    expect(await evaluate('low <= high', { input: { low: { value: 1, unit: 'TAB' }, high: { value: 2, unit: 'TAB' } } })).toEqual([true]);
  });

  it('different non-UCUM units stay not comparable', async () => {
    expect(await evaluate("1 'TAB' <= 2 'CAP'", {})).toEqual([]);
    expect(await evaluate("1 'TAB' = 1 'mg'", {})).toEqual([]);
  });
});
