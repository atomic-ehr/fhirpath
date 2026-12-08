import { describe, it, expect } from 'bun:test';
import { evaluate, analyze, DiagnosticSeverity, ErrorCodes } from '../../src/index.node';
import { getInitializedModelProvider } from '../utils/model-provider-singleton';

// FHIRPath, "Singleton Evaluation of Collections": a collection of several items where ONE item is
// expected ends the evaluation with an error. It never means "take the first item" or "empty".

const patient = {
  resourceType: 'Patient',
  active: true,
  name: [
    { family: 'Chalmers', given: ['Peter', 'James'] },
    { family: 'Windsor', given: ['Jim'] },
  ],
  telecom: [{ system: 'phone', value: '1' }],
};

async function run(expression: string, input: unknown = patient): Promise<unknown> {
  try {
    return await evaluate(expression, { input });
  } catch (e: unknown) {
    return `error ${(e as { code?: string }).code}`;
  }
}

describe('Several items where one is expected: an error at evaluation', () => {
  describe('operators that take single items (Math, Comparison, in, &, is, as, unary)', () => {
    const several: Array<[string, string]> = [
      ["name.given + 'x'", 'left'],
      ["'x' + name.given", 'right'],
      ['(1 | 2) - 1', 'left'],
      ['3 - (1 | 2)', 'right'],
      ['(1 | 2) * 2', 'left'],
      ['2 * (1 | 2)', 'right'],
      ['(1 | 2) / 2', 'left'],
      ['2 / (1 | 2)', 'right'],
      ['(1 | 2) div 2', 'left'],
      ['2 div (1 | 2)', 'right'],
      ['(1 | 2) mod 2', 'left'],
      ['2 mod (1 | 2)', 'right'],
      ["name.given > 'A'", 'left'],
      ["'A' < name.given", 'right'],
      ['(1 | 2) >= 1', 'left'],
      ['1 <= (1 | 2)', 'right'],
      ['(1 | 2) in (1 | 2 | 3)', 'left'],
      ['(1 | 2) contains (1 | 2)', 'right'],
      ["name.given & 'x'", 'left'],
      ["'x' & name.given", 'right'],
      ['(1 | 2) is Integer', 'left'],
      ['(1 | 2) as Integer', 'left'],
      ['-(1 | 2)', 'operand'],
      ['+(1 | 2)', 'operand'],
    ];
    for (const [expression] of several) {
      it(`${expression} ends with FP2003`, async () => {
        expect(await run(expression)).toBe('error FP2003');
      });
    }

    it('names the operator and the side in the message', async () => {
      await expect(evaluate("name.given + 'x'", { input: patient })).rejects.toMatchObject({
        code: ErrorCodes.SINGLETON_REQUIRED,
        message: "left operand of '+' requires a single item, but collection has 3 items",
      });
    });

    it('one item on each side gives a result', async () => {
      expect(await run("name.family.first() + 'x'")).toEqual(['Chalmersx']);
      expect(await run("telecom.value + 'x'")).toEqual(['1x']);
      expect(await run("telecom.value > '0'")).toEqual([true]);
      expect(await run('-(1)')).toEqual([-1]);
      expect(await run('1 is Integer')).toEqual([true]);
      expect(await run('1 as Integer')).toEqual([1]);
    });

    it('an empty operand still gives empty, also next to several items', async () => {
      // "the math operators will return an empty collection if one or both of the operands are empty"
      expect(await run('{} + (1 | 2)')).toEqual([]);
      expect(await run('(1 | 2) + {}')).toEqual([]);
      expect(await run('(1 | 2) > {}')).toEqual([]);
      expect(await run('{} in (1 | 2)')).toEqual([]);
    });

    it('operators defined on collections are not affected', async () => {
      expect(await run('(1 | 2) = 1')).toEqual([false]);
      expect(await run('(1 | 2) != 1')).toEqual([true]);
      expect(await run('(1 | 2) ~ (2 | 1)')).toEqual([true]);
      expect(await run('(1 | 2) | 3')).toEqual([1, 2, 3]);
      expect(await run('1 in (1 | 2)')).toEqual([true]);
      expect(await run('(1 | 2) contains 1')).toEqual([true]);
    });
  });

  describe('criteria of where(), all() and exists(): one Boolean by singleton evaluation', () => {
    // where(): "If the result of evaluating the condition is other than a single boolean value, the
    // evaluation will end and signal an error ..., consistent with singleton evaluation of collections"
    it('one item that is not a Boolean counts as true', async () => {
      expect(await run('name.where(family).family')).toEqual(['Chalmers', 'Windsor']);
      expect(await run('name.all(family)')).toEqual([true]);
      expect(await run('name.exists(family)')).toEqual([true]);
      expect(await run("telecom.where('x').value")).toEqual(['1']);
    });

    it('empty criteria is not true', async () => {
      expect(await run('name.where(use)')).toEqual([]);
      expect(await run('name.all(use)')).toEqual([false]);
      expect(await run('name.exists(use)')).toEqual([false]);
    });

    it('a Boolean keeps its value', async () => {
      expect(await run("name.where(family = 'Windsor').given")).toEqual(['Jim']);
      expect(await run("name.all(family = 'Windsor')")).toEqual([false]);
      expect(await run("name.exists(family = 'Windsor')")).toEqual([true]);
    });

    it('several items end the evaluation with an error', async () => {
      expect(await run('name.where(given)')).toBe('error FP2003');
      expect(await run('name.all(given)')).toBe('error FP2003');
      expect(await run('name.exists(given)')).toBe('error FP2003');
    });
  });

  describe('functions that take a single item as input', () => {
    for (const fn of ['toDate()', 'toDateTime()', 'toTime()', 'convertsToDate()', 'convertsToDateTime()', 'convertsToTime()', 'is(String)']) {
      it(`('2020' | '2021').${fn} ends with FP2003`, async () => {
        expect(await run(`('2020' | '2021').${fn}`)).toBe('error FP2003');
      });
    }

    it('functions that reported it as a generic invalid operation now use the singleton code', async () => {
      for (const expression of ["('a' | 'b').toString()", "('a' | 'b').upper()", "('a' | 'b').startsWith('a')", "('a' | 'b').replace('a', 'x')", "(1 | 2) in 3", "name.given & 'x'", "iif(name.given, 1, 2)"]) {
        expect([expression, await run(expression)]).toEqual([expression, 'error FP2003']);
      }
    });

    it('the message texts did not change', async () => {
      await expect(evaluate("('a' | 'b').toString()")).rejects.toMatchObject({
        message: 'Invalid operation: toString can only be used on single values',
      });
      await expect(evaluate('iif((true | false), 1, 2)')).rejects.toMatchObject({
        message: 'Invalid operation: iif condition must be a single boolean value',
      });
    });
  });
});

