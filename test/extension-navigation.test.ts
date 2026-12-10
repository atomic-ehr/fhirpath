import { describe, it, expect } from 'bun:test';
import { evaluate } from '../src/index.node';
import type { TypeInfo } from '../src/types';
import { getInitializedModelProvider } from './utils/model-provider-singleton';

// `extension` is an ordinary element of every FHIR complex type (Element.extension); only the
// extensions of a primitive live beside it, in the `_field` sibling.
const DAR = 'http://hl7.org/fhir/StructureDefinition/data-absent-reason';
const patient = {
  resourceType: 'Patient',
  extension: [{ url: 'http://e.org/a', extension: [{ url: 'b', valueString: 'x' }] }],
  modifierExtension: [{ url: 'http://e.org/m', valueBoolean: true }],
  name: [{ extension: [{ url: DAR, valueCode: 'masked' }] }],
  birthDate: '1970-01-01',
  _birthDate: { extension: [{ url: 'http://e.org/p', valueString: 'z' }] },
  gender: 'male',
  _gender: { extension: [{ url: 'http://e.org/g', valueString: 'g' }] },
};

const usCore6 = `name.all((family.exists() or given.exists()) xor extension.where(url='${DAR}').exists())`;

const cases: [string, unknown[]][] = [
  ['extension.count()', [1]],
  ['Patient.extension.url', ['http://e.org/a']],
  ['name.extension.count()', [1]],
  ['name.extension.value', ['masked']],
  ["extension('http://e.org/a').extension.count()", [1]],
  ['extension.extension.value', ['x']],
  ["extension.where(url = 'http://e.org/a').exists()", [true]],
  ['modifierExtension.count()', [1]],
  // extensions of primitives, as before
  ['birthDate.extension.url', ['http://e.org/p']],
  ['gender.extension.url', ['http://e.org/g']],
  ["birthDate.extension('http://e.org/p').value", ['z']],
  // invariants that read extension of a complex value
  [usCore6, [true]],
  ['extension.all(extension.exists() != value.exists())', [true]],
];

describe('extension on a complex value', () => {
  for (const [expression, expected] of cases) {
    it(`${expression} without a model`, async () => {
      expect(await evaluate(expression, { input: patient })).toEqual(expected);
    });

    it(`${expression} with the R4 model`, async () => {
      const modelProvider = await getInitializedModelProvider();
      const inputType: TypeInfo = { type: 'Patient' as TypeInfo['type'], singleton: true };
      expect(await evaluate(expression, { input: patient, modelProvider, inputType })).toEqual(expected);
    });
  }

  it('a plain object has its extension too', async () => {
    const input = { a: { url: 'u', extension: [{ url: 'b', valueString: 'x' }] } };
    expect(await evaluate('a.extension.count()', { input })).toEqual([1]);
  });

  it('the items are typed as Extension when the model is given', async () => {
    const modelProvider = await getInitializedModelProvider();
    const inputType: TypeInfo = { type: 'Patient' as TypeInfo['type'], singleton: true };
    expect(await evaluate('extension.first() is Extension', { input: patient, modelProvider, inputType })).toEqual([true]);
  });

  it('rat-1: a Ratio with only an extension passes', async () => {
    const rat1 = '(numerator.exists() and denominator.exists()) or (numerator.empty() and denominator.empty() and extension.exists())';
    expect(await evaluate(rat1, { input: { extension: [{ url: DAR, valueCode: 'unknown' }] } })).toEqual([true]);
    expect(await evaluate(rat1, { input: {} })).toEqual([false]);
  });
});
