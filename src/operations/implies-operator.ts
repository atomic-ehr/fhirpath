import type { OperatorDefinition } from '../types';
import { PRECEDENCE } from '../types';
import type { OperationEvaluator } from '../types';
import { box } from '../interpreter/boxing';
import { booleanOperand } from './boolean-operand';

export const evaluate: OperationEvaluator = async (input, context, left, right) => {
  // One item that is not a Boolean evaluates to true, several items are an error
  // (singleton evaluation of collections)
  const leftValue = booleanOperand(left, "left operand of 'implies'");

  // false implies anything = true; the right operand is not looked at
  if (leftValue === false) {
    return { value: [box(true, { type: 'Boolean', singleton: true })], context };
  }

  const rightValue = booleanOperand(right, "right operand of 'implies'");

  // true implies y = the Boolean evaluation of y; an empty y stays empty
  if (leftValue === true) {
    if (rightValue === undefined) {
      return { value: [], context };
    }
    return { value: [box(rightValue, { type: 'Boolean', singleton: true })], context };
  }

  // empty implies true = true; empty implies false = empty; empty implies empty = empty
  if (rightValue === true) {
    return { value: [box(true, { type: 'Boolean', singleton: true })], context };
  }
  return { value: [], context };
};

export const impliesOperator: OperatorDefinition & { evaluate: OperationEvaluator } = {
  symbol: 'implies',
  name: 'implies',
  category: ['logical'],
  precedence: PRECEDENCE.IMPLIES,
  associativity: 'right',
  checksSingletonAtRuntime: true,
  doesNotPropagateEmpty: true,  // Implies has special empty handling rules
  description: 'If the left operand evaluates to true, returns the boolean evaluation of the right operand. If the left operand evaluates to false, returns true. Otherwise, returns true if the right operand evaluates to true, and empty ({ }) otherwise',
  examples: [
    'Patient.name.given.exists() implies Patient.name.family.exists()',
    'CareTeam.onBehalfOf.exists() implies (CareTeam.member.resolve() is Practitioner)',
    'StructureDefinition.contextInvariant.exists() implies StructureDefinition.type = \'Extension\''
  ],
  signatures: [{
    name: 'implies',
    // Any, as in 'and': one item of any type is a valid Boolean operand (it evaluates to true)
    left: { type: 'Any', singleton: true },
    right: { type: 'Any', singleton: true },
    result: { type: 'Boolean', singleton: true },
  }],
  evaluate
};