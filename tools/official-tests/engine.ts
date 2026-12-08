// Runs one official test on the engine: parse -> analyze -> evaluate, keeping the stage of a failure
// and the type the engine attaches to every result item. Mirrors Interpreter.evaluateExpression
// (src/interpreter.ts) step by step, but keeps the boxes so the declared type of each item is visible.
import { Analyzer, FHIRModelProvider, Interpreter, parse } from '../../src/index.node';
import { DiagnosticSeverity } from '../../src/types';
import type { TypeInfo } from '../../src/types';
import { RuntimeContextManager } from '../../src/interpreter/runtime-context';
import { box, unbox } from '../../src/interpreter/boxing';
import type { FHIRPathValue } from '../../src/interpreter/boxing';
import { toTemporalString } from '../../src/complex-types/temporal';
import type { SuiteTest } from './suite';

export type Stage = 'parse' | 'analyze' | 'evaluate' | 'context';

export interface GotItem {
  /** FHIRPath type the engine reports (Boolean, String, Integer, ...), or null if it attaches none. */
  type: string | null;
  /** FHIR type name when the engine knows it (code, id, string, HumanName, ...). */
  fhirType: string | null;
  /** Canonical text: true/false, numbers as JS prints them, @-temporal literals, quantities as `v 'unit'`, JSON for objects. */
  text: string;
}

export interface EngineOutcome {
  ok: boolean;
  items?: GotItem[];
  errorStage?: Stage;
  error?: string;
  /** Diagnostics of the analysis that are not errors (warnings), as text. */
  warnings: string[];
}

export interface ModelChoice {
  version: 'r4' | 'r5' | 'none';
}

export const MODEL_PACKAGES: Record<'r4' | 'r5', { name: string; version: string; cacheDir: string }> = {
  r4: { name: 'hl7.fhir.r4.core', version: '4.0.1', cacheDir: './tmp/.fhir-cache' },
  r5: { name: 'hl7.fhir.r5.core', version: '5.0.0', cacheDir: './tmp/.fhir-cache-r5' },
};

export async function makeModelProvider(version: 'r4' | 'r5' | 'none'): Promise<FHIRModelProvider | undefined> {
  if (version === 'none') {
    return undefined;
  }
  const p = MODEL_PACKAGES[version];
  const mp = new FHIRModelProvider({ packages: [{ name: p.name, version: p.version }], cacheDir: p.cacheDir });
  await mp.initialize();
  return mp;
}

function describe(v: FHIRPathValue): GotItem {
  const value = unbox(v) as unknown;
  const ti = v.typeInfo;
  const type = ti?.type ?? null;
  const fhirType = ti?.namespace === 'FHIR' && ti.name ? ti.name : null;
  let text: string;
  let inferred: string | null = type;
  if (value && typeof value === 'object' && 'kind' in value) {
    const kind = (value as { kind: string }).kind;
    const t = toTemporalString(value as Parameters<typeof toTemporalString>[0]);
    text = kind === 'FHIRTime' ? `@T${t}` : `@${t}`;
    inferred = kind === 'FHIRTime' ? 'Time' : kind === 'FHIRDate' ? 'Date' : 'DateTime';
  } else if (value && typeof value === 'object' && 'unit' in value && 'value' in value && !('resourceType' in value)) {
    const q = value as { value: number; unit: string };
    text = `${q.value} '${q.unit}'`;
  } else if (typeof value === 'string') {
    text = value;
  } else if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
    text = String(value);
  } else {
    text = JSON.stringify(value);
  }
  if (text.length > MAX_TEXT) {
    text = `${text.slice(0, MAX_TEXT)}…(${text.length} chars)`;
  }
  return { type: type ?? (inferred !== type ? inferred : null), fhirType, text };
}

/** Result items longer than this are cut in the report (the hacker tests build strings of hundreds of MB). */
const MAX_TEXT = 300;
const MAX_ITEMS = 50;

function errText(e: unknown): string {
  if (e instanceof Error) {
    const code = (e as { code?: string }).code;
    return code ? `${code}: ${e.message}` : e.message;
  }
  return String(e);
}

