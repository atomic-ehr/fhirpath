import type { FHIRPathValue } from '../interpreter/boxing';
import { unbox } from '../interpreter/boxing';
import { Errors } from '../errors';

/**
 * A collection evaluated where ONE Boolean is expected: an operand of and / or / xor / implies,
 * the criterion of iif(). FHIRPath, "Singleton Evaluation of Collections":
 *
 *   IF the collection contains a single node AND the node's value can be implicitly converted to the
 *   expected input type THEN
 *     The collection evaluates to the value of that single node
 *   ELSE IF the collection contains a single node AND the expected input type is Boolean THEN
 *     The collection evaluates to true
 *   ELSE IF the collection is empty THEN
 *     The collection evaluates to an empty collection
 *   ELSE
 *     The evaluation will end and signal an error to the calling environment
 *
 * Returns true / false for a Boolean item, true for ONE item of any other type (a Reference, a string,
 * 0, 'false' - nothing converts to Boolean implicitly), undefined for an empty collection.
 * Throws FP2003 for a collection of several items; `what` names the place for the message,
 * e.g. "left operand of 'or'".
 */
export function booleanOperand(operand: FHIRPathValue[], what: string): boolean | undefined {
  if (operand.length === 0) {
    return undefined;
  }
  if (operand.length > 1) {
    throw Errors.singletonRequired(what, operand.length);
  }
  const value = unbox(operand[0]!);
  return typeof value === 'boolean' ? value : true;
}
