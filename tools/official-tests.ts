#!/usr/bin/env bun
// Runs the official FHIRPath test suite (refs/fhirpath-tests/<r4|r5>/tests-fhir-<v>.xml) directly on the engine.
// No hand-ported copy in between: the XML is read, the inputs are converted from FHIR XML with the type model,
// every test is evaluated in a child process with a time limit, and the result is compared with <output>.
//
//   bun tools/official-tests.ts                       r5 suite, R5 model, report to test-official/
//   bun tools/official-tests.ts --suite r4            r4 suite with the R4 model
//   bun tools/official-tests.ts --model none          without a model provider
//   bun tools/official-tests.ts --out tmp/x --only testIif6,testIif7
//   bun tools/official-tests.ts --compare test-official/r5.r5.json   diff a new run with a saved report by test id
//
// See test-official/README.md for what is compared and how statuses are decided.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { readSuite } from './official-tests/suite';
import type { SuiteOutput, SuiteTest } from './official-tests/suite';
import type { EngineOutcome, GotItem } from './official-tests/engine';
import { loadInputs } from './official-tests/inputs';

type Status = 'pass' | 'fail' | 'error' | 'skip';

export interface ReportRow {
  id: string;
  group: string;
  name: string;
  mode: string | null;
  inputfile: string | null;
  expression: string;
  invalid: string | null;
  expected: string[];
  got: string[] | null;
  gotError: string | null;
  errorStage: string | null;
  status: Status;
  reason: string;
  description: string | null;
}

const args = process.argv.slice(2);
function arg(name: string, dflt?: string): string | undefined {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : dflt;
}

const suiteVersion = (arg('suite', 'r5') as 'r4' | 'r5');
const model = (arg('model', suiteVersion) as 'r4' | 'r5' | 'none');
const outDir = arg('out', 'test-official')!;
const only = arg('only')?.split(',');
const timeoutMs = Number(arg('timeout', '20000'));
const hackerTimeoutMs = Number(arg('hacker-timeout', '5000'));
const suiteFile = `refs/fhirpath-tests/${suiteVersion}/tests-fhir-${suiteVersion}.xml`;

// ---- decisions that do not need the engine ----------------------------------------------------------------

/** Modes (testSchema.xsd ModeType, plus 'html' used by the suite) the runner does not run, with the reason. */
const SKIP_MODES: Record<string, string> = {
  custom: 'mode=custom: functions of the HL7 Java engine, not FHIRPath nor the FHIR additional functions (testSchema.xsd: other engines skip them)',
  cda: 'mode=cda: input is a CDA document; the engine evaluates FHIR JSON only',
  tx: 'mode=tx: needs %terminologies and a terminology server',
};

function skipReason(t: SuiteTest, inputs: Map<string, { error?: string }>): string | null {
  if (t.mode && SKIP_MODES[t.mode]) {
    return SKIP_MODES[t.mode]!;
  }
  if (t.groupMode === 'custom') {
    return `${SKIP_MODES.custom!} (group mode; the test's own mode=${t.mode} does not make the functions standard)`;
  }
  if (t.inputfile && !inputs.has(t.inputfile)) {
    return `input file ${t.inputfile} is missing from refs`;
  }
  if (t.inputfile && inputs.get(t.inputfile)!.error) {
    return `input ${t.inputfile} not converted: ${inputs.get(t.inputfile)!.error}`;
  }
  return null;
}

const EXHAUSTED = 'resource exhaustion: timeout, out of memory, stack overflow or string too long';
const EXHAUSTION = /Out of memory|Maximum call stack|ERR_STRING_TOO_LONG|Invalid string length|Invalid array length/;

// ---- comparison ------------------------------------------------------------------------------------------

function typeOk(exp: SuiteOutput, got: GotItem): string | null {
  if (!exp.type || got.type === null || got.type === 'Any') {
    return null; // no declared type on one side ('Any' = the engine attaches none): value only
  }
  const want: Record<string, string> = {
    boolean: 'Boolean', integer: 'Integer', decimal: 'Decimal', string: 'String', code: 'String', id: 'String',
    date: 'Date', dateTime: 'DateTime', time: 'Time', Quantity: 'Quantity',
  };
  const w = want[exp.type];
  if (w && got.type !== w) {
    return `type ${got.type}${got.fhirType ? `(${got.fhirType})` : ''} != ${exp.type}`;
  }
  if ((exp.type === 'code' || exp.type === 'id') && got.fhirType !== null && got.fhirType !== exp.type) {
    return `type ${got.type}(${got.fhirType}) != ${exp.type}`;
  }
  return null;
}

