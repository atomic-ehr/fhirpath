import type { FunctionDefinition, FunctionEvaluator, RuntimeContext } from '../types';
import { box, unbox, isBoxed, type FHIRPathValue } from '../interpreter/boxing';

/**
 * What the host gets when resolve() meets a reference the engine cannot resolve itself
 * (modelled on IHostApplicationServices.resolveReference of the HL7 Java engine).
 */
export interface ResolveReferenceRequest {
  /** Reference.reference, or the uri/canonical/url string itself. */
  reference?: string;
  /** Reference.identifier, when the item is a Reference that has one. */
  identifier?: unknown;
  /** The item resolve() was called on: the Reference element or the string. */
  item: unknown;
  /** %resource and %rootResource of the evaluation. */
  resource: unknown;
  rootResource: unknown;
}

/** Returns the target resource, or undefined/null when it does not resolve. */
export type ResolveReference = (request: ResolveReferenceRequest) => unknown | Promise<unknown>;

type JsonObject = Record<string, unknown>;

function isObject(v: unknown): v is JsonObject {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function rootOf(context: RuntimeContext, name: '%resource' | '%rootResource'): unknown {
  const v = context.variables[name];
  const first = Array.isArray(v) ? v[0] : v;
  return isBoxed(first) ? unbox(first) : first;
}

function findContained(root: unknown, ref: string): unknown {
  if (!isObject(root)) {
    return undefined;
  }
  if (ref === '#') {
    return root;
  }
  const id = ref.substring(1);
  const contained = Array.isArray(root.contained) ? root.contained : [];
  return contained.find((c) => isObject(c) && c.id === id);
}

/** Owner of every object under one root, built once per evaluation (the key is the variable's own array). */
const ownerIndexes = new WeakMap<object, WeakMap<object, unknown>>();

function indexOwners(node: unknown, owner: unknown, index: WeakMap<object, unknown>): void {
  if (Array.isArray(node)) {
    for (const child of node) {
      indexOwners(child, owner, index);
    }
    return;
  }
  if (!isObject(node)) {
    return;
  }
  index.set(node, owner);
  for (const [key, child] of Object.entries(node)) {
    if (key === 'contained' && Array.isArray(child)) {
      // A contained resource has no contained of its own: its "#id" is looked up in the container
      for (const c of child) {
        if (isObject(c)) {
          index.set(c, owner);
          for (const v of Object.values(c)) {
            indexOwners(v, owner, index);
          }
        }
      }
    } else if (isObject(child) && typeof child.resourceType === 'string') {
      indexOwners(child, child, index);
    } else {
      indexOwners(child, owner, index);
    }
  }
}

/**
 * The resource an item lies in: the nearest resource above it that is not itself contained
 * (findContainingResource of the HL7 Java validator). Undefined when the item is not under the root
 * or is not an object (a string has no identity to find).
 */
function containingResource(context: RuntimeContext, name: '%resource' | '%rootResource', item: unknown): unknown {
  const key = context.variables[name];
  if (!isObject(item) || key === null || typeof key !== 'object') {
    return undefined;
  }
  let index = ownerIndexes.get(key);
  if (!index) {
    index = new WeakMap<object, unknown>();
    const root = rootOf(context, name);
    indexOwners(root, root, index);
    ownerIndexes.set(key, index);
  }
  return index.get(item);
}

function findInBundle(root: unknown, ref: string): unknown {
  if (!isObject(root) || root.resourceType !== 'Bundle' || !Array.isArray(root.entry)) {
    return undefined;
  }
  const entries = root.entry.filter(isObject);
  const byUrl = entries.filter((e) => e.fullUrl === ref && isObject(e.resource));
  if (byUrl.length === 1) {
    return byUrl[0]!.resource;
  }
  const m = /^([A-Z][A-Za-z]+)\/([A-Za-z0-9\-.]{1,64})$/.exec(ref);
  if (!m) {
    return undefined;
  }
  const [, type, id] = m;
  const hits = entries.filter((e) => {
    const r = e.resource;
    return isObject(r) && r.resourceType === type && r.id === id;
  });
  return hits.length === 1 ? hits[0]!.resource : undefined;
}

async function boxResource(value: unknown, context: RuntimeContext): Promise<FHIRPathValue> {
  if (context.modelProvider && isObject(value) && typeof value.resourceType === 'string') {
    const ti = await context.modelProvider.getType(value.resourceType);
    if (ti) {
      return box(value, { ...ti, singleton: true });
    }
  }
  // Without type information `is`/`ofType` fall back to resourceType.
  return box(value);
}

export const evaluate: FunctionEvaluator = async (input, context) => {
  const result: FHIRPathValue[] = [];
  const resource = rootOf(context, '%resource');
  const rootResource = rootOf(context, '%rootResource');

  for (const boxed of input) {
    const item = isBoxed(boxed) ? unbox(boxed) : boxed;
    let reference: string | undefined;
    let identifier: unknown;
    if (typeof item === 'string') {
      reference = item;
    } else if (isObject(item)) {
      if (typeof item.reference === 'string') {
        reference = item.reference;
      }
      identifier = item.identifier;
    }
    if (reference === undefined && identifier === undefined) {
      continue;
    }

    let target: unknown;
    if (reference !== undefined && reference.startsWith('#')) {
      // "#id" points into the resource the reference is written in (an entry of a Bundle, not the Bundle)
      const owner = containingResource(context, '%rootResource', item) ??
        containingResource(context, '%resource', item) ??
        rootResource;
      target = findContained(owner, reference);
    } else if (reference !== undefined) {
      target = findInBundle(rootResource, reference);
    }
    if (target === undefined && context.resolveReference) {
      try {
        target = await context.resolveReference({ reference, identifier, item, resource, rootResource });
      } catch {
        // As in the HL7 Java engine: a host failure means the item does not resolve.
        target = undefined;
      }
    }
    if (isObject(target)) {
      result.push(await boxResource(target, context));
    }
  }
  return { value: result, context };
};

export const resolveFunction: FunctionDefinition & { evaluate: FunctionEvaluator } = {
  name: 'resolve',
  category: ['FHIR', 'navigation'],
  // Keeps the analyzer's result type (a resource) even for an input it sees as empty.
  doesNotPropagateEmpty: true,
  description:
    'For each Reference or uri/canonical/url string, locates the target resource and adds it to the result; ' +
    'items that do not resolve are ignored. Resolves "#id" in the contained of the resource the reference is ' +
    'written in and Bundle entries itself, anything else through the resolveReference option of evaluate().',
  examples: ['Patient.managingOrganization.resolve().contact', 'Observation.subject.where(resolve() is Patient)'],
  signatures: [
    {
      name: 'resolve',
      input: { type: 'Any', singleton: false },
      parameters: [],
      // A resource of a type known only at run time.
      result: { type: 'Any', singleton: false, namespace: 'FHIR', name: 'Resource' },
    },
  ],
  evaluate,
};
