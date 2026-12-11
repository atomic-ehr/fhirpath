import { describe, it, expect } from 'bun:test';
import { evaluate } from '../src/index.node';
import type { ResolveReferenceRequest } from '../src/index.node';

// "#id" belongs to the resource the reference is written in, not to %rootResource.
const observation = {
  resourceType: 'Observation',
  id: 'o1',
  status: 'final',
  code: { text: 'x' },
  contained: [
    { resourceType: 'Patient', id: 'p1', managingOrganization: { reference: '#org1' } },
    { resourceType: 'Organization', id: 'org1' },
  ],
  subject: { reference: '#p1' },
  performer: [{ reference: '#missing' }],
};

const bundle = {
  resourceType: 'Bundle',
  type: 'collection',
  contained: [{ resourceType: 'Patient', id: 'pb' }],
  entry: [
    { fullUrl: 'http://e.org/fhir/Observation/o1', resource: observation },
    {
      fullUrl: 'http://e.org/fhir/Observation/o2',
      resource: { resourceType: 'Observation', id: 'o2', status: 'final', code: { text: 'y' }, subject: { reference: '#p1' } },
    },
  ],
};

describe('resolve() of "#id" written inside an entry of a Bundle', () => {
  it('looks in the contained of the entry resource', async () => {
    expect(await evaluate('entry.resource.ofType(Observation).where(id = \'o1\').all(subject.resolve().exists())', { input: bundle }))
      .toEqual([true]);
    expect(await evaluate('entry[0].resource.subject.resolve().id', { input: bundle })).toEqual(['p1']);
  });

  it('does not take a contained resource of another entry or of the Bundle', async () => {
    expect(await evaluate('entry[1].resource.subject.resolve()', { input: bundle })).toEqual([]);
    const withBundleContained = {
      ...bundle,
      entry: [{ resource: { resourceType: 'Observation', id: 'o3', subject: { reference: '#pb' } } }],
    };
    expect(await evaluate('entry.resource.subject.resolve()', { input: withBundleContained })).toEqual([]);
  });

  it('a reference inside a contained resource is looked up in its container', async () => {
    expect(await evaluate('entry[0].resource.contained.ofType(Patient).managingOrganization.resolve().id', { input: bundle }))
      .toEqual(['org1']);
    expect(await evaluate('contained.ofType(Patient).managingOrganization.resolve().id', { input: observation }))
      .toEqual(['org1']);
  });

  it('"#" is the resource the reference is written in', async () => {
    const b = { resourceType: 'Bundle', entry: [{ resource: { resourceType: 'Observation', id: 'o9', subject: { reference: '#' } } }] };
    expect(await evaluate('entry.resource.subject.resolve().id', { input: b })).toEqual(['o9']);
  });

  it('works when the entry resource is the input and the Bundle is %rootResource', async () => {
    expect(await evaluate('subject.resolve().id', {
      input: observation,
      variables: { resource: observation, rootResource: bundle },
    })).toEqual(['p1']);
  });

  it('asks resolveReference for a "#id" it did not find', async () => {
    const seen: ResolveReferenceRequest[] = [];
    const result = await evaluate('entry[0].resource.performer.resolve().id', {
      input: bundle,
      resolveReference: (r) => {
        seen.push(r);
        return { resourceType: 'Practitioner', id: 'host' };
      },
    });
    expect(result).toEqual(['host']);
    expect(seen.length).toBe(1);
    expect(seen[0]!.reference).toBe('#missing');
    expect(seen[0]!.item).toBe(observation.performer[0]);
  });

  it('does not ask resolveReference for a "#id" it found', async () => {
    let calls = 0;
    await evaluate('entry[0].resource.subject.resolve().id', { input: bundle, resolveReference: () => { calls++; return undefined; } });
    expect(calls).toBe(0);
  });

  it('a "#id" string has no place: it is looked up in %rootResource', async () => {
    expect(await evaluate("'#p1'.resolve().id", { input: observation })).toEqual(['p1']);
    expect(await evaluate("'#p1'.resolve()", { input: bundle })).toEqual([]);
  });
});