function parseQuantity(s: string): { value: number; unit: string } | null {
  const m = /^\s*(-?[\d.]+(?:[eE][-+]?\d+)?)\s*(?:'([^']*)'|([a-zA-Z]+))?\s*$/.exec(s);
  if (!m) {
    return null;
  }
  return { value: Number(m[1]), unit: m[2] ?? m[3] ?? '1' };
}

function valueOk(exp: SuiteOutput, got: GotItem): boolean {
  const e = exp.text;
  switch (exp.type) {
    case 'integer':
    case 'decimal':
      return got.text !== '' && Number(got.text) === Number(e);
    case 'Quantity': {
      const a = parseQuantity(e);
      const b = parseQuantity(got.text);
      return !!a && !!b && a.value === b.value && a.unit === b.unit;
    }
    default:
      return got.text === e;
  }
}

function itemMatch(exp: SuiteOutput, got: GotItem): { ok: boolean; typeIssue: string | null } {
  if (!valueOk(exp, got)) {
    return { ok: false, typeIssue: null };
  }
  const ti = typeOk(exp, got);
  return { ok: ti === null, typeIssue: ti };
}

/** FHIRPath singleton evaluation of a collection as Boolean, as the Java engine does for predicate tests. */
function predicateOf(items: GotItem[]): GotItem[] {
  if (items.length === 0) {
    return [{ type: 'Boolean', fhirType: null, text: 'false' }];
  }
  if (items.length === 1 && (items[0]!.text === 'true' || items[0]!.text === 'false')) {
    return [{ type: 'Boolean', fhirType: null, text: items[0]!.text }];
  }
  return [{ type: 'Boolean', fhirType: null, text: 'true' }];
}

function fmtExpected(o: SuiteOutput): string {
  return o.type ? `${o.type}:${o.text}` : o.text;
}

function fmtGot(g: GotItem): string {
  const t = g.type ? (g.fhirType && g.fhirType.toLowerCase() !== g.type.toLowerCase() ? `${g.type}(${g.fhirType})` : g.type) : '?';
  return `${t}:${g.text}`;
}

const STAGE_OF: Record<string, string> = { syntax: 'parse', semantic: 'analyze', execution: 'evaluate', true: 'any' };

function judge(t: SuiteTest, o: EngineOutcome): { status: Status; reason: string } {
  if (t.invalid && t.invalid !== 'false') {
    if (o.ok) {
      return { status: 'fail', reason: `expected a ${t.invalid} error, got a result` };
    }
    const want = STAGE_OF[t.invalid]!;
    const stageNote = want === 'any' || want === o.errorStage ? 'same stage' : `stage: engine ${o.errorStage}, suite ${t.invalid}`;
    return { status: 'pass', reason: `error as expected (${stageNote})` };
  }
  if (!o.ok) {
    return { status: 'error', reason: `${o.errorStage} error: ${o.error}` };
  }
  let got = o.items!;
  if (t.predicate) {
    got = predicateOf(got);
  }
  const exp = t.outputs;
  if (got.length !== exp.length) {
    return { status: 'fail', reason: `count ${got.length} != ${exp.length}` };
  }
  const typeIssues: string[] = [];
  if (t.ordered === false) {
    const used = new Set<number>();
    for (const e of exp) {
      let found = -1;
      let typeIssue: string | null = null;
      for (let k = 0; k < got.length; k++) {
        if (used.has(k)) {
          continue;
        }
        const m = itemMatch(e, got[k]!);
        if (m.ok) {
          found = k;
          break;
        }
        if (m.typeIssue && typeIssue === null) {
          typeIssue = m.typeIssue;
        }
      }
      if (found < 0) {
        return { status: 'fail', reason: typeIssue ? `value matches, ${typeIssue}` : `no match for ${fmtExpected(e)} (unordered)` };
      }
      used.add(found);
    }
    return { status: 'pass', reason: 'unordered' };
  }
  for (let k = 0; k < exp.length; k++) {
    const m = itemMatch(exp[k]!, got[k]!);
    if (!m.ok) {
      if (m.typeIssue) {
        typeIssues.push(`[${k}] ${m.typeIssue}`);
        continue;
      }
      return { status: 'fail', reason: `item ${k}: ${fmtGot(got[k]!)} != ${fmtExpected(exp[k]!)}` };
    }
  }
  if (typeIssues.length > 0) {
    return { status: 'fail', reason: `value matches, ${typeIssues.join('; ')}` };
  }
  return { status: 'pass', reason: '' };
}

