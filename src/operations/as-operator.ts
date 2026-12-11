import type { OperatorDefinition } from '../types';
import { PRECEDENCE } from '../types';
import type { OperationEvaluator } from '../types';
import { box, unbox } from '../interpreter/boxing';
import { isFHIRDate, isFHIRDateTime, isFHIRTime } from '../complex-types/temporal';
import { evaluate as isOperatorEvaluate } from './is-operator';
import { assertQualifiedTypeName } from './type-name';

export const evaluate: OperationEvaluator = async (input, context, left, right) => {
  // 'as' operator performs type casting/filtering
  // Returns items that match the type, empty if no match
  if (left.length === 0) {
    return { value: [], context };
  }
  
  const results: any[] = [];
  const typeName = right[0] as string; // Should be a type name
  await assertQualifiedTypeName(typeName, context);
  
  for (const boxedItem of left) {
    const item = unbox(boxedItem);
    let matches = false;
    
    if (typeName.includes('.')) {
      // A qualified name (FHIR.string, System.String): the same test as the is operator
      const verdict = await isOperatorEvaluate([boxedItem], context, [boxedItem], [typeName]);
      matches = verdict.value[0] !== undefined && unbox(verdict.value[0]) === true;
    } else if (boxedItem?.typeInfo) {
      // If we have a ModelProvider, use it for accurate type checking (handles subtypes)
      if (context.modelProvider) {
        const matchingType = context.modelProvider.ofType(boxedItem.typeInfo, typeName as any);
        matches = matchingType !== undefined;
      } else {
        // Without ModelProvider, just check exact match
        matches = boxedItem.typeInfo.type === typeName;
      }
    } else {
      // Fallback to primitive type checking
      switch (typeName) {
        case 'String':
          matches = typeof item === 'string';
          break;
        case 'Boolean':
          matches = typeof item === 'boolean';
          break;
        case 'Integer':
          matches = typeof item === 'number' && Number.isInteger(item);
          break;
        case 'Decimal':
          matches = typeof item === 'number';
          break;
        case 'Date':
          // Check if it's a FHIRDate instance or has Date typeInfo
          if (item && typeof item === 'object') {
            matches = isFHIRDate(item) || (item as any).kind === 'FHIRDate';
          }
          break;
        case 'DateTime':
          // Check if it's a FHIRDateTime instance or has DateTime typeInfo
          if (item && typeof item === 'object') {
            matches = isFHIRDateTime(item) || (item as any).kind === 'FHIRDateTime';
          }
          break;
        case 'Time':
          // Check if it's a FHIRTime instance or has Time typeInfo
          if (item && typeof item === 'object') {
            matches = isFHIRTime(item) || (item as any).kind === 'FHIRTime';
          }
          break;
        default:
          // For complex types, check resourceType
          if (item && typeof item === 'object' && 'resourceType' in item) {
            matches = item.resourceType === typeName;
          }
      }
    }
    
    if (matches) {
      results.push(boxedItem);
    }
  }
  
  return { value: results, context };
};

export const asOperator: OperatorDefinition & { evaluate: OperationEvaluator } = {
  symbol: 'as',
  name: 'as',
  category: ['type'],
  precedence: PRECEDENCE.AS_IS,
  associativity: 'left',
  description: 'Type cast operator',
  examples: ['value as String'],
  signatures: [],
  evaluate
};