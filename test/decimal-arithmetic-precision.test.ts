import { describe, it, expect } from 'bun:test';
import { evaluate } from '../src/index.node';

// Decimal has decimal (not binary) semantics with a step size of 10^-8: 0.1 + 0.2 is 0.3.
describe('decimal arithmetic has no binary floating-point noise', () => {
  const cases: Array<[string, unknown[]]> = [
    ['0.1 + 0.2 = 0.3', [true]],
    ['0.1 + 0.2', [0.3]],
    ['0.1 + 0.2 + 0.3 = 0.6', [true]],
    ['0.3 - 0.1 = 0.2', [true]],
    ['1.1 * 1.1', [1.21]],
    ['(0.1 + 0.2) * 10 = 3', [true]],
    ['0.3 / 0.1 = 3', [true]],
    ['2.0 * 1.15 = 2.3', [true]],
    ["0.1 'mg' + 0.2 'mg' = 0.3 'mg'", [true]],
    ["3 * 0.1 'mg' = 0.3 'mg'", [true]],
    ['(0.1 + 0.2).toString()', ['0.3']],
  ];
  for (const [expr, expected] of cases) {
    it(expr, async () => {
      expect(await evaluate(expr, {})).toEqual(expected);
    });
  }

  it('a value read from data', async () => {
    expect(await evaluate('a + b = 0.3', { input: { a: 0.1, b: 0.2 } })).toEqual([true]);
  });

  it('keeps real differences', async () => {
    expect(await evaluate('0.1 + 0.2 = 0.30000001', {})).toEqual([false]);
    expect(await evaluate('0.1 + 0.2 > 0.3', {})).toEqual([false]);
    expect(await evaluate('1 / 3 > 0.33333333', {})).toEqual([true]);
  });
});
