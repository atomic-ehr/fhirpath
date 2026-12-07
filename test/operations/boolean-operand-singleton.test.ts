import { describe, it, expect } from 'bun:test';
import { evaluate, analyze, DiagnosticSeverity } from '../../src/index.node';
import { getInitializedModelProvider } from '../utils/model-provider-singleton';

// FHIRPath, "Singleton Evaluation of Collections":
//   IF the collection contains a single node AND the node's value can be converted to the expected input type
//     THEN the collection evaluates to the value of that single node
//   ELSE IF the collection contains a single node AND the expected input type is Boolean
//     THEN the collection evaluates to true
//   ELSE IF the collection is empty THEN the collection evaluates to an empty collection
//   ELSE the evaluation will end and signal an error to the calling environment
//
// The truth tables of and / or / xor / implies with every kind of operand are in
// test-cases/operations/logical/singleton-boolean.json. Here: the reported expressions, and what the
// analyzer does when it KNOWS that the operands are not Boolean.

const practitioner = { reference: 'Practitioner/1' };
const organization = { reference: 'Organization/1' };

describe('Boolean operand: one item that is not a Boolean evaluates to true', () => {
  describe('reported expressions', () => {
    it('practitioner or organization, only practitioner present', async () => {
      expect(await evaluate('practitioner or organization', { input: { practitioner } })).toEqual([true]);
    });

    it('practitioner and organization, both present', async () => {
      expect(await evaluate('practitioner and organization', { input: { practitioner, organization } })).toEqual([true]);
    });

    it('practitioner.not() already works this way', async () => {
      expect(await evaluate('practitioner.not()', { input: { practitioner } })).toEqual([false]);
    });

    it('us-core-13 on a PractitionerRole with one reference', async () => {
      const expression = 'practitioner or organization or healthcareService or location';
      expect(await evaluate(expression, { input: { resourceType: 'PractitionerRole', organization } })).toEqual([true]);
      expect(await evaluate(expression, { input: { resourceType: 'PractitionerRole', active: true } })).toEqual([]);
    });
  });

  describe('operands the analyzer knows are not Boolean: literals', () => {
    const cases: Array<[string, unknown[]]> = [
      ["'abc' or false", [true]],
      ["false or 'abc'", [true]],
      ["'abc' or 42", [true]],
      ["0 or false", [true]],
      ["'false' or false", [true]],
      ["'abc' and true", [true]],
      ["true and 42", [true]],
      ["'abc' and 42", [true]],
      ["'abc' and false", [false]],
      ["'abc' and {}", []],
      ["'abc' xor true", [false]],
      ["false xor 42", [true]],
      ["'abc' xor 42", [false]],
      ["'abc' xor {}", []],
      ["'abc' implies false", [false]],
      ["'abc' implies true", [true]],
      ["'abc' implies {}", []],
      ["true implies 'abc'", [true]],
      ["{} implies 'abc'", [true]],
      ["false implies 42", [true]],
      ["'abc' implies 42", [true]],
    ];

    for (const [expression, expected] of cases) {
      it(`${expression} = ${JSON.stringify(expected)}`, async () => {
        const analysis = await analyze(expression);
        expect(analysis.diagnostics.filter(d => d.severity === DiagnosticSeverity.Error)).toEqual([]);
        expect(await evaluate(expression)).toEqual(expected);
      });
    }
  });

  describe('operands the analyzer knows are not Boolean: typed FHIR paths', () => {
    const role = { resourceType: 'PractitionerRole', active: true, practitioner };
    const cases: Array<[string, unknown[]]> = [
      ['PractitionerRole.practitioner or PractitionerRole.organization', [true]],
      ['PractitionerRole.organization or PractitionerRole.practitioner', [true]],
      ['PractitionerRole.practitioner and PractitionerRole.organization', []],
      ['PractitionerRole.practitioner and PractitionerRole.active', [true]],
      ['PractitionerRole.practitioner xor PractitionerRole.active', [false]],
      ['PractitionerRole.practitioner xor PractitionerRole.organization', []],
      ['PractitionerRole.active implies PractitionerRole.practitioner', [true]],
      ['PractitionerRole.practitioner implies PractitionerRole.active', [true]],
      ['PractitionerRole.practitioner implies PractitionerRole.organization', []],
    ];

    for (const [expression, expected] of cases) {
      it(`${expression} = ${JSON.stringify(expected)}`, async () => {
        const modelProvider = await getInitializedModelProvider();
        const analysis = await analyze(expression, { modelProvider });
        expect(analysis.diagnostics.filter(d => d.severity === DiagnosticSeverity.Error)).toEqual([]);
        expect(await evaluate(expression, { input: role, modelProvider })).toEqual(expected);
      });
    }

    it('unqualified paths evaluated with the type of the input known', async () => {
      const modelProvider = await getInitializedModelProvider();
      const inputType = await modelProvider.getType('PractitionerRole');
      const expression = 'practitioner or organization';
      const analysis = await analyze(expression, { modelProvider, inputType });
      expect(analysis.diagnostics.filter(d => d.severity === DiagnosticSeverity.Error)).toEqual([]);
      expect(await evaluate(expression, { input: role, modelProvider, inputType })).toEqual([true]);
    });

    it('the result of a logical operator is typed as a single Boolean', async () => {
      const modelProvider = await getInitializedModelProvider();
      for (const operator of ['or', 'and', 'xor', 'implies']) {
        const analysis = await analyze(`PractitionerRole.practitioner ${operator} PractitionerRole.organization`, { modelProvider });
        expect(analysis.ast.typeInfo).toMatchObject({ type: 'Boolean', singleton: true });
      }
    });
  });

  // NOT part of the fix - the behaviour that stays as it was, pinned so that it does not change by accident.
  describe('unchanged: an operand the analyzer knows has several items is still rejected', () => {
    for (const operator of ['or', 'and', 'xor', 'implies']) {
      it(`(1 | 2) ${operator} true`, async () => {
        const analysis = await analyze(`(1 | 2) ${operator} true`);
        expect(analysis.diagnostics.map(d => d.message)).toEqual([
          `Operator '${operator}' cannot be applied to types Integer[] and Boolean`,
        ]);
        await expect(evaluate(`(1 | 2) ${operator} true`)).rejects.toThrow('cannot be applied to types Integer[] and Boolean');
      });
    }
  });
});
