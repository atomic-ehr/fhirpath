// Child process of tools/official-tests.ts: loads the suite, the inputs and the model once, then runs the
// tests the parent names on stdin (one index per line) and answers one JSON line each on stdout.
// The parent kills and restarts it when a test runs past the time limit or the process dies.
import { readFileSync } from 'fs';
import { join } from 'path';
import { readSuite } from './suite';
import { makeModelProvider, runOnEngine } from './engine';
import { loadInputs } from './inputs';

const [suiteFile, model] = process.argv.slice(2) as [string, 'r4' | 'r5' | 'none'];
const version = suiteFile.includes('/r4/') ? 'r4' : 'r5';
const tests = readSuite(readFileSync(suiteFile, 'utf-8'));
const inputs = loadInputs(join(suiteFile, '..', 'input'), version);
const mp = await makeModelProvider(model);

// The engine's trace() writes to console.log; keep stdout for the protocol.
const out = (s: string): void => {
  process.stdout.write(`${s}\n`);
};
console.log = () => {};
console.warn = () => {};

out(JSON.stringify({ ready: true }));
const decoder = new TextDecoder();
let buf = '';
const reader = Bun.stdin.stream().getReader();
for (;;) {
  const { done, value } = await reader.read();
  if (done) {
    break;
  }
  buf += decoder.decode(value);
  let nl: number;
  while ((nl = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, nl);
    buf = buf.slice(nl + 1);
    const i = Number(line);
    const t = tests[i]!;
    const input = t.inputfile ? inputs.get(t.inputfile) : undefined;
    const outcome = input && !input.json
      ? { ok: false, errorStage: 'context', error: `input not loaded: ${input.error}`, warnings: [] }
      : await runOnEngine(t, input?.json, mp);
    out(JSON.stringify({ i, outcome }));
  }
}
