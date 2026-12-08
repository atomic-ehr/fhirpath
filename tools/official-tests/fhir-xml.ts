// FHIR XML -> FHIR JSON, driven by the StructureDefinition snapshots of a core package.
// Used by tools/official-tests.ts to feed the official test inputs to the engine.
// Every place where the JSON cannot say what the XML says is reported in `issues`.
import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
import { existsSync, readdirSync, readFileSync } from 'fs';
import { homedir } from 'os';
import { join } from 'path';

const FHIR_NS = 'http://hl7.org/fhir';
const XHTML_NS = 'http://www.w3.org/1999/xhtml';
const SYSTEM_PREFIX = 'http://hl7.org/fhirpath/System.';

interface ElementDef {
  path: string;
  max?: string;
  type?: Array<{ code: string }>;
  contentReference?: string;
}

interface StructureDef {
  type: string;
  kind: string;
  elements: Map<string, ElementDef>;
  hasChildren: Set<string>;
}

export interface ConversionIssue {
  path: string;
  kind: 'unknown-element' | 'unknown-attribute' | 'decimal-not-representable' | 'decimal-lexical-form-lost' |
    'integer64-as-string' | 'unexpected-text' | 'unknown-resource-type';
  detail: string;
}

export interface ConversionResult {
  json: Record<string, unknown>;
  issues: ConversionIssue[];
}

const INTEGER_TYPES = new Set(['integer', 'positiveInt', 'unsignedInt']);

/** Finds the unpacked core package: the engine's canonical-manager cache first, then ~/.fhir/packages. */
export function findPackageDir(name: string, version: string, cacheDirs: string[] = []): string {
  const candidates = [
    ...cacheDirs.map((d) => join(d, 'node_modules', name)),
    ...cacheDirs.map((d) => join(d, 'node_modules', name, 'package')),
    join(homedir(), '.fhir', 'packages', `${name}#${version}`, 'package'),
  ];
  for (const c of candidates) {
    if (existsSync(join(c, 'StructureDefinition-Element.json'))) {
      return c;
    }
  }
  throw new Error(`package ${name}#${version} not found in: ${candidates.join(', ')}`);
}

export class FhirXmlConverter {
  private readonly sds = new Map<string, StructureDef>();
  private issues: ConversionIssue[] = [];

  constructor(packageDir: string) {
    for (const f of readdirSync(packageDir)) {
      if (!f.startsWith('StructureDefinition-') || !f.endsWith('.json')) {
        continue;
      }
      const sd = JSON.parse(readFileSync(join(packageDir, f), 'utf-8'));
      if (sd.derivation !== 'specialization' && sd.kind !== 'logical') {
        continue;
      }
      if (!sd.snapshot?.element || !String(sd.url).startsWith('http://hl7.org/fhir/StructureDefinition/')) {
        continue;
      }
      const elements = new Map<string, ElementDef>();
      const hasChildren = new Set<string>();
      for (const e of sd.snapshot.element as ElementDef[]) {
        elements.set(e.path, e);
        const dot = e.path.lastIndexOf('.');
        if (dot > 0) {
          hasChildren.add(e.path.slice(0, dot));
        }
      }
      this.sds.set(sd.type, { type: sd.type, kind: sd.kind, elements, hasChildren });
    }
  }

  convert(xml: string): ConversionResult {
    this.issues = [];
    const doc = new DOMParser().parseFromString(xml, 'text/xml');
    const root = doc.documentElement;
    if (!root || root.namespaceURI !== FHIR_NS) {
      throw new Error(`not a FHIR XML document (root namespace ${root?.namespaceURI})`);
    }
    const json = this.convertResource(root, root.localName!);
    return { json, issues: this.issues };
  }

  private issue(path: string, kind: ConversionIssue['kind'], detail: string): void {
    this.issues.push({ path, kind, detail });
  }