async function typeFromContextType(mp: FHIRModelProvider, contextType: string): Promise<TypeInfo | undefined> {
  const parts = contextType.split('|');
  const infos = await Promise.all(parts.map((p) => mp.getType(p)));
  if (infos.some((i) => !i)) {
    return undefined;
  }
  if (infos.length === 1) {
    return { ...infos[0]!, singleton: true };
  }
  // A union, in the shape the model provider gives choice elements (model-provider.common.ts createUnionContext).
  return {
    type: 'Any',
    namespace: 'FHIR',
    singleton: true,
    modelContext: {
      path: `(${contextType})`,
      schemaHierarchy: [],
      isUnion: true,
      choices: infos.map((i, k) => ({ type: i!.type, code: parts[k] })),
    },
  } as TypeInfo;
}

export async function runOnEngine(
  test: SuiteTest,
  resource: Record<string, unknown> | undefined,
  mp: FHIRModelProvider | undefined,
): Promise<EngineOutcome> {
  const warnings: string[] = [];
  // 1. parse
  try {
    const pr = parse(test.expression);
    if (pr.errors.length > 0) {
      return { ok: false, errorStage: 'parse', error: pr.errors[0]!.message, warnings };
    }
  } catch (e) {
    return { ok: false, errorStage: 'parse', error: errText(e), warnings };
  }

  const interpreter = new Interpreter(undefined, mp);
  let rootType: TypeInfo | undefined;
  if (mp && resource && typeof resource.resourceType === 'string') {
    rootType = await mp.getType(resource.resourceType);
  }

  let boot;
  try {
    boot = await RuntimeContextManager.bootstrapContext(resource, { modelProvider: mp });
  } catch (e) {
    return { ok: false, errorStage: 'evaluate', error: `bootstrap: ${errText(e)}`, warnings };
  }
  let { context, input } = boot;
  let inputType = rootType;

  // 2. context="…": evaluate it on the resource; the test runs on its result.
  if (test.context) {
    try {
      const ca = await Analyzer.analyzeExpression(test.context, { modelProvider: mp, inputType: rootType, errorRecovery: false });
      const cr = await interpreter.evaluate(ca.ast, input as unknown[] as never[], context);
      const items = cr.value;
      context = RuntimeContextManager.withInput(context, items as never[]);
      context = RuntimeContextManager.setVariable(context, '%context', items, true);
      context = RuntimeContextManager.setVariable(context, '$this', items, true);
      input = items as never[];
      inputType = ca.type;
      if (mp && test.contextType) {
        inputType = await typeFromContextType(mp, test.contextType);
      }
    } catch (e) {
      return { ok: false, errorStage: 'context', error: errText(e), warnings };
    }
  }

  // 3. analyze
  let ast;
  try {
    const a = await Analyzer.analyzeExpression(test.expression, {
      modelProvider: mp,
      inputType,
      errorRecovery: false,
    });
    const errors = a.diagnostics.filter((d) => d.severity === DiagnosticSeverity.Error);
    for (const d of a.diagnostics) {
      if (d.severity === DiagnosticSeverity.Warning) {
        warnings.push(d.message);
      }
    }
    if (errors.length > 0) {
      return { ok: false, errorStage: 'analyze', error: `${errors[0]!.code ?? ''}: ${errors[0]!.message}`, warnings };
    }
    ast = a.ast;
  } catch (e) {
    return { ok: false, errorStage: 'analyze', error: errText(e), warnings };
  }

  // 4. evaluate
  try {
    const r = await interpreter.evaluate(ast, input as never[], context);
    const items = r.value.slice(0, MAX_ITEMS).map((v) => describe(v as FHIRPathValue));
    if (r.value.length > MAX_ITEMS) {
      items.push({ type: null, fhirType: null, text: `…(${r.value.length} items)` });
    }
    return { ok: true, items, warnings };
  } catch (e) {
    return { ok: false, errorStage: 'evaluate', error: errText(e), warnings };
  }
}

export { box };
