import type { OperatorDefinition } from '../types';
import { PRECEDENCE } from '../types';
import type { OperationEvaluator } from '../types';
import { box, unbox } from '../interpreter/boxing';
import { booleanOperand } from './boolean-operand';

export const evaluate: OperationEvaluator = async (input, context, left, right) => {
  // Three-valued logic for implies per spec truth table
  
  // Handle empty left operand
  if (left.length === 0) {
    if (right.length === 0) {
      return { value: [], context };  // empty implies empty = empty
    }
    if (booleanOperand(right) === false) {
      return { value: [], context };  // empty implies false = empty
    }
    return { value: [box(true, { type: 'Boolean', singleton: true })], context }; // empty implies true = true
  }
  
  // One item that is not a Boolean evaluates to true (singleton evaluation of collections)
  const leftValue = booleanOperand(left);
  
  // Handle false left operand
  if (leftValue === false) {
    return { value: [box(true, { type: 'Boolean', singleton: true })], context }; // false implies anything = true
  }
  
  // Handle true left operand
  if (leftValue === true) {
    if (right.length === 0) {
      return { value: [], context }; // true implies empty = empty
    }
    
    // true implies y = y: a Boolean is passed through as it is (boxed);
    // one item that is not a Boolean is true
    if (right.length === 1 && typeof unbox(right[0]!) !== 'boolean') {
      return { value: [box(true, { type: 'Boolean', singleton: true })], context };
    }
    return { value: [right[0]!], context };
  }
  
  // Left operand of several items whose first item is not a Boolean: empty, as before
  return { value: [], context };
};

export const impliesOperator: OperatorDefinition & { evaluate: OperationEvaluator } = {
  symbol: 'implies',
  name: 'implies',
  category: ['logical'],
  precedence: PRECEDENCE.IMPLIES,
  associativity: 'right',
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