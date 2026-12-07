import type { OperatorDefinition } from '../types';
import { PRECEDENCE } from '../types';
import type { OperationEvaluator } from '../types';
import { box } from '../interpreter/boxing';
import { booleanOperand } from './boolean-operand';

export const evaluate: OperationEvaluator = async (input, context, left, right) => {
  // Three-valued logic implementation
  
  // One item that is not a Boolean evaluates to true (singleton evaluation of collections)
  const leftValue = booleanOperand(left);
  const rightValue = booleanOperand(right);
  
  // If either operand is true, result is true
  if (leftValue === true || rightValue === true) {
    return { value: [box(true, { type: 'Boolean', singleton: true })], context };
  }
  
  // If both operands are false, result is false
  if (leftValue === false && rightValue === false) {
    return { value: [box(false, { type: 'Boolean', singleton: true })], context };
  }
  
  // Otherwise (an empty operand, or several items whose first one is not a Boolean), result is empty
  return { value: [], context };
};

export const orOperator: OperatorDefinition & { evaluate: OperationEvaluator } = {
  symbol: 'or',
  name: 'or',
  doesNotPropagateEmpty: true,  // Three-valued logic: true or empty = true
  category: ['logical'],
  precedence: PRECEDENCE.OR,
  associativity: 'left',
  description: 'Returns false if both operands evaluate to false, true if either operand evaluates to true, and empty ({ }) otherwise',
  examples: ['true or false', 'Patient.active or Patient.gender = "female"'],
  signatures: [{
    name: 'or',
    // Any, as in 'and': one item of any type is a valid Boolean operand (it evaluates to true)
    left: { type: 'Any', singleton: true },
    right: { type: 'Any', singleton: true },
    result: { type: 'Boolean', singleton: true },
  }],
  evaluate
};