// ---- worker pool of one --------------------------------------------------------------------------------

class Worker {
  private proc: ReturnType<typeof Bun.spawn> | null = null;
  private lines: string[] = [];
  private waiter: ((l: string | null) => void) | null = null;
  private buf = '';

  private async start(): Promise<void> {
    this.proc = Bun.spawn(['bun', join(import.meta.dir, 'official-tests', 'worker.ts'), suiteFile, model], {
      stdin: 'pipe', stdout: 'pipe', stderr: 'ignore', env: { ...process.env, NODE_ENV: 'test' },
    });
    const proc = this.proc;
    void (async () => {
      const dec = new TextDecoder();
      const reader = (proc.stdout as ReadableStream<Uint8Array>).getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) {
          break;
        }
        this.buf += dec.decode(value);
        let nl: number;
        while ((nl = this.buf.indexOf('\n')) >= 0) {
          this.push(this.buf.slice(0, nl));
          this.buf = this.buf.slice(nl + 1);
        }
      }
      if (this.proc === proc) {
        this.push(null);
      }
    })();
    const ready = await this.next(600000);
    if (!ready || !ready.includes('ready')) {
      throw new Error('worker did not start');
    }
  }

  private push(l: string | null): void {
    if (this.waiter) {
      const w = this.waiter;
      this.waiter = null;
      w(l);
    } else if (l !== null) {
      this.lines.push(l);
    }
  }

  private next(ms: number): Promise<string | null | 'timeout'> {
    if (this.lines.length > 0) {
      return Promise.resolve(this.lines.shift()!);
    }
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.waiter = null;
        resolve('timeout');
      }, ms);
      this.waiter = (l) => {
        clearTimeout(timer);
        resolve(l);
      };
    });
  }

  kill(): void {
    this.proc?.kill(9);
    this.proc = null;
    this.lines = [];
    this.buf = '';
  }

  async run(i: number, ms: number): Promise<EngineOutcome | 'timeout' | 'crash'> {
    if (!this.proc) {
      await this.start();
    }
    const stdin = this.proc!.stdin as import('bun').FileSink;
    stdin.write(`${i}\n`);
    stdin.flush();
    const l = await this.next(ms);
    if (l === 'timeout') {
      this.kill();
      return 'timeout';
    }
    if (l === null) {
      this.kill();
      return 'crash';
    }
    return JSON.parse(l).outcome as EngineOutcome;
  }
}

// ---- main ------------------------------------------------------------------------------------------------

