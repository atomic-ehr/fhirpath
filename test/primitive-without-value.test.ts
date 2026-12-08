import { describe, it, expect } from 'bun:test';
import { evaluate } from '../src/index.node';
import { getInitializedModelProvider } from './utils/model-provider-singleton';

// A FHIR primitive present only as "_name" (id/extensions, no value) is an element of the tree,
// but it has no system value (official suite, group primitivesWithoutValue).
const ext = [{ url: 'http://example.org/dar', valueCode: 'unknown' }];
const patient = {
  resourceType: 'Patient',
  _birthDate: { extension: ext },
  gender: 'male',
  _gender: { extension: ext },
  name: [{ given: [null, 'James'], _given: [{ extension: ext }] }],
};

describe('FHIR primitive with extensions only', () => {
  for (const withModel of [false, true]) {
    const label = withModel ? 'with model provider' : 'without model provider';
    async function run(expression: string): Promise<unknown[]> {
      if (!withModel) {
        return evaluate(expression, { input: patient });
      }
      const modelProvider = await getInitializedModelProvider();
      const inputType = { ...(await modelProvider.getType('Patient'))!, singleton: true };
      return evaluate(expression, { input: patient, modelProvider, inputType });
    }

    describe(label, () => {
      it('is present in the tree', async () => {
        expect(await run('Patient.birthDate.exists()')).toEqual([true]);
        expect(await run('Patient.birthDate.count()')).toEqual([1]);
        expect(await run('name.given.count()')).toEqual([2]);
      });

      it('exposes its extensions', async () => {
        expect(await run('Patient.birthDate.extension.url')).toEqual(['http://example.org/dar']);
        expect(await run('name.given.first().extension.url')).toEqual(['http://example.org/dar']);
        expect(await run('gender.extension.url')).toEqual(['http://example.org/dar']);
      });

      it('hasValue() is false for it and true for a primitive with a value', async () => {
        expect(await run('Patient.birthDate.hasValue()')).toEqual([false]);
        expect(await run('name.given.first().hasValue()')).toEqual([false]);
        expect(await run('name.given.select($this.hasValue())')).toEqual([false, true]);
        expect(await run('name.given.where($this.hasValue().not()).extension.url')).toEqual(['http://example.org/dar']);
        expect(await run('gender.hasValue()')).toEqual([true]);
      });

      it('hasValue() is empty for empty, several items and a complex item (FHIR build text)', async () => {
        expect(await run('{}.hasValue()')).toEqual([]);
        expect(await run('name.given.hasValue()')).toEqual([]);
        expect(await run('name.first().hasValue()')).toEqual([]);
      });

      it('functions that need a value get empty input', async () => {
        expect(await run('name.given.first().length()')).toEqual([]);
        expect(await run('name.given.first().upper()')).toEqual([]);
        expect(await run('name.given.first().substring(0, 1)')).toEqual([]);
        expect(await run('name.given.first().toChars()')).toEqual([]);
        expect(await run('Patient.birthDate.toString()')).toEqual([]);
        expect(await run('name.given.first().exists() and name.given.first().length() = 1')).toEqual([]);
      });

      it('children() and descendants() include it', async () => {
        expect(await run('Patient.children().where(hasValue().not()).extension.url'))
          .toEqual(['http://example.org/dar']);
        expect(await run('name.children().where(hasValue().not()).count()')).toEqual([1]);
      });

      it('is returned as null: there is no value to return', async () => {
        expect(await run('Patient.birthDate')).toEqual([null]);
      });
    });
  }

  it('with a model provider it keeps its FHIR type', async () => {
    const modelProvider = await getInitializedModelProvider();
    const inputType = { ...(await modelProvider.getType('Patient'))!, singleton: true };
    const r = (e: string) => evaluate(e, { input: patient, modelProvider, inputType });
    expect(await r('Patient.birthDate is date')).toEqual([true]);
    expect(await r('Patient.birthDate.ofType(date).count()')).toEqual([1]);
  });
});
