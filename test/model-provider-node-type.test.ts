import { describe, it, expect, beforeAll } from 'bun:test';
import type { FHIRSchema } from '@atomic-ehr/fhirschema';
import { evaluate, FHIRModelProvider } from '../src/index.node';
import type { FHIRModelContext } from '../src/index.node';
import { FHIRPathError } from '../src/errors';
import type { TypeInfo } from '../src/types';
import { getInitializedModelProvider } from './utils/model-provider-singleton';

// R5 per-1: needs typed dates, untyped input gives [] (strings have no boundary).
const PER1 = 'start.hasValue().not() or end.hasValue().not() or (start.lowBoundary() <= end.highBoundary())';
const BAD_PERIOD = { start: '2021-01-01', end: '2020-01-01' };

function shape(t: TypeInfo<FHIRModelContext> | undefined) {
  if (!t) return undefined;
  return {
    type: t.type as string,
    name: t.name,
    singleton: t.singleton,
    path: t.modelContext?.path,
    hierarchy: t.modelContext?.schemaHierarchy.map((s) => s.name),
    isUnion: t.modelContext?.isUnion,
  };
}

let r4: FHIRModelProvider;
// The way /Users/niquola/fhirschema feeds its own schemas (src/validator/fhirpath-atomic.ts).
let legacy: FHIRModelProvider;
// The same, without touching the private cache.
let modern: FHIRModelProvider;

beforeAll(async () => {
  r4 = await getInitializedModelProvider();
  const resolve = async (name: string) => r4.getSchema(name);

  class LegacyProvider extends (FHIRModelProvider as any) {
    constructor() {
      super({ packages: [], resolve: async () => null, search: async () => [] });
    }
    async prepare(): Promise<void> {}
    async resolve(): Promise<null> { return null; }
    async search(): Promise<never[]> { return []; }
    async getSchema(typeName: string): Promise<FHIRSchema | undefined> {
      if (typeof typeName !== 'string') return undefined;
      const schema = await resolve(typeName);
      if (schema) (this as any).schemaCache?.set(typeName, schema);
      return schema;
    }
  }

  class ModernProvider extends (FHIRModelProvider as any) {
    constructor() {
      super({ packages: [], resolve: async () => null, search: async () => [] });
    }
    async prepare(): Promise<void> {}
    async resolve(): Promise<null> { return null; }
    async search(): Promise<never[]> { return []; }
    async getSchema(typeName: string): Promise<FHIRSchema | undefined> {
      if (typeof typeName !== 'string') return undefined;
      const schema = await resolve(typeName);
      if (schema) (this as any).registerSchema(schema, typeName);
      return schema;
    }
  }

  legacy = new LegacyProvider() as unknown as FHIRModelProvider;
  modern = new ModernProvider() as unknown as FHIRModelProvider;
  await legacy.initialize();
  await modern.initialize();
});

describe('getNodeType', () => {
  it('backbone element: Bundle + [entry]', async () => {
    expect(shape(await r4.getNodeType('Bundle', ['entry']))).toEqual({
      type: 'BackboneElement',
      name: 'BackboneElement',
      singleton: true,
      path: 'Bundle.entry',
      hierarchy: ['Bundle.entry', 'BackboneElement', 'Element'],
      isUnion: undefined,
    });
  });

  it('through a backbone element: Patient + [contact, name]', async () => {
    const t = await r4.getNodeType('Patient', ['contact', 'name']);
    expect(shape(t)).toMatchObject({ name: 'HumanName', singleton: true, path: 'Patient.contact.name' });
    expect(shape(t)!.hierarchy![0]).toBe('HumanName');
  });

  it('choice element by base name gives the union, by concrete name the type', async () => {
    expect(shape(await r4.getNodeType('Observation', ['value']))).toMatchObject({ isUnion: true, singleton: true });
    expect(shape(await r4.getNodeType('Observation', ['valueQuantity']))).toMatchObject({
      type: 'Quantity',
      name: 'Quantity',
      singleton: true,
      hierarchy: ['Quantity', 'Element'],
    });
  });

  it('contentReference: Questionnaire.item.item and below', async () => {
    expect(shape(await r4.getNodeType('Questionnaire', ['item', 'item']))).toMatchObject({
      singleton: true,
      path: 'Questionnaire.item.item',
      hierarchy: ['Questionnaire.item.item', 'BackboneElement', 'Element'],
    });
    expect(shape(await r4.getNodeType('Questionnaire', 'item.item.enableWhen'))).toMatchObject({
      path: 'Questionnaire.item.item.enableWhen',
    });
  });

  it('inline elements of an Element-typed element: Timing.repeat', async () => {
    expect(shape(await r4.getNodeType('Timing', ['repeat']))).toMatchObject({
      path: 'Timing.repeat',
      hierarchy: ['Timing.repeat', 'Element'],
    });
  });

  it('dotted string path and dotted type name read the same', async () => {
    const a = shape(await r4.getNodeType('Bundle', ['entry', 'request']));
    expect(a).toMatchObject({ path: 'Bundle.entry.request' });
    expect(shape(await r4.getNodeType('Bundle', 'entry.request'))).toEqual(a);
    expect(shape(await r4.getNodeType('Bundle.entry.request'))).toEqual(a);
  });

  it('a type with no path is getType with singleton: true', async () => {
    expect(shape(await r4.getNodeType('Period'))).toEqual(shape(await r4.getType('Period')));
  });

  it('undefined when the path does not exist', async () => {
    expect(await r4.getNodeType('Patient', ['nope'])).toBeUndefined();
    expect(await r4.getNodeType('Patient', ['contact', 'nope'])).toBeUndefined();
    expect(await r4.getNodeType('NoSuchType', [])).toBeUndefined();
  });

  it('result works as inputType: Bundle.entry and a nested Period', async () => {
    const entry = await r4.getNodeType('Bundle', ['entry']);
    expect(await evaluate('request.exists() or response.exists()', {
      input: { request: { method: 'GET' } }, modelProvider: r4, inputType: entry,
    })).toEqual([true]);
    const period = await r4.getNodeType('Patient', ['contact', 'period']);
    expect(await evaluate(PER1, { input: BAD_PERIOD, modelProvider: r4, inputType: period })).toEqual([false]);
  });
});

