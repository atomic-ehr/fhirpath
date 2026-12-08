import { describe, it, expect } from 'bun:test';
import { evaluate, analyze, DiagnosticSeverity } from '../src/index.node';
import type { ResolveReferenceRequest } from '../src/index.node';
import { getInitializedModelProvider } from './utils/model-provider-singleton';

const obs = {
  resourceType: 'Observation',
  id: 'o',
  status: 'final',
  code: { text: 'x' },
  contained: [{ resourceType: 'Patient', id: 'p1' }],
  subject: { reference: '#p1' },
  performer: [{ reference: 'Practitioner/9' }],
};

const bundle = {
  resourceType: 'Bundle',
  type: 'collection',
  entry: [
    { fullUrl: 'urn:uuid:1', resource: { resourceType: 'Patient', id: 'a' } },
    {
      fullUrl: 'http://x/Observation/o',
      resource: {
        resourceType: 'Observation',
        id: 'o',
        subject: { reference: 'urn:uuid:1' },
        performer: [{ reference: 'Patient/a' }],
      },
    },
  ],
};

const practitioner = { resourceType: 'Practitioner', id: '9' };

describe('resolve()', () => {
  it('resolves a contained "#id" reference against %rootResource', async () => {
    expect(await evaluate('subject.resolve().exists()', { input: obs })).toEqual([true]);
    expect(await evaluate('subject.resolve().id', { input: obs })).toEqual(['p1']);
  });

  it('resolves a uri string as well as a Reference', async () => {
    expect(await evaluate("'#p1'.resolve().id", { input: obs })).toEqual(['p1']);
  });

  it('resolves Bundle entries by fullUrl and by type/id', async () => {
    expect(await evaluate('entry.resource.ofType(Observation).subject.resolve().id', { input: bundle })).toEqual(['a']);
    expect(await evaluate('entry.resource.ofType(Observation).performer.resolve().id', { input: bundle })).toEqual(['a']);
  });

  it('ignores an item that does not resolve, without the option', async () => {
    expect(await evaluate('performer.resolve()', { input: obs })).toEqual([]);
    expect(await evaluate('performer.resolve().exists()', { input: obs })).toEqual([false]);
    expect(await evaluate('{}.resolve()', { input: obs })).toEqual([]);
  });

  it('asks the resolveReference option for other references', async () => {
    const seen: ResolveReferenceRequest[] = [];
    const result = await evaluate('performer.resolve().id', {
      input: obs,
      resolveReference: (r) => {
        seen.push(r);
        return r.reference === 'Practitioner/9' ? practitioner : undefined;
      },
    });
    expect(result).toEqual(['9']);
    expect(seen.length).toBe(1);
    expect(seen[0]!.reference).toBe('Practitioner/9');
    expect(seen[0]!.item).toEqual({ reference: 'Practitioner/9' });
    expect(seen[0]!.rootResource).toEqual(obs);
  });

  it('treats a failing resolveReference as "does not resolve"', async () => {
    const result = await evaluate('performer.resolve()', {
      input: obs,
      resolveReference: () => {
        throw new Error('network down');
      },
    });
    expect(result).toEqual([]);
  });

  it('types the result at run time: is / ofType answer by resource type', async () => {
    const opts = { input: obs, resolveReference: () => practitioner };
    expect(await evaluate('subject.resolve() is Patient', opts)).toEqual([true]);
    expect(await evaluate('subject.resolve() is Observation', opts)).toEqual([false]);
    expect(await evaluate('performer.resolve() is Practitioner', opts)).toEqual([true]);
    expect(await evaluate('(subject | performer).where(resolve() is Patient).reference', opts)).toEqual(['#p1']);
  });

  it('types the result with a model provider', async () => {
    const modelProvider = await getInitializedModelProvider();
    const opts = { input: obs, modelProvider, resolveReference: () => practitioner };
    expect(await evaluate('subject.resolve() is Patient', opts)).toEqual([true]);
    expect(await evaluate('subject.resolve() is Resource', opts)).toEqual([true]);
    expect(await evaluate('performer.resolve() is Patient', opts)).toEqual([false]);
    expect(await evaluate('subject.resolve().ofType(Patient).id', opts)).toEqual(['p1']);
  });

  for (const expr of ['subject.resolve() is Patient', 'subject.resolve().ofType(Patient).name', 'subject.resolve().exists()']) {
    it(`analyzes '${expr}' without errors, with and without a model provider`, async () => {
      const modelProvider = await getInitializedModelProvider();
      const without = await analyze(expr);
      const withMp = await analyze(expr, { modelProvider, inputType: { type: 'Observation' as any, singleton: true } });
      expect(without.diagnostics.filter((d) => d.severity === DiagnosticSeverity.Error)).toEqual([]);
      expect(withMp.diagnostics.filter((d) => d.severity === DiagnosticSeverity.Error)).toEqual([]);
    });
  }
});