  private convertResource(el: Element, at: string): Record<string, unknown> {
    const type = el.localName!;
    const sd = this.sds.get(type);
    const out: Record<string, unknown> = { resourceType: type };
    if (!sd || sd.kind !== 'resource') {
      this.issue(at, 'unknown-resource-type', type);
      return out;
    }
    this.convertChildren(el, sd, type, out, at);
    return out;
  }

  /** Resolves the definition of child `name` of `path` in `sd`, including choice elements. */
  private resolveChild(sd: StructureDef, path: string, name: string): { def: ElementDef; typeCode?: string } | undefined {
    const direct = sd.elements.get(`${path}.${name}`);
    if (direct) {
      return { def: direct };
    }
    for (const [p, def] of sd.elements) {
      if (!p.startsWith(`${path}.`) || !p.endsWith('[x]')) {
        continue;
      }
      const base = p.slice(path.length + 1, -3);
      if (base.includes('.') || !name.startsWith(base)) {
        continue;
      }
      const suffix = name.slice(base.length);
      const t = def.type?.find((t) => t.code.charAt(0).toUpperCase() + t.code.slice(1) === suffix);
      if (t) {
        return { def, typeCode: t.code };
      }
    }
    return undefined;
  }

  private convertChildren(el: Element, sd: StructureDef, path: string, out: Record<string, unknown>, at: string): void {
    // Attributes: Element.id, Extension.url (xmlAttr representation).
    for (let i = 0; i < el.attributes.length; i++) {
      const a = el.attributes.item(i)!;
      if (a.name === 'xmlns' || a.name.startsWith('xmlns:') || a.name.startsWith('xsi:') || a.name === 'value') {
        continue;
      }
      const r = this.resolveChild(sd, path, a.name);
      if (!r) {
        this.issue(`${at}@${a.name}`, 'unknown-attribute', a.value);
        continue;
      }
      out[a.name] = a.value;
    }

    // Group repeated children by JSON name, keep the XML order.
    const values = new Map<string, unknown[]>();
    const primitiveMeta = new Map<string, Array<Record<string, unknown> | null>>();
    const isArray = new Map<string, boolean>();
    const counters = new Map<string, number>();

    for (let n = el.firstChild; n; n = n.nextSibling) {
      if (n.nodeType === 3 && n.nodeValue!.trim() !== '') {
        this.issue(at, 'unexpected-text', n.nodeValue!.trim().slice(0, 40));
      }
      if (n.nodeType !== 1) {
        continue;
      }
      const child = n as Element;
      const name = child.localName!;
      const idx = counters.get(name) ?? 0;
      counters.set(name, idx + 1);
      const childAt = `${at}.${name}[${idx}]`;

      const r = this.resolveChild(sd, path, name);
      if (!r) {
        this.issue(childAt, 'unknown-element', name);
        continue;
      }
      let def = r.def;
      let defSd = sd;
      let defPath = def.path;
      if (def.contentReference) {
        defPath = def.contentReference.slice(def.contentReference.indexOf('#') + 1);
        const refDef = sd.elements.get(defPath);
        if (!refDef) {
          this.issue(childAt, 'unknown-element', `contentReference ${def.contentReference}`);
          continue;
        }
        defSd = sd;
        def = { ...refDef, max: r.def.max };
      }
      const typeCode = r.typeCode ?? def.type?.[0]?.code;
      isArray.set(name, def.max !== '1' && def.max !== '0');

      let value: unknown;
      let meta: Record<string, unknown> | null = null;
      const primitive = this.primitiveKind(typeCode);
      if (typeCode === 'xhtml') {
        value = new XMLSerializer().serializeToString(child);
      } else if (primitive) {
        const v = child.getAttribute('value');
        value = v === null || !child.hasAttribute('value') ? null : this.primitiveValue(v, typeCode!, childAt);
        const primSd = this.sds.get(typeCode!);
        const m: Record<string, unknown> = {};
        if (primSd) {
          this.convertChildren(child, primSd, typeCode!, m, childAt);
        } else if (firstElement(child) || child.hasAttribute('id')) {
          this.issue(childAt, 'unknown-element', `children of ${typeCode}`);
        }
        meta = Object.keys(m).length > 0 ? m : null;
      } else if (typeCode === 'Resource' || typeCode === 'DomainResource') {
        const inner = firstElement(child);
        value = inner ? this.convertResource(inner, `${childAt}.${inner.localName}`) : {};
      } else if (!r.typeCode && defSd.hasChildren.has(defPath) && (!typeCode || typeCode === 'BackboneElement' || typeCode === 'Element')) {
        const o: Record<string, unknown> = {};
        this.convertChildren(child, defSd, defPath, o, childAt);
        value = o;
      } else {
        const typeSd = typeCode ? this.sds.get(typeCode) : undefined;
        if (!typeSd) {
          this.issue(childAt, 'unknown-element', `type ${typeCode}`);
          continue;
        }
        const o: Record<string, unknown> = {};
        this.convertChildren(child, typeSd, typeCode!, o, childAt);
        value = o;
      }

      if (!values.has(name)) {
        values.set(name, []);
        primitiveMeta.set(name, []);
      }
      values.get(name)!.push(value);
      primitiveMeta.get(name)!.push(meta);
    }

    for (const [name, vs] of values) {
      const metas = primitiveMeta.get(name)!;
      const hasMeta = metas.some((m) => m !== null);
      const hasValue = vs.some((v) => v !== null);
      if (isArray.get(name)) {
        if (hasValue) {
          out[name] = vs;
        }
        if (hasMeta) {
          out[`_${name}`] = metas;
        }
      } else {
        if (vs.length > 1) {
          this.issue(`${at}.${name}`, 'unknown-element', `max=1 but ${vs.length} occurrences`);
        }
        if (vs[0] !== null) {
          out[name] = vs[0];
        }
        if (metas[0]) {
          out[`_${name}`] = metas[0];
        }
      }
    }
  }

