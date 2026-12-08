import type { OperatorDefinition } from '../types';
import { PRECEDENCE } from '../types';
import type { OperationEvaluator } from '../types';
import { box } from '../interpreter/boxing';
import { booleanOperand } from './boolean-operand';

export const evaluate: OperationEvaluator = async (input, context, left, right) => {
  // Three-valued logic implementation
  
  // One item that is not a Boolean evaluates to true, several items are an error
  // (singleton evaluation of collections)
  const leftValue = booleanOperand(left, "left operand of 'and'");

  // false and anything = false; the right operand is not looked at (the interpreter short-circuits the same way)
  if (leftValue === false) {
    return { value: [box(false, { type: 'Boolean', singleton: true })], context };
  }

  const rightValue = booleanOperand(right, "right operand of 'and'");
  
  // If either operand is false, result is false
  if (rightValue === false) {
    return { value: [box(false, { type: 'Boolean', singleton: true })], context };
  }
  
  // If both operands are true, result is true
  if (leftValue === true && rightValue === true) {
    return { value: [box(true, { type: 'Boolean', singleton: true })], context };
  }
  
  // Otherwise (an empty operand), result is empty
  return { value: [], context };
};

export const andOperator: OperatorDefinition & { evaluate: OperationEvaluator } = {
  symbol: 'and',
  name: 'and',
  checksSingletonAtRuntime: true,
  doesNotPropagateEmpty: true,  // Three-valued logic: false and empty = false
  category: ['logical'],
  precedence: PRECEDENCE.AND,
  associativity: 'left',
  description: 'Returns true if both operands evaluate to true, false if either operand evaluates to false, and the empty collection ({ }) otherwise',
  examples: ['active and verified', 'Patient.active and Patient.gender = "male"'],
  signatures: [
    {
      name: 'and',
      left: { type: 'Any', singleton: true },
      right: { type: 'Any', singleton: true },
      result: { type: 'Boolean', singleton: true }
    }
  ],
  evaluate
};