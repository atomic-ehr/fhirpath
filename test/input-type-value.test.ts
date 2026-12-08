import {describe, it, expect, beforeAll} from 'bun:test';
import {evaluate, analyze} from '../src/index.node';
import type {FHIRModelProvider} from '../src/index.node';
import {getInitializedModelProvider} from './utils/model-provider-singleton';

// evaluate(expr, { input, inputType }) types the input value itself, not only the analysis.
describe('inputType reaches the value', () => {
  let mp: FHIRModelProvider;
  beforeAll(async () => {
    mp = await getInitializedModelProvider();
  });
  const t = async (name: string) => ({...(await mp.getType(name))!, singleton: true});

  const primitives: Array<[unknown, string, string, unknown[]]> = [
    ['2020', 'dateTime', '$this is dateTime', [true]],
    [5, 'integer', '$this is integer', [true]],
    ['x', 'string', '$this is string', [true]],
    ['x', 'code', '$this is code', [true]],
    ['2020', 'dateTime', '$this < @2021', [true]],
    // vs-1
    ['2020', 'dateTime', '($this as dateTime).toString().length() >= 8', [false]],
    ['2020-01-01', 'dateTime', '($this as dateTime).toString().length() >= 8', [true]],
    // us-core-1
    ['2020', 'dateTime', '$this is dateTime implies $this.toString().length() >= 10', [false]],
    ['2020-01-01', 'dateTime', '$this is dateTime implies $this.toString().length() >= 10', [true]],
  ];
  for (const [input, type, expr, expected] of primitives) {
    it(`${JSON.stringify(input)} as ${type}: ${expr}`, async () => {
      expect(await evaluate(expr, {input, modelProvider: mp, inputType: await t(type)})).toEqual(expected);
    });
  }

  // FHIR page, "FHIRPath and FHIR primitives": the engine converts FHIR primitives to System types
  // "when the function or operator requires a system primitive type".
  it('a cast to a FHIR primitive type is accepted by functions that take System types', async () => {
    const pt = await t('Patient');
    for (const expr of ['(birthDate as date).toString()', '(gender as code).upper()']) {
      const a = await analyze(expr, {modelProvider: mp, inputType: pt});
      expect(a.diagnostics.filter((d) => d.severity === 1).map((d) => d.message)).toEqual([]);
    }
    const input = {resourceType: 'Patient', gender: 'male', birthDate: '1990-02-03'};
    expect(await evaluate('(gender as code).upper()', {input, modelProvider: mp, inputType: pt})).toEqual(['MALE']);
    expect(await evaluate('(birthDate as date).toString()', {input, modelProvider: mp, inputType: pt})).toEqual(['1990-02-03']);
  });

  it('complex inputs with inputType keep working', async () => {
    expect(await evaluate('start.lowBoundary()', {
      input: {start: '2020-01'}, modelProvider: mp, inputType: await t('Period'),
    })).toHaveLength(1);
    const value = await mp.getElementType(await t('Observation'), 'value');
    const vInput = {valueQuantity: {value: 3}};
    expect(await evaluate('value is Quantity', {
      input: vInput, modelProvider: mp, inputType: {...value!, singleton: true},
    })).toEqual([true]);
    const entry = await mp.getElementType(await t('Bundle'), 'entry');
    const eInput = {resource: {resourceType: 'Observation', valueQuantity: {value: 3}}};
    expect(await evaluate('resource.value.ofType(Quantity).value', {
      input: eInput, modelProvider: mp, inputType: {...entry!, singleton: true},
    })).toEqual([3]);
  });
});
