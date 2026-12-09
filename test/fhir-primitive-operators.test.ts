import { describe, it, expect, beforeAll } from 'bun:test';
import { analyze, evaluate } from '../src/index.node';
import type { TypeInfo } from '../src/types';
import { getInitializedModelProvider } from './utils/model-provider-singleton';

// FHIR FHIRPath page: "The evaluation engine will automatically convert the value of FHIR types representing
// primitives to FHIRPath types when the function or operator requires a system primitive type."
function fhir(name: string): TypeInfo {
  return { type: name as TypeInfo['type'], namespace: 'FHIR', name, singleton: true };
}

const cases: [string, string, string][] = [
  ['decimal', '$this <= 100', 'Boolean'],
  ['decimal', '$this + 1', 'Decimal'],
  ['decimal', '$this * 2.5', 'Decimal'],
  ['integer', '$this > 1', 'Boolean'],
  ['positiveInt', '$this - 1', 'Integer'],
  ['unsignedInt', '$this div 2', 'Integer'],
  ['string', "$this + 'x'", 'String'],
  ['markdown', "$this + 'x'", 'String'],
  ['code', "$this < 'b'", 'Boolean'],
  ['date', '$this < @2020-01-01', 'Boolean'],
  ['date', '$this + 1 day', 'Date'],
  ['dateTime', '$this >= @2020-01-01T00:00:00Z', 'Boolean'],
  ['instant', '$this - 1 hour', 'DateTime'],
  ['time', '$this < @T10:00', 'Boolean'],
];

describe('FHIR primitive types as operator operands', () => {
  for (const [t, expr, result] of cases) {
    it(`FHIR.${t}: ${expr}`, async () => {
      const r = await analyze(expr, { inputType: fhir(t) });
      expect(r.diagnostics.filter((d) => d.severity === 1)).toEqual([]);
      expect(r.ast && (r.ast as { typeInfo?: TypeInfo }).typeInfo?.type).toBe(result as TypeInfo['type']);
    });
  }

  describe('RiskAssessment ras-2 with a model provider', () => {
    const expr = 'probability is decimal implies (probability as decimal) <= 100';
    let inputType: TypeInfo;
    beforeAll(async () => {
      const mp = await getInitializedModelProvider();
      const ra = await mp.getType('RiskAssessment');
      inputType = { ...(await mp.getElementType(ra!, 'prediction'))!, singleton: true };
    });
    it('50 -> true, 150 -> false', async () => {
      const modelProvider = await getInitializedModelProvider();
      expect(await evaluate(expr, { input: { probabilityDecimal: 50 }, modelProvider, inputType })).toEqual([true]);
      expect(await evaluate(expr, { input: { probabilityDecimal: 150 }, modelProvider, inputType })).toEqual([false]);
    });
    it('no probability -> true: an empty left operand of is gives false, not empty', async () => {
      const modelProvider = await getInitializedModelProvider();
      expect(await evaluate(expr, { input: { outcome: { text: 'x' } }, modelProvider, inputType })).toEqual([true]);
      expect(await evaluate('{} is Decimal')).toEqual([false]);
      expect(await evaluate('({} is Decimal) implies false')).toEqual([true]);
    });
    it('a primitive choice value (probabilityDecimal) is FHIR.decimal at run time', async () => {
      const modelProvider = await getInitializedModelProvider();
      const input = { probabilityDecimal: 150 };
      expect(await evaluate('probability is decimal', { input, modelProvider, inputType })).toEqual([true]);
      expect(await evaluate('probability.ofType(decimal)', { input, modelProvider, inputType })).toEqual([150]);
    });
  });
});
