// Loads the input resources of a suite: JSON as is, FHIR XML through the converter.
import { existsSync, readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { FhirXmlConverter, findPackageDir, jsonDecimalIssues } from './fhir-xml';
import type { ConversionIssue } from './fhir-xml';
import { MODEL_PACKAGES } from './engine';

export interface LoadedInput {
  file: string;
  json?: Record<string, unknown>;
  /** Why the file could not be loaded at all. */
  error?: string;
  /** What the JSON form loses compared with the file. */
  issues: ConversionIssue[];
}

export function loadInputs(dir: string, version: 'r4' | 'r5'): Map<string, LoadedInput> {
  const p = MODEL_PACKAGES[version];
  const converter = new FhirXmlConverter(findPackageDir(p.name, p.version, [p.cacheDir]));
  const out = new Map<string, LoadedInput>();
  if (!existsSync(dir)) {
    return out;
  }
  for (const file of readdirSync(dir).sort()) {
    const text = readFileSync(join(dir, file), 'utf-8');
    if (file.endsWith('.json')) {
      out.set(file, { file, json: JSON.parse(text), issues: jsonDecimalIssues(text) });
    } else if (file.endsWith('.xml')) {
      try {
        const r = converter.convert(text);
        out.set(file, { file, json: r.json, issues: r.issues });
      } catch (e) {
        out.set(file, { file, error: e instanceof Error ? e.message : String(e), issues: [] });
      }
    }
  }
  return out;
}
