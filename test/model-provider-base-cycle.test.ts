import { describe, it, expect } from 'bun:test';
import type { FHIRSchema } from '@atomic-ehr/fhirschema';
import { evaluate, FHIRModelProvider } from '../src/index.node';
import type { TypeInfo } from '../src/types';

// A registry may answer the NAME of a type with a schema derived from that type (a profile
// declared `specialization`, as ad-practitioner-profile of fhir-test-cases is). Its `base`
// ends with the same name, so walking `base` by the last url segment comes back to it.
const U = 'http://example.org/StructureDefinition/';
const thing = {
  url: `${U}Thing`,
  name: 'Thing',
  type: 'Thing',
  kind: 'resource',
  class: 'resource',
  elements: { name: { type: 'string' } },
} as unknown as FHIRSchema;
const derived = {
  url: `${U}my-thing`,
  name: 'MyThing',
  type: 'Thing',
  kind: 'resource',
  class: 'resource',
  derivation: 'specialization',
  base: `${U}Thing`,
  elements: { extra: { type: 'string' } },
} as unknown as FHIRSchema;
const selfBased = { ...thing, url: `${U}Loop`, name: 'Loop', type: 'Loop', base: `${U}Loop` } as unknown as FHIRSchema;

async function provider(byRef: Record<string, FHIRSchema>, copy = false): Promise<FHIRModelProvider> {
  class Provider extends (FHIRModelProvider as any) {
    constructor() {
      super({ packages: [], resolve: async () => null, search: async () => [] });
    }
    async prepare(): Promise<void> {}
    async resolve(): Promise<null> { return null; }
    async search(): Promise<never[]> { return []; }
    async getSchema(typeName: string): Promise<FHIRSchema | undefined> {
      const schema = byRef[typeName];
      return schema && copy ? { ...schema } : schema;
    }
  }
  const created = new Provider() as unknown as FHIRModelProvider;
  await created.initialize();
  return created;
}

const input = { resourceType: 'Thing', name: 'a', extra: 'b' };
const inputType: TypeInfo = { type: 'Thing' as TypeInfo['type'], singleton: true };

describe('model provider: a cycle in `base`', () => {
  it('ends when the name of a type is answered with a schema derived from it', async () => {
    const modelProvider = await provider({ Thing: derived, [`${U}Thing`]: thing, [`${U}my-thing`]: derived });
    expect(await evaluate('extra', { input, modelProvider, inputType })).toEqual(['b']);
  });

  it('then finds the real base by its full url', async () => {
    const modelProvider = await provider({ Thing: derived, [`${U}Thing`]: thing, [`${U}my-thing`]: derived });
    const type = await modelProvider.getType('Thing');
    expect(await modelProvider.getElementType(type!, 'extra')).toBeDefined();
    expect(await modelProvider.getElementType(type!, 'name')).toBeDefined();
  });

  it('ends when the registry answers with a new object each time', async () => {
    const modelProvider = await provider({ Thing: derived }, true);
    expect(await evaluate('extra', { input, modelProvider, inputType })).toEqual(['b']);
  });

  it('ends when a schema is its own base', async () => {
    const modelProvider = await provider({ Loop: selfBased, [`${U}Loop`]: selfBased });
    const loopType: TypeInfo = { type: 'Loop' as TypeInfo['type'], singleton: true };
    expect(await evaluate('name', { input: { resourceType: 'Loop', name: 'a' }, modelProvider, inputType: loopType })).toEqual(['a']);
  });

  it('the `is` operator ends too', async () => {
    const modelProvider = await provider({ Thing: derived, [`${U}Thing`]: thing, [`${U}my-thing`]: derived });
    expect(await evaluate('$this is FHIR.Patient', { input, modelProvider, inputType })).toEqual([false]);
    expect(await evaluate('$this is Patient', { input, modelProvider, inputType })).toEqual([false]);
    expect(await evaluate('$this is FHIR.Thing', { input, modelProvider, inputType })).toEqual([true]);
  });
});
