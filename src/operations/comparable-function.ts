import type { FunctionDefinition, FunctionEvaluator } from '../types';
import type { FHIRPathValue } from '../interpreter/boxing';
import { box, unbox } from '../interpreter/boxing';
import type { QuantityValue } from '../complex-types/quantity-value';
import { compareQuantities } from '../complex-types/quantity-value';
import { Errors } from '../errors';

/** A quantity to compare, 'no-value' for a Quantity without a value, undefined for anything else. */
function asQuantity(item: FHIRPathValue): QuantityValue | 'no-value' | undefined {
  const value: unknown = unbox(item);
  if (typeof value === 'number') {
    // "the integer will implicitly convert to a Quantity with unit '1'"
    return { value, unit: '1' };
  }
  if (!value || typeof value !== 'object') {
    return undefined;
  }
  const quantity = value as { value?: unknown; unit?: unknown; code?: unknown };
  const unit = typeof quantity.code === 'string' ? quantity.code : typeof quantity.unit === 'string' ? quantity.unit : undefined;
  if (unit === undefined) {
    return undefined;
  }
  return typeof quantity.value === 'number' ? { value: quantity.value, unit } : 'no-value';
}

/**
 * comparable(other : Quantity) : Boolean
 *
 * "Comparable means that both have values, and the units are the same (irrespective of the system), or ...
 * the codes are comparable within that system. If either or both inputs are empty, or either input is not
 * a single Quantity value, the result is empty ({ })."
 */
export const evaluate: FunctionEvaluator = async (input, context, args, evaluator) => {
  if (args.length !== 1) {
    throw Errors.wrongArgumentCount('comparable', 1, args.length);
  }
  if (input.length !== 1) {
    return { value: [], context };
  }
  const other = await evaluator(args[0]!, input, context);
  if (other.value.length !== 1) {
    return { value: [], context };
  }
  const left = asQuantity(input[0]!);
  const right = asQuantity(other.value[0]!);
  if (left === undefined || right === undefined) {
    return { value: [], context };
  }
  const comparable = left !== 'no-value' && right !== 'no-value'
    && (left.unit === right.unit || compareQuantities(left, right) !== null);
  return { value: [box(comparable, { type: 'Boolean', singleton: true })], context };
};

export const comparableFunction: FunctionDefinition & { evaluate: FunctionEvaluator } = {
  name: 'comparable',
  category: ['quantity'],
  description: 'Returns true if the input Quantity can be compared with the other Quantity: the units are the same or commensurable.',
  examples: ["1 'mg'.comparable(2 'mg')", "1 'm'.comparable(20 'cm')"],
  signatures: [{
    name: 'comparable',
    input: { type: 'Any', singleton: false },
    parameters: [
      { name: 'other', type: { type: 'Any', singleton: false } },
    ],
    result: { type: 'Boolean', singleton: true },
  }],
  evaluate,
};
