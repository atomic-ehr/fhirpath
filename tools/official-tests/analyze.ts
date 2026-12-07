#!/usr/bin/env bun
// Reads a report of tools/official-tests.ts and writes:
//   <out>/<tag>.analysis.json   failures by cause, the boolean-logic yardstick, old copy vs fresh suite
//   <out>/<tag>.analysis.md     the same, for people
// The cause of a failure is decided by the rules in `cause()` below, in order; read them before trusting a count.
//
//   bun tools/official-tests/analyze.ts [test-official/r5.r5.json]
import { readFileSync, writeFileSync } from 'fs';
import { basename, dirname, join } from 'path';
import { readSuite } from './suite';
import type { SuiteTest } from './suite';

interface Row {
  id: string; group: string; name: string; mode: string | null; inputfile: string | null; expression: string;
  invalid: string | null; expected: string[]; got: string[] | null; gotError: string | null; errorStage: string | null;
  status: 'pass' | 'fail' | 'error' | 'skip'; reason: string; description: string | null;
}

const reportFile = process.argv[2] ?? 'test-official/r5.r5.json';
const report = JSON.parse(readFileSync(reportFile, 'utf-8')) as { suite: string; rows: Row[] };
const rows = report.rows;
const fresh = readSuite(readFileSync(report.suite, 'utf-8'));
const freshById = new Map(fresh.map((t) => [t.id, t]));
const testingOf = new Map<string, string>();
for (const m of readFileSync(report.suite, 'utf-8').replace(/<!--[\s\S]*?-->/g, '').matchAll(/<test\b[^>]*?name="([^"]*)"[^>]*?testing="([^"]*)"/g)) {
  testingOf.set(m[1]!, m[2]!);
}

// ---- causes ------------------------------------------------------------------------------------------------

type Cause = 'contested' | 'converter-input' | 'environment' | 'not-implemented' | 'engine-bug';
const CAUSE_TITLE: Record<Cause, string> = {
  'contested': 'the test itself is contested (description "Contested…")',
  'converter-input': 'input limitation: the JSON form cannot carry the value (decimals beyond IEEE double)',
  'environment': 'needs environment the runner does not give (reference resolver, terminology server, R5-only model)',
  'not-implemented': 'function or feature not implemented',
  'engine-bug': 'engine bug: wrong result, wrong error, or missing error',
};
const ENV_FUNCTIONS = new Set(['resolve']);
const EXPONENT_INPUTS = new Set(['parameters-example-large-exponents.xml', 'parameters-example-decimals.xml']);

