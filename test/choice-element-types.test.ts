import {describe, it, expect, beforeAll} from 'bun:test';
import {evaluate} from '../src/index.node';
import type {FHIRModelProvider} from '../src/index.node';
import {getInitializedModelProvider} from './utils/model-provider-singleton';

// Every choice element (not only value[x]) carries the FHIR type named by its suffix:
// effectiveDateTime is a FHIR.dateTime, multipleBirthInteger a FHIR.integer.
describe('choice elements other than value[x] get their FHIR type', () => {
  let mp: FHIRModelProvider;
  beforeAll(async () => {
    mp = await getInitializedModelProvider();
  });

  const obs = (extra: Record<string, unknown>) => ({
    resourceType: 'Observation', status: 'final', code: {text: 'x'}, ...extra,
  });
  const cases: Array<[Record<string, unknown>, string, unknown[]]> = [
    [obs({valueDateTime: '2020-01-01'}), 'value is dateTime', [true]],
    [obs({effectiveDateTime: '2020-01-01'}), 'effective is dateTime', [true]],
    [obs({effectiveDateTime: '2020-01-01'}), 'effective is FHIR.dateTime', [true]],
    [obs({effectiveDateTime: '2020-01-01'}), 'effective.ofType(dateTime).count()', [1]],
    [obs({effectiveDateTime: '2020-01-01'}), 'effective is Period', [false]],
    [obs({effectivePeriod: {start: '2020'}}), 'effective is Period', [true]],
    [obs({effectivePeriod: {start: '2020'}}), 'effective.ofType(Period).start', ['2020']],
    [obs({effectiveInstant: '2020-01-01T00:00:00Z'}), 'effective is instant', [true]],
    [{resourceType: 'Patient', deceasedDateTime: '2020-01-01'}, 'deceased is dateTime', [true]],
    [{resourceType: 'Patient', deceasedBoolean: true}, 'deceased is boolean', [true]],
    [{resourceType: 'Patient', multipleBirthInteger: 2}, 'multipleBirth is integer', [true]],
    [{resourceType: 'Patient', multipleBirthInteger: 2}, 'multipleBirth is FHIR.integer', [true]],
    [{resourceType: 'Patient', multipleBirthBoolean: true}, 'multipleBirth is boolean', [true]],
  ];
  for (const [input, expr, expected] of cases) {
    it(`${expr} on ${Object.keys(input).filter((k) => k !== 'resourceType').join(',')}`, async () => {
      expect(await evaluate(expr, {input, modelProvider: mp})).toEqual(expected);
    });
  }

  // A FHIR primitive is not the System type of the same name (spec: FHIR types are not System types)
  it('a FHIR.integer choice is not System.Integer', async () => {
    const input = {resourceType: 'Patient', multipleBirthInteger: 2};
    expect(await evaluate('multipleBirth is System.Integer', {input, modelProvider: mp})).toEqual([false]);
  });

  it('complex value[x] still resolves', async () => {
    const input = obs({valueQuantity: {value: 1, unit: 'mg'}});
    expect(await evaluate('value is Quantity', {input, modelProvider: mp})).toEqual([true]);
    expect(await evaluate('value.ofType(Quantity).value', {input, modelProvider: mp})).toEqual([1]);
  });
});