describe('hand-built TypeInfo without modelContext', () => {
  const cases: Array<[string, TypeInfo]> = [
    ['type + name', { type: 'Period' as any, namespace: 'FHIR', name: 'Period', singleton: true }],
    ['type Any + name', { type: 'Any', namespace: 'FHIR', name: 'Period', singleton: true }],
    ['type only', { type: 'Period' as any, singleton: true }],
  ];
  for (const [label, inputType] of cases) {
    it(`is completed from the model provider (${label})`, async () => {
      expect(await evaluate(PER1, { input: BAD_PERIOD, modelProvider: r4, inputType })).toEqual([false]);
    });
  }

  it('completeTypeInfo gives the provider type, keeps singleton', async () => {
    const t = await r4.completeTypeInfo({ type: 'Any', namespace: 'FHIR', name: 'Bundle.entry', singleton: false });
    expect(shape(t)).toMatchObject({ path: 'Bundle.entry', singleton: false });
  });

  it('an unknown FHIR type fails loudly with FP4001', async () => {
    const inputType: TypeInfo = { type: 'Any', namespace: 'FHIR', name: 'NoSuchType', singleton: true };
    const err = await evaluate('a.exists()', { input: {}, modelProvider: r4, inputType }).catch((e) => e);
    expect(err).toBeInstanceOf(FHIRPathError);
    expect(err.code).toBe('FP4001');
    expect(err.message).toContain("'NoSuchType'");
    expect(err.message).toContain('modelContext');
  });
});

describe('a fhirschema-style subclass', () => {
  const nodes: Array<[string, string[]]> = [
    ['Period', []],
    ['Bundle', ['entry']],
    ['Patient', ['contact', 'name']],
    ['Observation', ['valueQuantity']],
    ['Questionnaire', ['item', 'item']],
  ];

  it('old way (schemaCache.set) still works for getType + getElementType', async () => {
    const bundle = await legacy.getType('Bundle');
    const entry = await legacy.getElementType(bundle!, 'entry');
    expect(entry).toMatchObject({ type: 'BackboneElement', singleton: false });
    expect(await evaluate(PER1, { input: BAD_PERIOD, modelProvider: legacy, inputType: await legacy.getType('Period') }))
      .toEqual([false]);
  });

  it('registerSchema gives the same answers as the old way and as R4 core', async () => {
    for (const [type, path] of nodes) {
      const expected = shape(await r4.getNodeType(type, path));
      expect(expected).toBeDefined();
      expect(shape(await legacy.getNodeType(type, path))).toEqual(expected);
      expect(shape(await modern.getNodeType(type, path))).toEqual(expected);
    }
    const period = await modern.getNodeType('Patient', ['contact', 'period']);
    expect(await evaluate(PER1, { input: BAD_PERIOD, modelProvider: modern, inputType: period })).toEqual([false]);
  });

  it('registerSchema without names registers under name and url', async () => {
    class Empty extends (FHIRModelProvider as any) {
      constructor() { super({ packages: [], resolve: async () => null, search: async () => [] }); }
      async prepare(): Promise<void> {}
      async resolve(): Promise<null> { return null; }
      async search(): Promise<never[]> { return []; }
    }
    const p = new Empty() as unknown as FHIRModelProvider;
    await p.initialize();
    for (const name of ['Period', 'Element']) {
      p.registerSchema((await r4.getSchema(name))!);
    }
    expect(await p.getSchema('http://hl7.org/fhir/StructureDefinition/Period')).toBe((await r4.getSchema('Period'))!);
    expect(shape(await p.getNodeType('Period'))).toEqual(shape(await r4.getNodeType('Period')));
    expect(await evaluate(PER1, { input: BAD_PERIOD, modelProvider: p, inputType: await p.getNodeType('Period') }))
      .toEqual([false]);
  });
});
