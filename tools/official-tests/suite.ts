// Reads an official FHIRPath test suite file (refs/fhirpath-tests/<v>/tests-fhir-<v>.xml) as testSchema.xsd defines it.
import { DOMParser } from '@xmldom/xmldom';

export interface SuiteOutput {
  type: string | null;
  text: string;
}

export interface SuiteTest {
  /** Position in the file, 0-based, over every <test> outside comments. */
  index: number;
  group: string;
  name: string;
  /** name, or name#2, name#3 for a repeated name. */
  id: string;
  description: string | null;
  expression: string;
  invalid: string | null;
  outputs: SuiteOutput[];
  mode: string | null;
  /** The group's mode; a test's own mode overrides it, but a 'custom' group stays custom. */
  groupMode: string | null;
  inputfile: string | null;
  predicate: boolean | null;
  ordered: boolean | null;
  context: string | null;
  contextType: string | null;
  skipStaticCheck: boolean;
  version: string | null;
  /** Inside the <hacker> wrapper: run only with a hard time limit. */
  hacker: boolean;
  notes: string | null;
}

function bool(v: string | null): boolean | null {
  if (v === null || v === '') {
    return null;
  }
  return v === 'true';
}

export function readSuite(xml: string): SuiteTest[] {
  const doc = new DOMParser().parseFromString(xml, 'text/xml');
  const tests: SuiteTest[] = [];
  const seen = new Map<string, number>();
  const all = doc.getElementsByTagName('test');
  for (let i = 0; i < all.length; i++) {
    const t = all.item(i)!;
    const g = t.parentNode as Element;
    if (g.localName !== 'group') {
      throw new Error(`test outside a group at index ${i}`);
    }
    const hacker = (g.parentNode as Element | null)?.localName === 'hacker';
    const exprEl = t.getElementsByTagName('expression').item(0);
    if (!exprEl) {
      throw new Error(`test ${t.getAttribute('name')} has no expression`);
    }
    const outputs: SuiteOutput[] = [];
    const outs = t.getElementsByTagName('output');
    for (let j = 0; j < outs.length; j++) {
      const o = outs.item(j)!;
      outputs.push({ type: o.getAttribute('type') || null, text: o.textContent ?? '' });
    }
    const name = t.getAttribute('name') ?? `(unnamed #${i})`;
    const n = (seen.get(name) ?? 0) + 1;
    seen.set(name, n);
    const notesEl = Array.from({ length: t.childNodes.length }, (_, k) => t.childNodes.item(k))
      .find((c) => (c as Element).localName === 'notes');
    tests.push({
      index: i,
      group: g.getAttribute('name') ?? '',
      name,
      id: n === 1 ? name : `${name}#${n}`,
      description: t.getAttribute('description') || null,
      expression: (exprEl.textContent ?? '').trim(),
      invalid: exprEl.getAttribute('invalid') || null,
      outputs,
      mode: t.getAttribute('mode') || g.getAttribute('mode') || null,
      groupMode: g.getAttribute('mode') || null,
      inputfile: t.getAttribute('inputfile') || null,
      predicate: bool(t.getAttribute('predicate')),
      ordered: bool(t.getAttribute('ordered')),
      context: t.getAttribute('context') || null,
      contextType: t.getAttribute('contextType') || null,
      skipStaticCheck: t.getAttribute('skipStaticCheck') === 'true',
      version: t.getAttribute('version') || g.getAttribute('version') || null,
      hacker,
      notes: notesEl ? (notesEl.textContent ?? '').trim() : null,
    });
  }
  return tests;
}