  private primitiveKind(code: string | undefined): boolean {
    if (!code) {
      return false;
    }
    if (code.startsWith(SYSTEM_PREFIX)) {
      return true;
    }
    return this.sds.get(code)?.kind === 'primitive-type';
  }

  private primitiveValue(text: string, code: string, at: string): unknown {
    if (code === 'boolean') {
      return text === 'true';
    }
    if (INTEGER_TYPES.has(code)) {
      return Number(text);
    }
    if (code === 'integer64') {
      this.issue(at, 'integer64-as-string', text);
      return text;
    }
    if (code === 'decimal') {
      const n = Number(text);
      if (!Number.isFinite(n) || (n === 0 && /[1-9]/.test(text.split(/e/i)[0]!))) {
        this.issue(at, 'decimal-not-representable', `${text} -> ${n}`);
      } else if (String(n) !== text) {
        this.issue(at, 'decimal-lexical-form-lost', `${text} -> ${n}`);
      }
      return n;
    }
    return text;
  }
}

/** xmldom 0.8 has no firstElementChild. */
function firstElement(el: Element): Element | null {
  for (let n = el.firstChild; n; n = n.nextSibling) {
    if (n.nodeType === 1) {
      return n as Element;
    }
  }
  return null;
}

/** Scans JSON text for decimal lexemes that JSON.parse cannot keep (same loss as the XML path). */
export function jsonDecimalIssues(text: string): ConversionIssue[] {
  const issues: ConversionIssue[] = [];
  const re = /"([^"]+)"\s*:\s*(-?\d+(?:\.\d+)?(?:[eE][-+]?\d+)?)(?=\s*[,}\]])/g;
  for (const m of text.matchAll(re)) {
    const lex = m[2]!;
    const n = Number(lex);
    if (!Number.isFinite(n) || (n === 0 && /[1-9]/.test(lex.split(/e/i)[0]!))) {
      issues.push({ path: m[1]!, kind: 'decimal-not-representable', detail: `${lex} -> ${n}` });
    } else if (String(n) !== lex) {
      issues.push({ path: m[1]!, kind: 'decimal-lexical-form-lost', detail: `${lex} -> ${n}` });
    }
  }
  return issues;
}

export { XHTML_NS };
