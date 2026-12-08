import { describe, it, expect } from 'bun:test';
import { readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';
import * as nodeEntry from '../../src/index.node';
import * as browserEntry from '../../src/index.browser';

const { evaluate, analyze, FHIRPathError, ErrorCodes } = nodeEntry;

// Plain `Error`s that may stay: they cannot leave evaluate() or analyze().
const ALLOWED_PLAIN_ERRORS = [
  // Thrown by `new FHIRModelProviderBase()` itself, never during evaluation.
  "src/model-provider.common.ts: throw new Error(\"FHIRModelProviderBase can't be instantiated directly.\");",
];

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return path.endsWith('.ts') && !path.endsWith('.d.ts') ? [path] : [];
  });
}

async function thrownBy(run: () => Promise<unknown>): Promise<unknown> {
  try {
    await run();
  } catch (error) {
    return error;
  }
  throw new Error('expected an error');
}

describe('every error out of evaluate() and analyze() has a stable code', () => {
  it('src throws no plain Error outside the allowed list', () => {
    const found: string[] = [];
    for (const file of sourceFiles(join(import.meta.dir, '../../src'))) {
      const rel = file.slice(file.indexOf('src/'));
      readFileSync(file, 'utf-8').split('\n').forEach((line) => {
        if (/\bnew (Type|Range|Syntax|Reference)?Error\(/.test(line)) {
          found.push(`${rel}: ${line.trim()}`);
        }
      });
    }
    expect(found).toEqual(ALLOWED_PLAIN_ERRORS);
  });

  const cases: Array<[string, string, string]> = [
    ['(1 | 2).as(Integer)', ErrorCodes.SINGLETON_REQUIRED, 'as() can only be used on single values, not on collections'],
    ['(true | false).not()', ErrorCodes.SINGLETON_REQUIRED, 'not() can only be applied to a single item'],
    ["'a'.matches('(')", ErrorCodes.INVALID_STRING_OPERATION, 'Invalid regular expression in matches(): '],
    ["'a'.matchesFull('(')", ErrorCodes.INVALID_STRING_OPERATION, 'Invalid regular expression in matchesFull(): '],
    ["'a'.replaceMatches('(', 'b')", ErrorCodes.INVALID_STRING_OPERATION, 'Invalid regular expression in replaceMatches(): '],
    ['@2020-13-01', ErrorCodes.INVALID_DATE_TIME_FORMAT, 'Month must be between 1 and 12'],
    ['@T25:00', ErrorCodes.INVALID_DATE_TIME_FORMAT, 'Hour must be between 0 and 23'],
    ['@2020-01-01 + 100000 years', ErrorCodes.INVALID_DATE_TIME_FORMAT, 'Year must be between 1 and 9999'],
    ['@T10:00 + 1 year', ErrorCodes.UNSUPPORTED_TEMPORAL_UNIT_FOR_TYPE, 'Cannot add year to Time'],
    ['1 month * 1 month', ErrorCodes.INCOMPATIBLE_UNITS, 'Cannot multiply calendar duration units: month * month'],
    ["1 month * 1 'kg'", ErrorCodes.INCOMPATIBLE_UNITS, 'Cannot multiply calendar duration with non-calendar units: month * kg'],
    ['1 month / 1 month', ErrorCodes.INCOMPATIBLE_UNITS, 'Cannot divide calendar duration units: month / month'],
    ['1.as(1 + 1)', ErrorCodes.EXPECTED_TYPE_NAME, 'as() requires a type name as argument, got Binary'],
    ['1.is(1 + 1)', ErrorCodes.EXPECTED_TYPE_NAME, 'is() requires a type name as argument, got Binary'],
    ['1.as(string1)', ErrorCodes.INVALID_OPERATION, 'Unknown type: string1'],
    ["'abc", ErrorCodes.INVALID_SYNTAX, 'Lexer error at 1:5: Unterminated string'],
    ['1 /* open', ErrorCodes.INVALID_SYNTAX, 'Lexer error at 1:10: Unclosed multi-line comment'],
    [Array(20000).fill('1').join(' + '), ErrorCodes.RESOURCE_EXHAUSTED, 'Maximum call stack size exceeded'],
  ];

  for (const [expression, code, message] of cases) {
    it(`evaluate(${expression.slice(0, 40)}) -> ${code}`, async () => {
      const error = await thrownBy(() => evaluate(expression, { input: {} }));
      expect(error).toBeInstanceOf(FHIRPathError);
      expect((error as InstanceType<typeof FHIRPathError>).code).toBe(code);
      expect((error as Error).message.startsWith(message)).toBe(true);
    });
  }

  it('analyze() throws coded errors for bad literals', async () => {
    const error = await thrownBy(() => analyze('@2020-13-01'));
    expect(error).toBeInstanceOf(FHIRPathError);
    expect((error as InstanceType<typeof FHIRPathError>).code).toBe(ErrorCodes.INVALID_DATE_TIME_FORMAT);
  });

  it('an exception from the caller\'s model provider leaves with a code and keeps the cause', async () => {
    const boom = new Error('provider is down');
    const provider = {
      getType: async () => { throw boom; },
      getElementType: async () => undefined,
      ofType: () => undefined,
      getElementNames: () => [],
      getChildrenType: async () => undefined,
      getElements: async () => [],
      getResourceTypes: async () => { throw boom; },
      getComplexTypes: async () => [],
      getPrimitiveTypes: async () => [],
    };
    const error = await thrownBy(() => evaluate('1', { modelProvider: provider as never }));
    expect(error).toBeInstanceOf(FHIRPathError);
    expect((error as InstanceType<typeof FHIRPathError>).code).toBe(ErrorCodes.INTERNAL_ERROR);
    expect((error as Error).message).toBe('provider is down');
    expect((error as { cause?: unknown }).cause).toBe(boom);
  });

  it('FHIRPathError and ErrorCodes are exported from the node and browser entry points', async () => {
    for (const entry of [nodeEntry, browserEntry]) {
      expect(entry.FHIRPathError).toBe(FHIRPathError);
      expect(String(entry.ErrorCodes.SINGLETON_REQUIRED)).toBe('FP2003');
      const error = await thrownBy(() => entry.evaluate('(1 | 2).as(Integer)'));
      expect(error).toBeInstanceOf(entry.FHIRPathError);
    }
  });
});