describe('An operand or input typed as a collection (0..*): a warning at analysis, not an error', () => {
  // "Type safety and strict evaluation": strict compile-time checks are optional, and the default
  // run-time behaviour SHOULD be weakly typed. A 0..* element is valid wherever it holds one item.
  it('evaluates with a model provider when the 0..* element holds one item', async () => {
    const modelProvider = await getInitializedModelProvider();
    for (const [expression, expected] of [
      ["Patient.telecom.value + 'x'", ['1x']],
      ["Patient.telecom.value > '0'", [true]],
      ['Patient.telecom.value.length()', [1]],
      ["Patient.telecom.value.startsWith('1')", [true]],
      ['Patient.telecom.value.toInteger() + 1', [2]],
    ] as Array<[string, unknown[]]>) {
      expect([expression, await evaluate(expression, { input: patient, modelProvider })]).toEqual([expression, expected]);
    }
  });

  it('ends with the run-time error, not an analysis error, when it holds several', async () => {
    const modelProvider = await getInitializedModelProvider();
    await expect(evaluate("Patient.name.given + 'x'", { input: patient, modelProvider })).rejects.toMatchObject({
      code: ErrorCodes.SINGLETON_REQUIRED,
      message: "left operand of '+' requires a single item, but collection has 3 items",
    });
    await expect(evaluate('Patient.name.given.length()', { input: patient, modelProvider })).rejects.toMatchObject({
      code: ErrorCodes.SINGLETON_REQUIRED,
    });
  });

  it('reports FP7003 warnings for operators and for function input', async () => {
    const modelProvider = await getInitializedModelProvider();
    const diagnostics = async (expression: string) =>
      (await analyze(expression, { modelProvider })).diagnostics.map(d => [d.severity, d.code, d.message]);

    expect(await diagnostics("Patient.name.given + 'x'")).toEqual([
      [DiagnosticSeverity.Warning, 'FP7003', "The left operand of '+' is a collection (String[]): evaluation ends with an error if it has more than one item"],
    ]);
    expect(await diagnostics("'A' < Patient.name.given")).toEqual([
      [DiagnosticSeverity.Warning, 'FP7003', "The right operand of '<' is a collection (String[]): evaluation ends with an error if it has more than one item"],
    ]);
    expect(await diagnostics('Patient.name.given.length()')).toEqual([
      [DiagnosticSeverity.Warning, 'FP7003', 'The input of length() is a collection (string[]): evaluation ends with an error if it has more than one item'],
    ]);
    // the side that takes a collection is not reported
    expect(await diagnostics("Patient.name.given contains 'Jim'")).toEqual([]);
    expect(await diagnostics("'Jim' in Patient.name.given")).toEqual([]);
  });

  it('a wrong type is still an error', async () => {
    const result = await analyze("5.substring(0, 2)");
    expect(result.diagnostics.map(d => [d.severity, d.code])).toEqual([[DiagnosticSeverity.Error, ErrorCodes.INVALID_OPERAND_TYPE]]);
    const mixed = await analyze("(1 | 2) + 'x'");
    expect(mixed.diagnostics.map(d => d.severity)).toEqual([DiagnosticSeverity.Error]);
  });
});
