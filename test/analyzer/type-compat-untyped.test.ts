import { describe, it, expect } from 'bun:test';
import { isTypeCompatible, matchOperatorSignature } from '../../src/analyzer/type-compat';
import { registry } from '../../src/index.node';
import type { TypeInfo } from '../../src/types';

// A model provider written outside the engine may return a TypeInfo without `type`
// (fhirschema: an element typed by reference to another element). That must not crash the analyzer.
describe('type compatibility with a TypeInfo that has no type', () => {
  const untyped = { singleton: false } as unknown as TypeInfo;
  const bool: TypeInfo = { type: 'Boolean', singleton: true };

  it('isTypeCompatible answers instead of throwing', () => {
    expect(() => isTypeCompatible(untyped, bool)).not.toThrow();
  });

  it('matchOperatorSignature answers instead of throwing', () => {
    expect(() => matchOperatorSignature(untyped, bool, registry.getOperatorDefinition('and'))).not.toThrow();
    expect(() => matchOperatorSignature(bool, untyped, registry.getOperatorDefinition('+'))).not.toThrow();
  });
});
