import type { FunctionDefinition, FunctionEvaluator } from '../types';
import { Errors } from '../errors';
import { box, unbox } from '../interpreter/boxing';
import { toTemporalString } from '../complex-types/temporal';
import { RuntimeContextManager } from '../interpreter/runtime-context';

/** One call of trace(), as given to the onTrace option of evaluate(). */
export interface TraceEvent {
  /** The name argument; undefined when trace() is called without one. */
  name?: string;
  /** The input collection of trace(), in the form evaluate() returns values. */
  values: unknown[];
  /** Present only when a projection is given: the projection evaluated for each input item. */
  projection?: unknown[];
}

export type TraceSink = (event: TraceEvent) => void;

// Same form as evaluate() returns: unboxed, temporal values as '@…' / '@T…' strings.
function toOutputValues(boxed: unknown[]): unknown[] {
  return boxed.map((item) => {
    const value = unbox(item as any);
    if (value && typeof value === 'object' && 'kind' in value) {
      const kind = (value as { kind: unknown }).kind;
      if (kind === 'FHIRDate' || kind === 'FHIRDateTime') {
        return '@' + toTemporalString(value as any);
      }
      if (kind === 'FHIRTime') {
        return '@T' + toTemporalString(value as any);
      }
    }
    return value;
  });
}

// Check if trace output should be suppressed (during tests or when explicitly disabled)
const shouldTrace = () => {
  // Suppress trace output during tests
  if (process.env.NODE_ENV === 'test') return false;
  // Allow explicit disabling via FHIRPATH_TRACE=false
  if (process.env.FHIRPATH_TRACE === 'false') return false;
  // Check if we're running under bun test
  if (typeof Bun !== 'undefined' && process.argv.some(arg => arg.includes('bun:test'))) return false;
  return true;
};

export const evaluate: FunctionEvaluator = async (input, context, args, evaluator) => {
  // trace() requires at least a name argument
  if (args.length === 0) {
    if (context.onTrace) {
      context.onTrace({ name: undefined, values: toOutputValues(input) });
      return { value: input, context };
    }
    // If no name provided, use a default name
    if (shouldTrace()) {
      console.log('[FHIRPath trace] (unnamed):', JSON.stringify(input));
    }
    return { value: input, context };
  }
  
  if (args.length > 2) {
    throw Errors.wrongArgumentCountRange('trace', 0, 2, args.length);
  }

  // Evaluate the name argument
  if (!args[0]) {
    throw Errors.argumentRequired('trace', 'name argument');
  }
  const nameResult = await evaluator(args[0], input, context);
  
  // Validate that name is a singleton string
  if (nameResult.value.length !== 1) {
    throw Errors.singletonRequired('trace name', nameResult.value.length);
  }
  
  const boxedName = nameResult.value[0];
  if (!boxedName) {
    throw Errors.invalidStringOperation('trace', 'name argument');
  }
  
  const name = unbox(boxedName);
  if (typeof name !== 'string') {
    throw Errors.invalidStringOperation('trace', 'name argument');
  }

  if (context.onTrace) {
    const event: TraceEvent = { name, values: toOutputValues(input) };
    const projection = args.length === 2 ? args[1] : undefined;
    if (projection) {
      // Scoped: evaluated for each item with $this and $index set.
      const projected: unknown[] = [];
      for (let i = 0; i < input.length; i++) {
        const boxedItem = input[i];
        if (!boxedItem) {
          continue;
        }
        let itemContext = RuntimeContextManager.withIterator(context, unbox(boxedItem), i);
        itemContext = RuntimeContextManager.setVariable(itemContext, '$total', input.length);
        const result = await evaluator(projection, [boxedItem], itemContext);
        projected.push(...result.value);
      }
      event.projection = toOutputValues(projected);
    }
    context.onTrace(event);
    return { value: input, context };
  }

  // Printing as before this option existed: nothing for an empty input.
  if (input.length === 0) {
    return { value: input, context };
  }

  // If projection argument is provided, evaluate it and log the result
  if (args.length === 2 && args[1]) {
    const projectionResult = await evaluator(args[1], input, context);
    if (shouldTrace()) {
      console.log(`[FHIRPath trace] ${name}:`, JSON.stringify(projectionResult.value));
    }
  } else {
    // Otherwise log the input
    if (shouldTrace()) {
      console.log(`[FHIRPath trace] ${name}:`, JSON.stringify(input));
    }
  }

  // Always return the input unchanged
  return { value: input, context };
};

export const traceFunction: FunctionDefinition & { evaluate: FunctionEvaluator } = {
  name: 'trace',
  category: ['utility'],
  description: 'Adds a String representation of the input collection to the diagnostic log, using the name argument as the name in the log. Does not change the input, so returns the input collection as output.',
  examples: [
    "contained.where(criteria).trace('unmatched', id).empty()",
    "name.given.trace('test').count()"
  ],
  signatures: [{

    name: 'trace',
    input: { type: 'Any', singleton: false },
    parameters: [
      { name: 'name', type: { type: 'String', singleton: true } },
      { name: 'projection', type: { type: 'Any', singleton: false }, optional: true, expression: true }
    ],
    result: { type: 'Any', singleton: false }
  }],
  // The sink receives a trace of an empty input too; printing keeps skipping it (see below).
  doesNotPropagateEmpty: true,
  evaluate
};