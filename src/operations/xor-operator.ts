import type { OperatorDefinition } from '../types';
import { PRECEDENCE } from '../types';
import type { OperationEvaluator } from '../types';
import { box } from '../interpreter/boxing';
import { booleanOperand } from './boolean-operand';

export const evaluate: OperationEvaluator = async (input, context, left, right) => {
  // One item that is not a Boolean evaluates to true, several items are an error
  // (singleton evaluation of collections)
  const l = booleanOperand(left, "left operand of 'xor'");
  const r = booleanOperand(right, "right operand of 'xor'");
  // Three-valued logic for XOR: an empty operand gives empty
  if (l === undefined || r === undefined) {
    return { value: [], context };
  }
  return { value: [box(l !== r, { type: 'Boolean', singleton: true })], context };
};

export const xorOperator: OperatorDefinition & { evaluate: OperationEvaluator } = {
  symbol: 'xor',
  name: 'xor',
  checksSingletonAtRuntime: true,
  doesNotPropagateEmpty: true,  // an empty operand gives empty, but the other operand is still checked
  category: ['logical'],
  precedence: PRECEDENCE.XOR,
  associativity: 'left',
  description: 'Returns true if exactly one of the operands evaluates to true, false if either both operands evaluate to true or both operands evaluate to false, and empty ({ }) otherwise',
  examples: ['true xor false', 'Patient.active xor Patient.deceased.exists()'],
  signatures: [{
    name: 'xor',
    // Any, as in 'and': one item of any type is a valid Boolean operand (it evaluates to true)
    left: { type: 'Any', singleton: true },
    right: { type: 'Any', singleton: true },
    result: { type: 'Boolean', singleton: true },
  }],
  evaluate
};