async function main(): Promise<void> {
  const compareWith = arg('compare');
  const tests = readSuite(readFileSync(suiteFile, 'utf-8'));
  const inputs = loadInputs(join(suiteFile, '..', 'input'), suiteVersion);
  const worker = new Worker();
  const rows: ReportRow[] = [];
  for (const t of tests) {
    if (only && !only.includes(t.name) && !only.includes(t.id)) {
      continue;
    }
    const base = {
      id: t.id, group: t.group, name: t.name, mode: t.mode, inputfile: t.inputfile, expression: t.expression,
      invalid: t.invalid, expected: t.outputs.map(fmtExpected), description: t.description,
    };
    const skip = skipReason(t, inputs);
    if (skip) {
      rows.push({ ...base, got: null, gotError: null, errorStage: null, status: 'skip', reason: skip });
      continue;
    }
    const limit = t.hacker ? hackerTimeoutMs : timeoutMs;
    const r = await worker.run(t.index, limit);
    if (r === 'timeout' || r === 'crash' || (t.hacker && !r.ok && EXHAUSTION.test(r.error ?? ''))) {
      // Running out of time, memory, stack or string length is one outcome: which comes first depends on the
      // machine, so the row says the same for all of them and two runs diff clean.
      rows.push({
        ...base, got: null, gotError: EXHAUSTED, errorStage: 'evaluate',
        status: t.hacker ? 'fail' : 'error',
        reason: t.hacker ? `${EXHAUSTED}; the suite wants the engine to stop on its own limit, quickly, and stay up` : EXHAUSTED,
      });
      continue;
    }
    let { status, reason } = judge(t, r);
    if (t.hacker && r.ok && t.invalid === 'execution') {
      // The hacker group: "an engine that gets the answer within its limits passes too". The answer is not given, so not checked.
      status = 'pass';
      reason = 'answered instead of stopping (the hacker group allows it; the answer is not checked)';
    }
    rows.push({
      ...base,
      got: r.ok ? r.items!.map(fmtGot) : null,
      gotError: r.ok ? null : r.error ?? null,
      errorStage: r.ok ? null : r.errorStage ?? null,
      status, reason,
    });
  }
  worker.kill();

  mkdirSync(outDir, { recursive: true });
  const tag = `${suiteVersion}.${model}`;
  const reportFile = join(outDir, `${tag}.json`);
  const inputIssues = [...inputs.values()].filter((i) => i.error || i.issues.length > 0)
    .map((i) => ({ file: i.file, error: i.error ?? null, issues: i.issues }));
  const totals = count(rows);
  const report = {
    suite: suiteFile,
    model: model === 'none' ? null : model,
    tests: rows.length,
    totals,
    inputIssues,
    rows,
  };
  if (!only) {
    writeFileSync(reportFile, `${JSON.stringify(report, null, 1)}\n`);
    writeFileSync(join(outDir, `${tag}.md`), summary(report.suite, model, rows, inputIssues));
  }
  console.log(`${suiteFile} model=${model}: ${rows.length} tests  ${JSON.stringify(totals)}`);
  if (!only) {
    console.log(`report: ${reportFile}`);
  } else {
    for (const r of rows) {
      console.log(`${r.status.padEnd(5)} ${r.id}  ${r.expression}\n      expected ${JSON.stringify(r.expected)} got ${JSON.stringify(r.got ?? r.gotError)}  ${r.reason}`);
    }
  }
  if (compareWith && existsSync(compareWith)) {
    const old = JSON.parse(readFileSync(compareWith, 'utf-8')) as { rows: ReportRow[] };
    const before = new Map(old.rows.map((r) => [r.id, r]));
    for (const r of rows) {
      const b = before.get(r.id);
      if (!b || b.status !== r.status) {
        console.log(`${(b?.status ?? 'new').padEnd(5)} -> ${r.status.padEnd(5)} ${r.id}  ${r.expression}  ${r.reason}`);
      }
    }
  }
}

function count(rows: ReportRow[]): Record<Status, number> {
  const c: Record<Status, number> = { pass: 0, fail: 0, error: 0, skip: 0 };
  for (const r of rows) {
    c[r.status]++;
  }
  return c;
}

function summary(suite: string, m: string, rows: ReportRow[], inputIssues: Array<{ file: string; error: string | null; issues: unknown[] }>): string {
  const t = count(rows);
  const groups = new Map<string, ReportRow[]>();
  for (const r of rows) {
    if (!groups.has(r.group)) {
      groups.set(r.group, []);
    }
    groups.get(r.group)!.push(r);
  }
  const lines = [
    `# Official FHIRPath suite: ${suite}`,
    '',
    `Model: ${m === 'none' ? 'no model provider' : m === 'r5' ? 'hl7.fhir.r5.core 5.0.0' : 'hl7.fhir.r4.core 4.0.1'}. Generated by \`bun tools/official-tests.ts\`; do not edit.`,
    '',
    `Total ${rows.length}: pass ${t.pass}, fail ${t.fail}, error ${t.error}, skip ${t.skip}.`,
    '',
    '| group | tests | pass | fail | error | skip |',
    '|---|---:|---:|---:|---:|---:|',
  ];
  for (const [g, rs] of groups) {
    const c = count(rs);
    lines.push(`| ${g} | ${rs.length} | ${c.pass} | ${c.fail} | ${c.error} | ${c.skip} |`);
  }
  const skips = new Map<string, number>();
  for (const r of rows.filter((x) => x.status === 'skip')) {
    skips.set(r.reason, (skips.get(r.reason) ?? 0) + 1);
  }
  lines.push('', '## Skipped', '');
  for (const [reason, n] of skips) {
    lines.push(`- ${n}: ${reason}`);
  }
  lines.push('', '## Inputs the JSON form does not carry faithfully', '');
  for (const i of inputIssues) {
    lines.push(`- ${i.file}: ${i.error ?? i.issues.map((x) => { const y = x as { path: string; kind: string; detail: string }; return `${y.kind} at ${y.path} (${y.detail})`; }).join('; ')}`);
  }
  return `${lines.join('\n')}\n`;
}

await main();
