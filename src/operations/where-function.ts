import type { FunctionDefinition, ASTNode } from '../types';
import { RuntimeContextManager } from '../interpreter/runtime-context';
import { type FunctionEvaluator } from '../types';
import { unbox } from '../interpreter/boxing';
import { booleanOperand } from './boolean-operand';

export const evaluate: FunctionEvaluator = async (input, context, args, evaluator) => {
  // If no condition provided, return input as-is
  if (args.length === 0) {
    return { value: input, context };
  }

  const condition = args[0];
  const results: any[] = [];

  // Process each boxed item with modified context
  for (let i = 0; i < input.length; i++) {
    const boxedItem = input[i];
    if (!boxedItem) continue;
    
    const item = unbox(boxedItem);
    
    // Create iterator context with $this and $index
    let tempContext = RuntimeContextManager.withIterator(context, boxedItem, i);
    tempContext = RuntimeContextManager.setVariable(tempContext, '$total', input.length);

    if (!condition) {
      results.push(boxedItem);
      continue;
    }

    // Evaluate condition with temporary context
    // When evaluating the condition, standalone functions should use $this as their implicit receiver
    // We pass [boxedItem] which becomes the implicit context for functions
    const condResult = await evaluator(condition, [boxedItem], tempContext);
    
    // "If the result of evaluating the condition is other than a single boolean value, the evaluation
    // will end and signal an error ..., consistent with singleton evaluation of collections behavior."
    if (booleanOperand(condResult.value, 'where criteria') === true) {
      results.push(boxedItem);
    }
  }

  return { value: results, context };  // Original context restored
};

export const whereFunction: FunctionDefinition & { evaluate: FunctionEvaluator } = {
  name: 'where',
  category: ['logical'],
  description: 'Logical where operator',
  examples: ['a where b'],
  signatures: [{

    name: 'where',
    input: { type: 'Any', singleton: false },
    parameters: [
      { name: 'condition', type: { type: 'Boolean', singleton: false }, expression: true },
    ],
    result: 'inputType' as any,
  }],
  evaluate
};
