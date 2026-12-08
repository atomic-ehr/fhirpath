import { describe, it, expect } from 'bun:test';
import { evaluate, analyze } from '../src/index.node';
import { getInitializedModelProvider } from './utils/model-provider-singleton';

// Only the caller's inputType is completed from the model provider. A type met inside the expression
// is not: `x as System.String` parses as `(x as System).String`, and "System" is not a FHIR type.
describe('inputType completion does not touch types inside the expression', () => {
  const patient = { resourceType: 'Patient', name: [{ given: ['Peter'] }] };

  it('a qualified type name after as / is evaluates with a model provider', async () => {
    const modelProvider = await getInitializedModelProvider();
    expect(await evaluate('(Patient.name.given.first() as System.String).empty()', { input: patient, modelProvider }))
      .toEqual([true]);
    expect(await evaluate('(Observation.value as System.Quantity).empty()', { input: patient, modelProvider }))
      .toEqual([true]);
  });

  it('analyze() reports an unknown hand-written inputType as a diagnostic in error-recovery mode', async () => {
    const modelProvider = await getInitializedModelProvider();
    const inputType = { type: 'Any' as const, namespace: 'FHIR', name: 'NoSuchType', singleton: true };
    const result = await analyze('a.exists()', { modelProvider, inputType, errorRecovery: true });
    expect(result.diagnostics.map(d => d.code)).toContain('FP4001');
    await expect(analyze('a.exists()', { modelProvider, inputType })).rejects.toMatchObject({ code: 'FP4001' });
  });
});
