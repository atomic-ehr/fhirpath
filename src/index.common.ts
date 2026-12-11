import { Parser } from './parser';
import { Interpreter } from './interpreter';
import { Analyzer } from './analyzer';
import type { AnalysisResult, EvaluationResult, ModelProvider, TypeInfo } from './types';
import { FHIRPathError, ErrorCodes } from './errors';
import type { ResolveReference } from './operations/resolve-function';
import type { TraceSink } from './operations/trace-function';

declare const __VERSION__: string;

export interface EvaluateOptions {
  input?: unknown;
  variables?: Record<string, unknown>;
  modelProvider?: ModelProvider;
  inputType?: TypeInfo;
  includeMetadata?: boolean;
  /**
   * Called by resolve() for a reference the engine did not resolve itself. The engine finds
   * "#id" in the contained of the resource the reference is written in, and entries of a
   * Bundle %rootResource. Return the target resource, or undefined when it does not resolve.
   * Without it such items are ignored.
   */
  resolveReference?: ResolveReference;
  /**
   * Receives every trace() call: { name, values, projection? } — values are the input of
   * trace() as evaluate() would return them, projection is present only when trace() has a
   * projection argument (evaluated for each item). When given, nothing is printed; without it
   * trace() prints "[FHIRPath trace] …" to stdout unless FHIRPATH_TRACE is 'false'.
   */
  onTrace?: TraceSink;
}

export async function evaluate<T = any>(
  expression: string,
  options: EvaluateOptions = {}
): Promise<EvaluationResult<T>['value']> {
  const interpreter = new Interpreter(undefined, options.modelProvider);
  try {
    return await interpreter.evaluateExpression(expression, {
      input: options.input,
      variables: options.variables,
      inputType: options.inputType,
      modelProvider: options.modelProvider,
      includeMetadata: options.includeMetadata,
      resolveReference: options.resolveReference,
      onTrace: options.onTrace,
    });
  } catch (error) {
    throw toFHIRPathError(error);
  }
}

/**
 * Every error that leaves evaluate() or analyze() is a FHIRPathError with a stable code.
 * Errors the engine did not raise itself (a JavaScript RangeError on a stack overflow or a string
 * that is too long, an exception from a caller's model provider) keep their message and get
 * RESOURCE_EXHAUSTED or INTERNAL_ERROR; the original error is kept as `cause`.
 */
function toFHIRPathError(error: unknown): FHIRPathError {
  if (error instanceof FHIRPathError) {
    return error;
  }
  const message = error instanceof Error ? error.message : String(error);
  const code = error instanceof RangeError ? ErrorCodes.RESOURCE_EXHAUSTED : ErrorCodes.INTERNAL_ERROR;
  const wrapped = new FHIRPathError(code, message);
  (wrapped as { cause?: unknown }).cause = error;
  return wrapped;
}


export async function analyze(
  expression: string,
  options: { 
    variables?: Record<string, unknown>;
    modelProvider?: ModelProvider;
    inputType?: TypeInfo;
    errorRecovery?: boolean;
  } = {}
): Promise<AnalysisResult> {
  try {
    return await Analyzer.analyzeExpression(expression, {
      variables: options.variables,
      modelProvider: options.modelProvider,
      inputType: options.inputType,
      errorRecovery: options.errorRecovery,
    });
  } catch (error) {
    throw toFHIRPathError(error);
  }
}

export function getVersion(): string {
  return __VERSION__;
}

// Export key types and classes
export { Parser } from './parser';
export { Interpreter } from './interpreter';
export { Analyzer } from './analyzer';
export { parse } from './parser';
export { DiagnosticSeverity } from './types';
export { Registry, registry } from './registry';
export type { 
  ParseResult, 
  Diagnostic, 
  AnalysisResult, 
  ASTNode,
  TypeInfo,
  TypeName,
  ModelProvider as ModelTypeProvider,
  OperatorDefinition,
  FunctionDefinition,
  EvaluationResult
} from './types';

// Export inspect API
export { inspect } from './inspect';
export type { InspectOptions, InspectResult, ASTMetadata } from './inspect';

// Export error system
export { FHIRPathError, Errors, ErrorCodes } from './errors';
export type { ResolveReference, ResolveReferenceRequest } from './operations/resolve-function';
export type { TraceEvent, TraceSink } from './operations/trace-function';

// Export LSP support - completion provider and cursor nodes
/**
 * Provides context-aware code completions for FHIRPath expressions.
 * @param expression - The FHIRPath expression being edited
 * @param cursorPosition - The cursor position (0-based offset)
 * @param options - Optional configuration including modelProvider and variables
 * @returns Array of completion items with labels, kinds, and documentation
 * 
 * @example
 * ```typescript
 * import { provideCompletions } from 'fhirpath';
 * 
 * const completions = provideCompletions('Patient.', 8);
 * // Returns completions for properties and functions after 'Patient.'
 * ```
 */
export { provideCompletions, CompletionKind } from './completion-provider';
export type { 
  CompletionItem, 
  CompletionOptions
} from './completion-provider';

// Export cursor node types for LSP integration
export { CursorContext, isCursorNode } from './parser/cursor-nodes';
export type {
  CursorNode,
  CursorOperatorNode,
  CursorIdentifierNode,
  CursorArgumentNode,
  CursorIndexNode,
  CursorTypeNode,
  AnyCursorNode
} from './parser/cursor-nodes';
