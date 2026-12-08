#!/usr/bin/env bun
// Plain keyword extraction for spec sections: word frequency with title and domain boosts, no API calls.
// Used by scripts/build-spec-sections.ts for sections that have no keywords yet.
//
//   bun scripts/extract-keywords.ts <section.md>...   print the keywords it would pick, write nothing

import { readFileSync } from 'fs';
import { basename } from 'path';

// Common stop words to filter out
export const stopWords = new Set([
  'the', 'a', 'an', 'and', 'or', 'but', 'in', 'on', 'at', 'to', 'for',
  'of', 'with', 'by', 'from', 'is', 'are', 'was', 'were', 'been', 'be',
  'have', 'has', 'had', 'do', 'does', 'did', 'will', 'would', 'could',
  'should', 'may', 'might', 'must', 'can', 'this', 'that', 'these',
  'those', 'it', 'its', 'as', 'if', 'when', 'where', 'which', 'what',
  'how', 'why', 'all', 'some', 'any', 'each', 'every', 'either', 'neither',
  'such', 'only', 'just', 'also', 'very', 'too', 'so', 'than', 'then',
  'there', 'here', 'not', 'no', 'yes', 'into', 'onto', 'upon', 'over',
  'under', 'above', 'below', 'between', 'among', 'through', 'during',
  'before', 'after', 'since', 'until', 'while', 'about', 'against',
  'across', 'along', 'around', 'behind', 'beside', 'besides', 'beyond',
  'within', 'without', 'because', 'although', 'though', 'unless',
  'whereas', 'whether', 'however', 'therefore', 'otherwise', 'thus',
  'hence', 'furthermore', 'moreover', 'nevertheless', 'nonetheless',
  'meanwhile', 'instead', 'indeed', 'perhaps', 'maybe', 'probably',
  'certainly', 'definitely', 'really', 'actually', 'basically',
  'essentially', 'generally', 'usually', 'typically', 'often',
  'sometimes', 'rarely', 'never', 'always', 'already', 'still',
  'yet', 'even', 'much', 'many', 'few', 'several', 'various',
  'other', 'another', 'same', 'different', 'similar', 'certain',
  'particular', 'specific', 'general', 'common', 'special',
  'note', 'example', 'see', 'section', 'following', 'used',
  'using', 'use', 'called', 'named', 'known', 'defined'
]);

// FHIRPath and healthcare domain-specific important terms
export const domainTerms = new Set([
  'fhirpath', 'fhir', 'expression', 'function', 'operator', 'collection',
  'resource', 'element', 'type', 'value', 'boolean', 'integer', 'decimal',
  'string', 'datetime', 'date', 'time', 'quantity', 'code', 'reference',
  'identifier', 'period', 'range', 'ratio', 'annotation', 'attachment',
  'extension', 'narrative', 'metadata', 'profile', 'binding', 'constraint',
  'cardinality', 'slice', 'discriminator', 'invariant', 'validation',
  'conformance', 'implementation', 'specification', 'standard', 'hl7',
  'patient', 'practitioner', 'organization', 'encounter', 'observation',
  'condition', 'procedure', 'medication', 'immunization', 'allergy',
  'diagnostic', 'laboratory', 'vital', 'clinical', 'medical', 'healthcare',
  'terminology', 'coding', 'system', 'display', 'valueset', 'codesystem',
  'bundle', 'transaction', 'history', 'search', 'parameter', 'modifier',
  'chain', 'include', 'revinclude', 'operation', 'interaction', 'capability',
  'rest', 'messaging', 'document', 'subscription', 'security', 'privacy',
  'audit', 'provenance', 'signature', 'consent', 'policy', 'permission',
  'where', 'select', 'exists', 'all', 'any', 'contains', 'matches',
  'startswith', 'endswith', 'substring', 'replace', 'trim', 'upper',
  'lower', 'indexof', 'length', 'split', 'join', 'first', 'last',
  'tail', 'skip', 'take', 'union', 'distinct', 'intersect', 'exclude',
  'combine', 'flatten', 'empty', 'count', 'aggregate', 'sum', 'min',
  'max', 'avg', 'single', 'oftype', 'is', 'as', 'cast', 'children',
  'descendants', 'trace', 'today', 'now', 'resolve', 'extension',
  'arithmetic', 'comparison', 'logical', 'equality', 'membership',
  'navigation', 'filtering', 'projection', 'subsetting', 'combining',
  'conversion', 'polymorphic', 'invocation', 'precedence', 'associativity',
  'syntax', 'grammar', 'literal', 'identifier', 'path', 'expression',
  'unary', 'binary', 'ternary', 'operand', 'result', 'evaluation',
  'context', 'scope', 'binding', 'resolution', 'propagation', 'null',
  'undefined', 'error', 'exception', 'handling', 'semantics', 'behavior'
]);


// Words too generic to tell one section from another.
const genericWords = new Set(['fhirpath', 'expression', 'function', 'functions', 'returns', 'return', 'input', 'output', 'items', 'item', 'true', 'false', 'empty', 'result', 'collection', 'type']);

/** Name of the function or operator a heading documents: "where(criteria …) : collection" -> "where". */
export function subjectOf(title: string): string[] {
  const fn = title.match(/^([A-Za-z][A-Za-z0-9]*)\s*\(/);
  if (fn) {
    return [fn[1]!.toLowerCase()];
  }
  const op = title.match(/^(\S+)\s+\(([^)]+)\)/);
  if (op) {
    return [op[1]!.toLowerCase(), ...op[2]!.toLowerCase().split(/\s+/).filter((w) => w.length > 2 && !stopWords.has(w))];
  }
  return [];
}

export function extractKeywords(content: string, title: string): string[] {
  const clean = content
    .replace(/^#{1,6}\s.*$/m, '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]+`/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/^\{:.*\}\s*$/gm, ' ')
    .replace(/§[a-z0-9-]+:/gi, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/&[a-z]+;/g, ' ')
    .replace(/[^A-Za-z\s-]/g, ' ')
    .toLowerCase();
  const freq = new Map<string, number>();
  for (const w of clean.match(/\b[a-z][a-z-]*[a-z]\b/g) ?? []) {
    if (w.length > 2 && !stopWords.has(w) && !genericWords.has(w)) {
      freq.set(w, (freq.get(w) ?? 0) + (domainTerms.has(w) ? 3 : 1));
    }
  }
  const titleWords = title.toLowerCase().replace(/\([^)]*\)\s*(:.*)?$/, ' ').replace(/[^a-z\s-]/g, ' ').split(/\s+/)
    .filter((w) => w.length > 2 && !stopWords.has(w) && !genericWords.has(w));
  for (const w of titleWords) {
    freq.set(w, (freq.get(w) ?? 0) + 10);
  }
  const ranked = [...freq.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([w]) => w);
  const keywords: string[] = [];
  for (const w of [...subjectOf(title), ...ranked, 'fhirpath', 'expression', 'function']) {
    if (!keywords.includes(w)) {
      keywords.push(w);
    }
    if (keywords.length === 3) {
      break;
    }
  }
  return keywords;
}

if (import.meta.main) {
  for (const file of process.argv.slice(2)) {
    const content = readFileSync(file, 'utf-8');
    const title = content.match(/^#{1,6}\s+(.+)$/m)?.[1]?.trim() ?? basename(file);
    console.log(`${basename(file)}: ${extractKeywords(content, title).join(', ')}`);
  }
}
