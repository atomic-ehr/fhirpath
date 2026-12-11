import { describe, it, expect } from 'bun:test';
import { evaluate, analyze } from '../src/index.node';
import type { TypeInfo } from '../src/types';
import { getInitializedModelProvider } from './utils/model-provider-singleton';

const patient = {
  resourceType: 'Patient',
  active: true,
  birthDate: '1974-12-25',
  name: [{ given: ['Peter', 'James'], family: 'Chalmers' }],
  maritalStatus: { text: 'married' },
};

type Case = [expression: string, expected: unknown[]];

async function withModel(expression: string): Promise<unknown[]> {
  const modelProvider = await getInitializedModelProvider();
  const inputType: TypeInfo = { type: 'Patient' as TypeInfo['type'], singleton: true };
  return evaluate(expression, { input: patient, modelProvider, inputType });
}

function both(title: string, cases: Case[]): void {
  describe(title, () => {
    for (const [expression, expected] of cases) {
      it(`${expression} without a model`, async () => {
        expect(await evaluate(expression, { input: patient })).toEqual(expected);
      });
      it(`${expression} with the R4 model`, async () => {
        expect(await withModel(expression)).toEqual(expected);
      });
    }
  });
}

// "If both operands are collections with a single item, they must be of the same type
// (or be implicitly convertible to the same type)" - values of different types are not equal.
both('equality of values of different types', [
  ["1 = 'a'", [false]],
  ["'a' = 1", [false]],
  ["1 != 'a'", [true]],
  ["true = 'true'", [false]],
  ['1 = true', [false]],
  ['1 = @2020', [false]],
  ["1 'mg' = 'a'", [false]],
  ["name.first() = 'Peter'", [false]],
  ["'Peter' = name.first()", [false]],
  ["name.first() != 'Peter'", [true]],
  ['name.first() = 1', [false]],
  // still decided by the values
  ['1 = 1.0', [true]],
  ["23 = 23 '1'", [true]],
  ['name.first() = name.first()', [true]],
  // not commensurable units, a partial date: empty, as before
  ["1 'cm' = 1 's'", []],
  ['@2020 = @2020-01', []],
]);

// "the result being the same as the input type"; "The result of a division is always either Decimal or Quantity";
// boundaries are defined for Decimal, so an Integer input gives a Decimal.
both('result type of arithmetic and of boundaries', [
  ['(2 * 3) is Integer', [true]],
  ['(1.5 * 2) is Decimal', [true]],
  ['(2 * 3.0) is Decimal', [true]],
  ['(5 / 2) is Decimal', [true]],
  ['(4 / 2) is Decimal', [true]],
  ['(4 / 2) is Integer', [false]],
  ['(1.5 + 1.5) is Decimal', [true]],
  ['(3 - 1.0) is Decimal', [true]],
  ['(1 + 2) is Integer', [true]],
  ['4 / 2', [2]],
  ['1.5 + 1.5', [3]],
  ['1.lowBoundary(0) is Decimal', [true]],
  ['9.highBoundary(0) is Decimal', [true]],
  ['(-9).lowBoundary(0)', [-10]],
]);

both('comparable()', [
  ["1 'cm'.comparable(1 '[in_i]')", [true]],
  ["1 'cm'.comparable(1 '[s]')", [false]],
  ["1 'cm'.comparable(1 's')", [false]],
  ["1 'mg'.comparable(2 'mg')", [true]],
  ["1 'm'.comparable(20 'cm')", [true]],
  ["2 '1'.comparable(3)", [true]],
  ['1.comparable(2)', [true]],
  // "If either or both inputs are empty, or either input is not a single Quantity value, the result is empty"
  ["1 'cm'.comparable({})", []],
  ["{}.comparable(1 'cm')", []],
  ["1 'cm'.comparable('a')", []],
  ["(1 'cm' | 2 'cm').comparable(1 'cm')", []],
]);

both('type() of System values', [
  ['1.type().namespace', ['System']],
  ['1.type().name', ['Integer']],
  ["'abc'.type().name", ['String']],
  ['true.type().name', ['Boolean']],
  ['1.5.type().name', ['Decimal']],
  ['(1 + 2).type().name', ['Integer']],
  ["(1 'mg' - 2 'mg').type().namespace", ['System']],
  ['@2020.type().name', ['Date']],
  ["'abc'.type().baseType", ['System.Any']],
  ["('John' | 'Mary').type().name", ['String', 'String']],
  ['{}.type()', []],
]);

