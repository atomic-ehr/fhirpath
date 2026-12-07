import type { FHIRPathValue } from '../interpreter/boxing';
import { unbox } from '../interpreter/boxing';

/**
 * The value of an operand of a logical operator (and / or / xor / implies), after
 * "Singleton Evaluation of Collections" (FHIRPath, https://hl7.org/fhirpath/N1/#singleton-evaluation-of-collections):
 *
 *   IF the collection contains a single node AND the node's value can be converted to the expected input type
 *     THEN The collection evaluates to the value of that single node
 *   ELSE IF the collection contains a single node AND the expected input type is Boolean
 *     THEN The collection evaluates to true
 *   ELSE IF the collection is empty THEN The collection evaluates to an empty collection
 *   ELSE The evaluation will end and signal an error to the calling environment
 *
 * Returns true / false for a Boolean item, true for ONE item of any other type (a Reference, a string,
 * a number - nothing converts to Boolean implicitly), undefined for an empty collection. not() does the same.
 *
 * A collection of SEVERAL items is an error by the specification. That case is deliberately left as it was:
 * the first item is taken as is, so a non-Boolean first item is still returned raw and the operators go on
 * treating it as "not a Boolean".
 */
export function booleanOperand(operand: FHIRPathValue[]): unknown {
  const first = operand[0];
  if (!first) {
    return undefined;
  }
  const value = unbox(first);
  if (typeof value === 'boolean') {
    return value;
  }
  return operand.length === 1 ? true : value;
}
