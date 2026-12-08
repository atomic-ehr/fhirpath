import { describe, it, expect } from 'bun:test';
import { analyze, evaluate, DiagnosticSeverity, ErrorCodes } from '../../src/index.node';

describe('Singleton error messages', () => {
  it('warns at analysis and ends the evaluation with an error for a collection where one item is expected', async () => {
    // substring expects a singleton string but split returns a collection
    const expression = "'hello world'.split(' ').substring(0, 5)";
    const result = await analyze(expression);

    expect(result.diagnostics).toHaveLength(1);
    const warning = result.diagnostics[0];

    expect(warning?.severity).toBe(DiagnosticSeverity.Warning);
    expect(warning?.code).toBe(ErrorCodes.COLLECTION_AS_SINGLETON);
    expect(warning?.message).toContain('The input of substring() is a collection (String[])');

    // two items at run time: the evaluation ends with an error, one item: a result
    await expect(evaluate(expression)).rejects.toMatchObject({ code: ErrorCodes.SINGLETON_REQUIRED });
    expect(await evaluate("'hello'.split(' ').substring(0, 2)")).toEqual(['he']);
  });
  
  it('should use generic error for different type mismatches', async () => {
    // substring expects String but gets Integer
    const result = await analyze("5.substring(0, 2)");
    
    expect(result.diagnostics).toHaveLength(1);
    const error = result.diagnostics[0];
    
    expect(error?.code).toBe(ErrorCodes.INVALID_OPERAND_TYPE);
    expect(error?.message).toContain('Cannot apply substring() to Integer');
  });
});