function cause(r: Row): { cause: Cause; detail: string } {
  const err = r.gotError ?? '';
  if ((r.description ?? '').startsWith('Contested')) {
    return { cause: 'contested', detail: r.description! };
  }
  if (r.inputfile && EXPONENT_INPUTS.has(r.inputfile) && /Parameters\.parameter/.test(r.expression)) {
    return { cause: 'converter-input', detail: `${r.inputfile}: decimal with an exponent read as an IEEE double` };
  }
  const fn = /Unknown function: (\w+)/.exec(err);
  if (fn) {
    return ENV_FUNCTIONS.has(fn[1]!)
      ? { cause: 'environment', detail: `${fn[1]}() needs a reference resolver` }
      : { cause: 'not-implemented', detail: `function ${fn[1]}()` };
  }
  if (r.group === 'hacker') {
    return { cause: 'not-implemented', detail: 'execution limits (time, size, depth) for hostile expressions' };
  }
  if (/Unknown user variable: %`ext-/.test(err)) {
    return { cause: 'not-implemented', detail: "FHIR environment variable %`ext-…`" };
  }
  if (/Unknown user variable: %resource/.test(err)) {
    return { cause: 'engine-bug', detail: 'analyzer rejects %resource, which the runtime defines' };
  }
  if (/cannot be applied to types (Quantity and (Integer|Decimal)|(Integer|Decimal) and Quantity)/.test(err)) {
    return { cause: 'not-implemented', detail: 'arithmetic and comparison between a Quantity and a number' };
  }
  if (/requires a type name as argument/.test(err)) {
    return { cause: 'not-implemented', detail: 'qualified type names (FHIR.x / System.X) as function arguments of as()/ofType()' };
  }
  if (r.status === 'fail' && r.invalid === 'semantic') {
    return { cause: 'not-implemented', detail: 'static check: the analyzer does not report the semantic error the suite expects' };
  }
  if (r.status === 'fail' && r.invalid === 'syntax') {
    return { cause: 'engine-bug', detail: 'parser accepts an invalid expression' };
  }
  if (r.status === 'fail' && r.invalid === 'execution') {
    return { cause: 'engine-bug', detail: 'returns a result where the suite expects an execution error' };
  }
  if (r.reason.startsWith('value matches')) {
    return { cause: 'engine-bug', detail: 'right value, wrong type' };
  }
  if (r.status === 'error') {
    return { cause: 'engine-bug', detail: `error where a result is expected (${r.errorStage})` };
  }
  return { cause: 'engine-bug', detail: `wrong result: ${topic(r)}` };
}

/** Topic of a wrong result, from the group and the testing= attribute, to make the engine-bug bucket readable. */
function topic(r: Row): string {
  const g = r.group;
  const testing = testingOf.get(r.name) ?? '';
  if (/Boundary/.test(g)) return 'lowBoundary()/highBoundary() precision';
  if (/Quantity|quantity/.test(g) || /quantity/.test(testing)) return 'quantities: UCUM units, calendar durations, arithmetic';
  if (/TypeNames|ResultTypes|testTypes|testType$|polymorphics|Inheritance|isSemanticChecks/.test(g)) return 'types: is/as/ofType, type names, conversions';
  if (/Distinct|ComplexEquality|Union|Combine|Intersect|Exclude/.test(g)) return 'collections: distinct/equality of complex values, order';
  if (/FunctionArgumentContext|Substring|StartsWith|EndsWith|ContainsString/.test(g)) return 'function arguments: evaluation context ($this) of arguments';
  if (/Equality|Equivalent|LessThan|Greater|LessOrEqual|NEquality/.test(g)) return 'comparison and equality';
  if (/Plus|Minus|Div|Mod|Precedence|Literals|Precision/.test(g)) return 'arithmetic, literals, precedence';
  if (/HasValue|primitivesWithoutValue|miscEngineTests|period|Zulip|Iif|BooleanLogic|Implies/.test(g)) return 'Boolean logic, hasValue(), primitives without a value';
  return `other (${g})`;
}

// ---- yardstick: Boolean logic and singleton evaluation ----------------------------------------------------

const YARD_TESTING = new Set(['and', 'or', 'xor', 'implies', 'not', 'iif', 'hasValue', 'allTrue', 'anyTrue', 'allFalse', 'anyFalse']);
const YARD_GROUPS = new Set(['testBooleanLogicAnd', 'testBooleanLogicOr', 'testBooleanLogicXOr', 'testBooleanImplies',
  'testCollectionBoolean', 'testIif', 'testHasValue', 'from-Zulip', 'primitivesWithoutValue']);

function inYardstick(r: Row, t: SuiteTest): boolean {
  if (t.groupMode === 'custom' || t.hacker) {
    return false;
  }
  return YARD_TESTING.has(testingOf.get(t.name) ?? '') || YARD_GROUPS.has(r.group) || t.predicate !== null
    || /\bhasValue\(\)|\bnot\(\)|\biif\(|\s(and|or|xor|implies)\s/.test(r.expression);
}

// ---- old copy vs fresh ------------------------------------------------------------------------------------

const old = readSuite(readFileSync('spec/fhirpathlab-tests/fhirpathlab-tests.xml', 'utf-8'));
const oldById = new Map(old.map((t) => [t.id, t]));
const oldNames = new Set(old.map((t) => t.name));
const expectationKey = (t: SuiteTest): string => JSON.stringify([t.invalid, t.outputs, t.predicate, t.ordered]);

/** A hand-ported expectation (test-expectation-differences.json "ourExpected") in the report's text form. */
function ourText(v: unknown): string {
  if (v && typeof v === 'object' && 'unit' in (v as object)) {
    const q = v as { value: number; unit: string };
    return `${q.value} '${q.unit}'`;
  }
  return typeof v === 'string' ? v.replace(/^@T?/, (m) => m) : JSON.stringify(v);
}

function ourAgreesWithFresh(our: unknown, t: SuiteTest): boolean {
  const wantsError = !!t.invalid && t.invalid !== 'false';
  if (our && typeof our === 'object' && !Array.isArray(our)) {
    return wantsError && (our as { error?: boolean }).error === true;
  }
  if (wantsError || !Array.isArray(our) || our.length !== t.outputs.length) {
    return false;
  }
  return our.every((v, k) => {
    const o = t.outputs[k]!;
    if (o.type === 'integer' || o.type === 'decimal') {
      return typeof v === 'number' && v === Number(o.text);
    }
    if (o.type === 'boolean') {
      return v === (o.text === 'true');
    }
    if (o.type === 'Quantity') {
      const q = /^(-?[\d.]+)\s*'([^']*)'$/.exec(o.text);
      return !!q && !!v && typeof v === 'object' && (v as { value: number }).value === Number(q[1]) && (v as { unit: string }).unit === q[2];
    }
    const s = ourText(v);
    return s === o.text || `@${s}` === o.text || `@T${s}` === o.text;
  });
}

// ---- assemble ---------------------------------------------------------------------------------------------

const failing = rows.filter((r) => r.status === 'fail' || r.status === 'error');
const byCause = new Map<Cause, Array<Row & { detail: string }>>();
for (const r of failing) {
  const c = cause(r);
  if (!byCause.has(c.cause)) {
    byCause.set(c.cause, []);
  }
  byCause.get(c.cause)!.push({ ...r, detail: c.detail });
}
const causeOrder: Cause[] = ['engine-bug', 'not-implemented', 'environment', 'converter-input', 'contested'];
const causes = causeOrder.map((c) => {
  const rs = byCause.get(c) ?? [];
  const details = new Map<string, number>();
  for (const r of rs) {
    details.set(r.detail, (details.get(r.detail) ?? 0) + 1);
  }
  return {
    cause: c,
    title: CAUSE_TITLE[c],
    count: rs.length,
    details: [...details].sort((a, b) => b[1] - a[1]).map(([detail, count]) => ({ detail, count })),
    tests: rs.map((r) => r.id),
  };
});

const yardstick = rows.filter((r) => inYardstick(r, freshById.get(r.id)!)).map((r) => ({
  id: r.id, group: r.group, testing: testingOf.get(r.name) ?? null, expression: r.expression, invalid: r.invalid,
  expected: r.expected, got: r.got ?? (r.gotError ? `error(${r.errorStage}): ${r.gotError}` : null), status: r.status, reason: r.reason,
}));

const rowById = new Map(rows.map((r) => [r.id, r]));
const newTests = fresh.filter((t) => !oldNames.has(t.name));
const changed = old.filter((t) => freshById.has(t.id)).map((t) => {
  const f = freshById.get(t.id)!;
  const exprChanged = f.expression !== t.expression;
  const expChanged = expectationKey(f) !== expectationKey(t);
  if (!exprChanged && !expChanged) {
    return null;
  }
  const r = rowById.get(t.id)!;
  return {
    id: t.id, exprChanged, expectationChanged: expChanged,
    oldExpression: t.expression, freshExpression: f.expression,
    oldExpected: t.invalid ? `invalid=${t.invalid}` : t.outputs.map((o) => `${o.type}:${o.text}`),
    freshExpected: f.invalid ? `invalid=${f.invalid}` : f.outputs.map((o) => `${o.type}:${o.text}`),
    got: r.got ?? (r.gotError ? `error(${r.errorStage}): ${r.gotError}` : null), status: r.status, reason: r.reason,
  };
}).filter((x) => x !== null);

const diffs = JSON.parse(readFileSync('test-expectation-differences.json', 'utf-8')) as Array<{ test: string; ourExpected: unknown; xmlExpected: unknown; expression: string }>;
const diffRows = diffs.map((d) => {
  const f = freshById.get(d.test);
  if (!f) {
    return { test: d.test, inFresh: false, agrees: null as boolean | null, ourExpected: d.ourExpected, freshExpected: null as unknown, freshExpressionChanged: null as boolean | null };
  }
  return {
    test: d.test, inFresh: true, agrees: ourAgreesWithFresh(d.ourExpected, f), ourExpected: d.ourExpected,
    freshExpected: f.invalid ? `invalid=${f.invalid}` : f.outputs.map((o) => `${o.type}:${o.text}`),
    freshExpressionChanged: f.expression !== d.expression.trim(),
  };
});

const count = (rs: Row[]): Record<'pass' | 'fail' | 'error' | 'skip', number> => {
  const c: Record<'pass' | 'fail' | 'error' | 'skip', number> = { pass: 0, fail: 0, error: 0, skip: 0 };
  for (const r of rs) {
    c[r.status]++;
  }
  return c;
};
const newRows = newTests.map((t) => rowById.get(t.id)!);
const oldVsFresh = {
  oldTests: old.length,
  freshTests: fresh.length,
  commonByName: old.filter((t) => freshById.has(t.id)).length,
  onlyInOld: old.filter((t) => !freshById.has(t.id)).map((t) => t.id),
  newInFresh: { tests: newTests.length, names: new Set(newTests.map((t) => t.name)).size, ...count(newRows) },
  commonInFresh: count(old.filter((t) => freshById.has(t.id)).map((t) => rowById.get(t.id)!)),
  changed,
  expectationDifferences: {
    entries: diffs.length,
    notInFresh: diffRows.filter((d) => !d.inFresh).length,
    ourExpectationAgreesWithFresh: diffRows.filter((d) => d.agrees === true).length,
    ourExpectationDisagreesWithFresh: diffRows.filter((d) => d.agrees === false).length,
    rows: diffRows,
  },
};

const tag = basename(reportFile, '.json');
const analysis = { report: reportFile, causes, yardstick, oldVsFresh };
writeFileSync(join(dirname(reportFile), `${tag}.analysis.json`), `${JSON.stringify(analysis, null, 1)}\n`);

// ---- markdown ---------------------------------------------------------------------------------------------

const esc = (s: string): string => s.replace(/\s+/g, ' ').replace(/\|/g, '\\|');
const fmt = (v: unknown): string => {
  const t = esc(Array.isArray(v) ? v.join(', ') : String(v ?? ''));
  return t.length > 160 ? `${t.slice(0, 160)}…` : t;
};
const md: string[] = [`# Analysis of ${reportFile}`, '', 'Generated by `bun tools/official-tests/analyze.ts`; do not edit.', '', '## Failures and errors by cause', ''];
for (const c of causes) {
  md.push(`### ${c.cause}: ${c.count} — ${c.title}`, '');
  for (const d of c.details) {
    md.push(`- ${d.count}: ${esc(d.detail)}`);
  }
  md.push('');
}
md.push('## Yardstick: Boolean logic, singleton evaluation, iif(), hasValue(), not()', '',
  `${yardstick.length} tests (${yardstick.filter((y) => y.status === 'pass').length} pass). Selection: testing= one of ${[...YARD_TESTING].join(', ')}; or group ${[...YARD_GROUPS].join(', ')}; or predicate=; or the expression calls hasValue(), not() or iif(), or uses and/or/xor/implies. Not the hacker group nor mode=custom groups.`, '',
  '| status | test | expression | expected | got |', '|---|---|---|---|---|');
for (const y of yardstick) {
  md.push(`| ${y.status} | ${y.id} | \`${esc(y.expression)}\` | ${y.invalid ? `invalid=${y.invalid}` : fmt(y.expected)} | ${fmt(y.got)} |`);
}
const ov = oldVsFresh;
md.push('', '## Old copy (spec/fhirpathlab-tests) vs fresh suite', '',
  `- old ${ov.oldTests} tests, fresh ${ov.freshTests}; ${ov.commonByName} common by name; only in old: ${ov.onlyInOld.join(', ')}`,
  `- new in fresh: ${ov.newInFresh.tests} tests (${ov.newInFresh.names} names): pass ${ov.newInFresh.pass}, fail ${ov.newInFresh.fail}, error ${ov.newInFresh.error}, skip ${ov.newInFresh.skip}`,
  `- common tests now: pass ${ov.commonInFresh.pass}, fail ${ov.commonInFresh.fail}, error ${ov.commonInFresh.error}, skip ${ov.commonInFresh.skip}`,
  `- test-expectation-differences.json: ${ov.expectationDifferences.entries} entries; our expectation agrees with the fresh suite in ${ov.expectationDifferences.ourExpectationAgreesWithFresh}, disagrees in ${ov.expectationDifferences.ourExpectationDisagreesWithFresh}, not in fresh ${ov.expectationDifferences.notInFresh}`,
  '', '### Tests whose expression or expectation changed', '', '| test | change | old | fresh | got | status |', '|---|---|---|---|---|---|');
for (const c of changed) {
  const what = [c.exprChanged ? 'expression' : '', c.expectationChanged ? 'expectation' : ''].filter(Boolean).join('+');
  md.push(`| ${c.id} | ${what} | \`${esc(c.oldExpression)}\` → ${fmt(c.oldExpected)} | \`${esc(c.freshExpression)}\` → ${fmt(c.freshExpected)} | ${fmt(c.got)} | ${c.status} |`);
}
writeFileSync(join(dirname(reportFile), `${tag}.analysis.md`), `${md.join('\n')}\n`);
console.log(JSON.stringify({ causes: causes.map((c) => ({ cause: c.cause, count: c.count })), yardstick: yardstick.length, oldVsFresh: { ...ov, changed: ov.changed.length, expectationDifferences: { ...ov.expectationDifferences, rows: undefined } } }));