both('%resource and %rootResource without passing them', [
  ['%resource.name.count()', [1]],
  ['%rootResource.active', [true]],
  ['name.where($this = %resource.name.first()).count()', [1]],
  ['(Patient = %resource)', [true]],
]);

both('qualified System type names as function arguments', [
  ["(4 'mg').ofType(System.Quantity).count()", [1]],
  ["'a'.ofType(System.String).count()", [1]],
  ["'a'.as(System.String)", ['a']],
  ["'a'.as(System.Integer).empty()", [true]],
  ['(1 + 2).ofType(System.Integer)', [3]],
]);

describe('with the R4 model', () => {
  const cases: Case[] = [
    ['Patient.type().namespace', ['FHIR']],
    ['Patient.type().name', ['Patient']],
    ['Patient.type().baseType', ['FHIR.DomainResource']],
    ['Patient.active.type().namespace', ['FHIR']],
    ['Patient.active.type().name', ['boolean']],
    ['Patient.name.given.first().type().name', ['string']],
    ['Patient.maritalStatus.type().name', ['CodeableConcept']],
    ['Patient.maritalStatus.type().baseType', ['FHIR.Element']],
    ['Patient.ofType(FHIR.Patient).type().name', ['Patient']],
    ['Patient.ofType(FHIR.`Patient`).type().name', ['Patient']],
    ['Patient.name.given.ofType(FHIR.string).count()', [2]],
    ['Patient.name.given.ofType(System.String).count()', [0]],
    ['Patient.name.given.first().as(FHIR.string)', ['Peter']],
    ['Patient.name.given.first().as(System.String).empty()', [true]],
    ['(Patient.name.given.first() as FHIR.string)', ['Peter']],
    ['(1 + 2).ofType(FHIR.integer).empty()', [true]],
    ['Patient.name.first().ofType(FHIR.HumanName).count()', [1]],
  ];
  for (const [expression, expected] of cases) {
    it(expression, async () => {
      expect(await withModel(expression)).toEqual(expected);
    });
  }
});

// "If the identifier cannot be resolved to a valid type identifier, the evaluator will throw an error."
describe('a qualified type name that does not exist', () => {
  const unknown = [
    'Patient.name.given.ofType(FHIR.String)',
    'Patient.name.given.first().as(FHIR.String)',
    '(Patient.name.given.first() as FHIR.STRING)',
    'Patient.name.given.ofType(System.string)',
    'Patient.name.given.ofType(Foo.Bar)',
    'Patient.name.given.ofType(FHIR.Nope)',
  ];
  for (const expression of unknown) {
    it(`${expression} is an error`, async () => {
      await expect(withModel(expression)).rejects.toMatchObject({ code: 'FP6005' });
    });
  }

  it('type names are case sensitive in is()', async () => {
    expect(await withModel('Patient.name.given.first().is(FHIR.String)')).toEqual([false]);
    expect(await withModel('Patient.name.given.first().is(FHIR.string)')).toEqual([true]);
  });
});

describe('type() without a model', () => {
  it('is empty for a value whose type is not known', async () => {
    expect(await evaluate('name.first().type()', { input: patient })).toEqual([]);
    expect(await evaluate('active.type()', { input: patient })).toEqual([]);
  });

  it('names a resource by its resourceType', async () => {
    expect(await evaluate('type().name', { input: patient })).toEqual(['Patient']);
  });
});

describe('analyze()', () => {
  it('accepts %resource and %rootResource', async () => {
    const result = await analyze('%resource.name.exists() and %rootResource.active');
    expect(result.diagnostics.filter((d) => d.severity === 1)).toEqual([]);
  });

  it('still rejects an unknown variable', async () => {
    const result = await analyze('%nothing.name');
    expect(result.diagnostics.map((d) => d.code)).toContain('FP1004');
  });

  it('a variable named resource passed by the caller wins', async () => {
    expect(await evaluate('%resource', { input: patient, variables: { resource: 'mine' } })).toEqual(['mine']);
  });
});
