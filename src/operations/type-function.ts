import type { FunctionDefinition, FunctionEvaluator, RuntimeContext, TypeInfo } from '../types';
import type { FHIRPathValue } from '../interpreter/boxing';
import { box, unbox } from '../interpreter/boxing';
import { isFHIRDate, isFHIRDateTime, isFHIRTime } from '../complex-types/temporal';
import { Errors } from '../errors';

/** Reflection structure of the specification: SimpleTypeInfo / ClassInfo. */
interface ReflectedType {
  namespace: string;
  name: string;
  baseType?: string;
}

const SYSTEM_TYPES = new Set(['Boolean', 'String', 'Integer', 'Long', 'Decimal', 'Date', 'DateTime', 'Time', 'Quantity']);

function fromTypeInfo(typeInfo: TypeInfo | undefined): ReflectedType | undefined {
  if (!typeInfo) {
    return undefined;
  }
  if (typeInfo.namespace === 'FHIR' && typeInfo.name) {
    const hierarchy = (typeInfo.modelContext as { schemaHierarchy?: Array<{ name?: string }> } | undefined)?.schemaHierarchy;
    const base = hierarchy?.[1]?.name;
    return base
      ? { namespace: 'FHIR', name: typeInfo.name, baseType: `FHIR.${base}` }
      : { namespace: 'FHIR', name: typeInfo.name };
  }
  if (typeInfo.namespace !== 'FHIR' && SYSTEM_TYPES.has(typeInfo.type)) {
    return { namespace: 'System', name: typeInfo.type, baseType: 'System.Any' };
  }
  return undefined;
}

async function reflect(item: FHIRPathValue, context: RuntimeContext): Promise<ReflectedType | undefined> {
  const known = fromTypeInfo(item.typeInfo);
  if (known) {
    return known;
  }
  const value: unknown = unbox(item);
  if (isFHIRDate(value)) {
    return { namespace: 'System', name: 'Date', baseType: 'System.Any' };
  }
  if (isFHIRDateTime(value)) {
    return { namespace: 'System', name: 'DateTime', baseType: 'System.Any' };
  }
  if (isFHIRTime(value)) {
    return { namespace: 'System', name: 'Time', baseType: 'System.Any' };
  }
  if (value && typeof value === 'object' && 'resourceType' in value && typeof value.resourceType === 'string') {
    const modelType = context.modelProvider ? await context.modelProvider.getType(value.resourceType) : undefined;
    return fromTypeInfo(modelType) ?? { namespace: 'FHIR', name: value.resourceType };
  }
  // A plain JSON value read without a model: the type is not known.
  return undefined;
}

/**
 * type() : collection
 *
 * "The type function returns the type information for each item of the input collection ...
 * If the input collection is empty ({ }), or access to type information is unavailable, the result is empty."
 */
export const evaluate: FunctionEvaluator = async (input, context, args) => {
  if (args.length !== 0) {
    throw Errors.wrongArgumentCount('type', 0, args.length);
  }
  const result: FHIRPathValue[] = [];
  for (const item of input) {
    const reflected = await reflect(item, context);
    if (reflected) {
      result.push(box(reflected, { type: 'Any', singleton: true }));
    }
  }
  return { value: result, context };
};

export const typeFunction: FunctionDefinition & { evaluate: FunctionEvaluator } = {
  name: 'type',
  category: ['type'],
  description: 'Returns the type information (namespace, name, baseType) for each item of the input collection. Empty when the input is empty or the type is not known.',
  examples: ["'John'.type().name", 'Patient.maritalStatus.type().namespace'],
  signatures: [{
    name: 'type',
    input: { type: 'Any', singleton: false },
    parameters: [],
    result: { type: 'Any', singleton: false },
  }],
  evaluate,
};
