import { describe, it, expect } from 'bun:test';
import { evaluate } from '../src/index.node';
import type { TypeInfo } from '../src/types';

// Spec, lowBoundary / highBoundary: "The function can be used with Decimal, Quantity, Date, DateTime, and
// Time values ... For a Quantity, the function applies the Decimal boundary operation to the numeric value
// and returns a Quantity with the resulting value and the original unit."
const ucum = (value: number, code: string, unit?: string) => ({
  value,
  ...(unit ? { unit } : {}),
  system: 'http://unitsofmeasure.org',
  code,
});

// ratrng-2 of RatioRange (R5), the comparison part
const ratrng2 = 'lowNumerator.lowBoundary() <= highNumerator.highBoundary()';

describe('lowBoundary() / highBoundary() on a Quantity', () => {
  it('highBoundary() of a quantity literal is a quantity', async () => {
    expect(await evaluate("(1 'mg').highBoundary()", { input: {} })).toEqual([{ value: 1.5, unit: 'mg' }]);
    expect(await evaluate("(1 'mg').lowBoundary()", { input: {} })).toEqual([{ value: 0.5, unit: 'mg' }]);
    expect(await evaluate("(1 'mg').highBoundary() is Quantity", { input: {} })).toEqual([true]);
  });

  it('highBoundary() of a FHIR Quantity keeps unit, system and code', async () => {
    const input = { highNumerator: ucum(2, 'mg', 'milligram') };
    expect(await evaluate('highNumerator.highBoundary()', { input })).toEqual([
      { value: 2.5, unit: 'milligram', system: 'http://unitsofmeasure.org', code: 'mg' },
    ]);
  });

  it('a FHIR Quantity with a code and no unit has boundaries', async () => {
    const input = { q: ucum(5, 'mg') };
    expect(await evaluate('q.lowBoundary().value', { input })).toEqual([4.5]);
    expect(await evaluate('q.highBoundary().value', { input })).toEqual([5.5]);
  });

  it('ratrng-2: a reversed range is false, a proper range is true', async () => {
    expect(await evaluate(ratrng2, { input: { lowNumerator: ucum(5, 'mg', 'mg'), highNumerator: ucum(2, 'mg', 'mg') } }))
      .toEqual([false]);
    expect(await evaluate(ratrng2, { input: { lowNumerator: ucum(1, 'mg', 'mg'), highNumerator: ucum(2, 'mg', 'mg') } }))
      .toEqual([true]);
  });

  it('the boundary compares across UCUM units', async () => {
    expect(await evaluate("(1 'g').highBoundary() > 1400 'mg'", { input: {} })).toEqual([true]);
    expect(await evaluate("(1 'g').highBoundary() > 1600 'mg'", { input: {} })).toEqual([false]);
  });

  it('an invalid precision gives empty, several quantities are an error', async () => {
    expect(await evaluate("(1.5 'kg').highBoundary(-1)", { input: {} })).toEqual([]);
    await expect(evaluate("(1 'mg' | 2 'mg').highBoundary()", { input: {} })).rejects.toMatchObject({ code: 'FP2003' });
  });

  it('an object that is not a quantity still gives empty', async () => {
    expect(await evaluate('name.highBoundary()', { input: { name: { family: 'Chalmers' } } })).toEqual([]);
    expect(await evaluate('identifier.highBoundary()', { input: { identifier: { value: 'abc' } } })).toEqual([]);
  });
});

describe('lowBoundary() / highBoundary() on a Quantity typed by the model', () => {
  it('a Quantity without unit and code has boundaries when the model gives its type', async () => {
    const { getInitializedModelProvider } = await import('./utils/model-provider-singleton');
    const modelProvider = await getInitializedModelProvider();
    const input = { resourceType: 'Observation', status: 'final', code: { text: 'x' }, valueQuantity: { value: 3 } };
    const inputType: TypeInfo = { type: 'Observation' as TypeInfo['type'], singleton: true };
    const options = { input, modelProvider, inputType };
    expect(await evaluate('value.ofType(Quantity).highBoundary().value', options)).toEqual([3.5]);
    expect(await evaluate('value.ofType(Quantity).lowBoundary().value', options)).toEqual([2.5]);
  });
});
