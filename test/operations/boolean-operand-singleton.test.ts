import { describe, it, expect } from 'bun:test';
import { evaluate, analyze, DiagnosticSeverity, ErrorCodes } from '../../src/index.node';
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

  // Singleton evaluation, the last branch: a collection of several items where one is expected ends the
  // evaluation with an error. The analyzer cannot know how many items a 0..* element will hold, so it
  // warns and lets the expression run; the operator signals the error when the items are really several.
  describe('an operand of several items is an error at evaluation, a warning at analysis', () => {
    for (const operator of ['or', 'and', 'xor', 'implies']) {
      it(`(1 | 2) ${operator} true`, async () => {
        const analysis = await analyze(`(1 | 2) ${operator} true`);
        expect(analysis.diagnostics.filter(d => d.severity === DiagnosticSeverity.Error)).toEqual([]);
        expect(analysis.diagnostics.map(d => [d.severity, d.code, d.message])).toEqual([[
          DiagnosticSeverity.Warning,
          ErrorCodes.COLLECTION_AS_SINGLETON,
          `The left operand of '${operator}' is a collection (Integer[]): evaluation ends with an error if it has more than one item`,
        ]]);
        expect(analysis.ast.typeInfo).toMatchObject({ type: 'Boolean', singleton: true });
        await expect(evaluate(`(1 | 2) ${operator} true`)).rejects.toMatchObject({
          code: ErrorCodes.SINGLETON_REQUIRED,
          message: `left operand of '${operator}' requires a single item, but collection has 2 items`,
        });
      });
    }

    it('the right operand is not looked at when the left one decides the result', async () => {
      expect(await evaluate('true or (1 | 2)')).toEqual([true]);
      expect(await evaluate('false and (1 | 2)')).toEqual([false]);
      expect(await evaluate('false implies (1 | 2)')).toEqual([true]);
      await expect(evaluate('false or (1 | 2)')).rejects.toMatchObject({ code: ErrorCodes.SINGLETON_REQUIRED });
      await expect(evaluate('true and (1 | 2)')).rejects.toMatchObject({ code: ErrorCodes.SINGLETON_REQUIRED });
      await expect(evaluate('true implies (1 | 2)')).rejects.toMatchObject({ code: ErrorCodes.SINGLETON_REQUIRED });
      await expect(evaluate('{} xor (1 | 2)')).rejects.toMatchObject({ code: ErrorCodes.SINGLETON_REQUIRED });
    });

    // The example of the specification, "Singleton Evaluation of Collections":
    //   Patient.active and Patient.gender and Patient.telecom
    //   "Assuming the Patient instance has an active value of true, a gender of female and a single telecom
    //    element, this expression will result in true. However, consider a different instance of Patient that
    //    has ... multiple telecom elements, then this expression will result in an error"
    describe('the example of the specification, with the type model', () => {
      const expression = 'Patient.active and Patient.gender and Patient.telecom';
      const phone = (value: string) => ({ system: 'phone', value });
      const patient = { resourceType: 'Patient', active: true, gender: 'female', telecom: [phone('1')] };

      it('a 0..* element is a warning, not an error', async () => {
        const modelProvider = await getInitializedModelProvider();
        const analysis = await analyze(expression, { modelProvider });
        expect(analysis.diagnostics.map(d => [d.severity, d.code, d.message])).toEqual([[
          DiagnosticSeverity.Warning,
          ErrorCodes.COLLECTION_AS_SINGLETON,
          "The right operand of 'and' is a collection (ContactPoint[]): evaluation ends with an error if it has more than one item",
        ]]);
      });

      it('one telecom: true', async () => {
        const modelProvider = await getInitializedModelProvider();
        expect(await evaluate(expression, { input: patient, modelProvider })).toEqual([true]);
        expect(await evaluate(expression, { input: patient })).toEqual([true]);
      });

      it('no telecom: empty', async () => {
        const modelProvider = await getInitializedModelProvider();
        expect(await evaluate(expression, { input: { ...patient, telecom: undefined }, modelProvider })).toEqual([]);
      });

      it('two telecoms: an error, with and without the type model', async () => {
        const modelProvider = await getInitializedModelProvider();
        const two = { ...patient, telecom: [phone('1'), phone('2')] };
        const error = { code: ErrorCodes.SINGLETON_REQUIRED, message: "right operand of 'and' requires a single item, but collection has 2 items" };
        await expect(evaluate(expression, { input: two, modelProvider })).rejects.toMatchObject(error);
        await expect(evaluate(expression, { input: two })).rejects.toMatchObject(error);
      });

      it('active is false: false, telecom is not looked at', async () => {
        const modelProvider = await getInitializedModelProvider();
        const two = { ...patient, active: false, telecom: [phone('1'), phone('2')] };
        expect(await evaluate(expression, { input: two, modelProvider })).toEqual([false]);
      });
    });

    describe('us-core-13 in its old form, with the type of the input known', () => {
      const expression = 'practitioner or organization or healthcareService or location';
      const location = (n: number) => ({ reference: `Location/${n}` });

      it('one location: true', async () => {
        const modelProvider = await getInitializedModelProvider();
        const inputType = await modelProvider.getType('PractitionerRole');
        const input = { resourceType: 'PractitionerRole', location: [location(1)] };
        expect(await evaluate(expression, { input, modelProvider, inputType })).toEqual([true]);
      });

      it('practitioner and two locations: true, location is not looked at', async () => {
        const modelProvider = await getInitializedModelProvider();
        const inputType = await modelProvider.getType('PractitionerRole');
        const input = { resourceType: 'PractitionerRole', practitioner, location: [location(1), location(2)] };
        expect(await evaluate(expression, { input, modelProvider, inputType })).toEqual([true]);
      });

      // The HL7 Java engine ends with "Unable to evaluate as a boolean" here too; US Core 9.0.0 rewrote
      // the invariant with .exists(), which works for any number of items.
      it('two locations and nothing else: an error', async () => {
        const modelProvider = await getInitializedModelProvider();
        const inputType = await modelProvider.getType('PractitionerRole');
        const input = { resourceType: 'PractitionerRole', location: [location(1), location(2)] };
        await expect(evaluate(expression, { input, modelProvider, inputType })).rejects.toMatchObject({
          code: ErrorCodes.SINGLETON_REQUIRED,
          message: "right operand of 'or' requires a single item, but collection has 2 items",
        });
        expect(await evaluate('practitioner.exists() or organization.exists() or healthcareService.exists() or location.exists()', { input, modelProvider, inputType })).toEqual([true]);
      });
    });

    it('every other operator that takes one item does the same: a warning at analysis, an error at evaluation', async () => {
      const analysis = await analyze("(1 | 2) + 1");
      expect(analysis.diagnostics.map(d => [d.severity, d.code, d.message])).toEqual([
        [DiagnosticSeverity.Warning, 'FP7003', "The left operand of '+' is a collection (Integer[]): evaluation ends with an error if it has more than one item"],
      ]);
      await expect(evaluate("(1 | 2) + 1")).rejects.toMatchObject({ code: 'FP2003' });
    });
  });
});
