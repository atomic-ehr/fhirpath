import { describe, it, expect } from 'bun:test';
import { evaluate } from '../src/index.node';
import type { TypeInfo } from '../src/types';
import { getInitializedModelProvider } from './utils/model-provider-singleton';

// FHIR JSON: a primitive may be present only as "_name" (id and extensions, no value).
// For a choice element the key is "_valueString"; `value` must still find it.
const dar = {
  extension: [
    { url: 'http://hl7.org/fhir/StructureDefinition/data-absent-reason', valueCode: 'unknown' },
  ],
};
const onlyExtension = { url: 'http://e.org/x', _valueString: dar };
const valueAndExtension = { url: 'http://e.org/x', valueString: 'abc', _valueString: dar };
const observation = {
  resourceType: 'Observation',
  status: 'final',
  code: { text: 'x' },
  _valueString: dar,
};

async function run(expression: string, input: unknown): Promise<unknown[]> {
  return evaluate(expression, { input });
}

describe('choice element present only as _valueXxx', () => {
  it('value exists', async () => {
    expect(await run('value.exists()', onlyExtension)).toEqual([true]);
  });

  it('value carries the extensions', async () => {
    expect(await run('value.extension.exists()', onlyExtension)).toEqual([true]);
    expect(await run('value.extension.url', onlyExtension)).toEqual([
      'http://hl7.org/fhir/StructureDefinition/data-absent-reason',
    ]);
    expect(await run('value.extension.value', onlyExtension)).toEqual(['unknown']);
  });

  it('value has no value', async () => {
    expect(await run('value.hasValue()', onlyExtension)).toEqual([false]);
  });

  it('ext-1: extension.exists() != value.exists()', async () => {
    expect(await run('extension.exists() != value.exists()', onlyExtension)).toEqual([true]);
  });

  it('agrees with the full name', async () => {
    expect(await run('value.count()', onlyExtension)).toEqual(await run('valueString.count()', onlyExtension));
  });

  it('on a resource', async () => {
    expect(await run('Observation.value.exists()', observation)).toEqual([true]);
    expect(await run('Observation.value.extension.value', observation)).toEqual(['unknown']);
  });

  it('explicit null beside _valueString', async () => {
    expect(await run('value.exists()', { valueString: null, _valueString: dar })).toEqual([true]);
  });

  it('is counted once when the value is present too', async () => {
    expect(await run('value.count()', valueAndExtension)).toEqual([1]);
    expect(await run('value', valueAndExtension)).toEqual(['abc']);
    expect(await run('value.extension.value', valueAndExtension)).toEqual(['unknown']);
  });

  it('nothing appears from a null or a non-primitive _key', async () => {
    expect(await run('value.exists()', { _valueString: null })).toEqual([false]);
    expect(await run('value.exists()', { _valuePeriod: dar })).toEqual([false]);
    expect(await run('value.exists()', { url: 'http://e.org/x' })).toEqual([false]);
  });

  it('an exact key still wins', async () => {
    expect(await run('value', { value: 1, _valueString: dar })).toEqual([1]);
  });

  it('with the FHIR model the type comes from the key', async () => {
    const modelProvider = await getInitializedModelProvider();
    const inputType: TypeInfo = { type: 'Extension' as TypeInfo['type'], singleton: true };
    const options = { input: onlyExtension, modelProvider, inputType };
    expect(await evaluate('value.exists()', options)).toEqual([true]);
    expect(await evaluate('value is string', options)).toEqual([true]);
    expect(await evaluate('value.ofType(string).extension.value', options)).toEqual(['unknown']);
    expect(await evaluate('extension.exists() != value.exists()', options)).toEqual([true]);
    expect(await evaluate('Observation.value.exists()', { input: observation, modelProvider })).toEqual([true]);
  });
});
