import type { FunctionDefinition } from '../types';
import { Errors } from '../errors';
import { RuntimeContextManager } from '../interpreter/runtime-context';
import { type FunctionEvaluator } from '../types';
import { box, unbox } from '../interpreter/boxing';
import { booleanOperand } from './boolean-operand';

export const evaluate: FunctionEvaluator = async (input, context, args, evaluator) => {
  // No arguments - just check if input is not empty
  if (args.length === 0) {
    return { value: [box(input.length > 0, { type: 'Boolean', singleton: true })], context };
  }

  const condition = args[0];
  if (!condition) {
    throw Errors.invalidOperation('exists function requires a condition argument');
  }

  // Process each item with modified context
  for (let i = 0; i < input.length; i++) {
    const boxedItem = input[i];
    if (!boxedItem) continue;
    const item = unbox(boxedItem);
    
    // Create iterator context with $this and $index
    let tempContext = RuntimeContextManager.withIterator(context, boxedItem, i);
    tempContext = RuntimeContextManager.setVariable(tempContext, '$total', input.length);

    // Evaluate condition with temporary context
    const condResult = await evaluator(condition, [boxedItem], tempContext);
    
    // exists(criteria) is where(criteria).exists(): the criteria is evaluated as ONE Boolean
    if (booleanOperand(condResult.value, 'exists criteria') === true) {
      return { value: [box(true, { type: 'Boolean', singleton: true })], context };
    }
  }

  return { value: [box(false, { type: 'Boolean', singleton: true })], context };
};

export const existsFunction: FunctionDefinition & { evaluate: FunctionEvaluator } = {
  name: 'exists',
  doesNotPropagateEmpty: true,
  category: ['collection', 'logical'],
  description: 'Returns true if the collection has any items, or if any item satisfies the condition',
  examples: ['Patient.name.exists()', 'Patient.name.exists(use = "official")'],
  signatures: [{

    name: 'exists',
    input: { type: 'Any', singleton: false },
    parameters: [
      { name: 'condition', optional: true, type: { type: 'Boolean', singleton: false } },
    ],
    result: { type: 'Boolean', singleton: true },
  }],
  evaluate
};
