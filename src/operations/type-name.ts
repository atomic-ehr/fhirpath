import type { ASTNode, BinaryNode, RuntimeContext } from '../types';
import { NodeType, isIdentifierNode } from '../types';
import { FHIRPathError, ErrorCodes } from '../errors';

const SYSTEM_TYPE_NAMES = new Set(['Any', 'Boolean', 'String', 'Integer', 'Long', 'Decimal', 'Date', 'DateTime', 'Time', 'Quantity']);
// System names that are not FHIR types: type names are case sensitive, FHIR has string, not String
const SYSTEM_ONLY_NAMES = new Set(['Boolean', 'String', 'Integer', 'Long', 'Decimal', 'Date', 'DateTime', 'Time']);
const FHIR_PRIMITIVE_NAMES = new Set(['boolean', 'integer', 'integer64', 'string', 'decimal', 'uri', 'url', 'canonical',
  'base64Binary', 'instant', 'date', 'dateTime', 'time', 'code', 'oid', 'id', 'markdown', 'unsignedInt', 'positiveInt',
  'uuid', 'xhtml']);

/**
 * Type specifier written as a function argument: `Patient`, `FHIR.Patient`, `System.String`.
 * Returns undefined when the node is not a type specifier.
 */
export function typeNameFromArgument(node: ASTNode): string | undefined {
  if (isIdentifierNode(node)) {
    return node.name;
  }
  if (node.type === NodeType.Binary && (node as BinaryNode).operator === '.') {
    const { left, right } = node as BinaryNode;
    if (isIdentifierNode(left) && isIdentifierNode(right)) {
      return `${left.name}.${right.name}`;
    }
  }
  return undefined;
}

/** `FHIR.string` -> `string`, `String` -> `String`. */
export function unqualifiedTypeName(typeName: string): string {
  const dot = typeName.indexOf('.');
  return dot < 0 ? typeName : typeName.slice(dot + 1);
}

/**
 * "If the identifier cannot be resolved to a valid type identifier, the evaluator will throw an error."
 * Checks a qualified name (System.X, FHIR.x); a FHIR name is checked against the model when there is one.
 */
export async function assertQualifiedTypeName(typeName: string, context: RuntimeContext): Promise<void> {
  const dot = typeName.indexOf('.');
  if (dot < 0) {
    return;
  }
  const namespace = typeName.slice(0, dot);
  const name = typeName.slice(dot + 1);
  let known: boolean;
  if (namespace === 'System') {
    known = SYSTEM_TYPE_NAMES.has(name);
  } else if (namespace === 'FHIR') {
    if (SYSTEM_ONLY_NAMES.has(name)) {
      known = false;
    } else if (FHIR_PRIMITIVE_NAMES.has(name) || !context.modelProvider) {
      known = true;
    } else {
      known = (await context.modelProvider.getType(name)) !== undefined;
    }
  } else {
    known = false;
  }
  if (!known) {
    throw new FHIRPathError(ErrorCodes.INVALID_OPERATION, `Unknown type: ${typeName}`);
  }
}
