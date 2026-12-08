import { describe, it, expect } from 'bun:test';
import { evaluate } from '../src/index.node';
import type { TraceEvent } from '../src/index.node';

const patient = {
  resourceType: 'Patient',
  birthDate: '1980-05-01',
  name: [
    { family: 'Doe', given: ['John', 'J'] },
    { family: 'Roe', given: ['Jane'] },
  ],
};

async function traced(expression: string, input: unknown = patient) {
  const events: TraceEvent[] = [];
  const result = await evaluate(expression, { input, onTrace: (e) => events.push(e) });
  return { result, events };
}

describe('trace() with the onTrace option of evaluate()', () => {
  it('receives name and the input values, returns the input unchanged', async () => {
    const { result, events } = await traced("name.trace('names').family");
    expect(result).toEqual(['Doe', 'Roe']);
    expect(events).toEqual([{ name: 'names', values: patient.name }]);
  });

  it('receives the projection evaluated for each item, values stay the input', async () => {
    const { result, events } = await traced("name.trace('given', given.first()).count()");
    expect(result).toEqual([2]);
    expect(events).toEqual([{ name: 'given', values: patient.name, projection: ['John', 'Jane'] }]);
  });

  it('projection sees $index per item', async () => {
    const { events } = await traced("name.trace('idx', $index)");
    expect(events[0]?.projection).toEqual([0, 1]);
  });

  it('values come as evaluate() returns them (dates as @ strings)', async () => {
    const { events } = await traced("@2020-01-02.trace('d')");
    expect(events).toEqual([{ name: 'd', values: ['@2020-01-02'] }]);
  });

  it('empty input is reported too', async () => {
    const { events } = await traced("telecom.trace('t', value)");
    expect(events).toEqual([{ name: 't', values: [], projection: [] }]);
  });

  it('nothing is printed when onTrace is given; without it the old printing stays', async () => {
    const script = `
      import { evaluate } from '${import.meta.dir}/../src/index.node';
      await evaluate("'a'.trace('x')", { onTrace: () => {} });
      console.log('---');
      await evaluate("'b'.trace('y')", {});
    `;
    const run = (env: Record<string, string>) => {
      const proc = Bun.spawnSync(['bun', '-e', script], {
        env: { ...process.env, NODE_ENV: 'production', ...env },
      });
      return proc.stdout.toString();
    };
    const out = run({ FHIRPATH_TRACE: 'true' });
    expect(out).toBe('---\n[FHIRPath trace] y: [{"value":"b","typeInfo":{"type":"String","singleton":true}}]\n');
    expect(run({ FHIRPATH_TRACE: 'false' })).toBe('---\n');
  });
});
