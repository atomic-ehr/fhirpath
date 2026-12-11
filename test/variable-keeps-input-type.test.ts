import { describe, it, expect } from 'bun:test';
import { evaluate } from '../src/index.node';
import { getInitializedModelProvider } from './utils/model-provider-singleton';

// A validator evaluates an invariant on one element and passes the same object as %context.
// The type declared for the input must reach the variable too.
describe('a variable holding the input keeps the declared input type', () => {
  const patient = {
    resourceType: 'Patient',
    generalPractitioner: [{ reference: 'Practitioner/1' }],
    name: [{ family: 'a' }],
  };

  it('%context.type() names the element type', async () => {
    const modelProvider = await getInitializedModelProvider();
    const input = patient.generalPractitioner[0];
    const inputType = await modelProvider.getNodeType('Patient', 'generalPractitioner');
    const options = { input, inputType, modelProvider, variables: { context: input, resource: patient, rootResource: patient } };
    expect(await evaluate('type().name', options)).toEqual(['Reference']);
    expect(await evaluate('%context.type().name', options)).toEqual(['Reference']);
    expect(await evaluate("%context.type().name = 'Reference' and %resource.type().name = 'Patient'", options)).toEqual([true]);
  });

  it('works for another element type', async () => {
    const modelProvider = await getInitializedModelProvider();
    const input = patient.name[0];
    const inputType = await modelProvider.getNodeType('Patient', 'name');
    const options = { input, inputType, modelProvider, variables: { context: input } };
    expect(await evaluate('%context.type().name', options)).toEqual(['HumanName']);
  });

  it('a different object with the same content stays untyped', async () => {
    const modelProvider = await getInitializedModelProvider();
    const input = patient.name[0];
    const inputType = await modelProvider.getNodeType('Patient', 'name');
    const options = { input, inputType, modelProvider, variables: { other: { family: 'a' } } };
    expect(await evaluate('%other.type()', options)).toEqual([]);
    expect(await evaluate('%other.family', options)).toEqual(['a']);
  });
});
