#!/usr/bin/env bun
// Rebuild spec/sections-meta/.index.json from the meta files, in document order.
// scripts/build-spec-sections.ts already writes the index; run this one after editing a meta file by hand.

import { readdirSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';

interface SectionMetadata {
  title: string;
  file: string;
  keywords: string[];
}

const metaDir = join(import.meta.dir, '..', 'spec', 'sections-meta');
const indexFile = join(metaDir, '.index.json');

function sectionNumber(file: string): number[] {
  return (file.match(/^§([\d.]+)-/)?.[1] ?? '').split('.').map(Number);
}

function byNumber(a: SectionMetadata, b: SectionMetadata): number {
  const x = sectionNumber(a.file);
  const y = sectionNumber(b.file);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? -1) - (y[i] ?? -1);
    if (d !== 0) {
      return d;
    }
  }
  return 0;
}

const index = readdirSync(metaDir)
  .filter((f) => f.startsWith('§') && f.endsWith('.json'))
  .map((f) => JSON.parse(readFileSync(join(metaDir, f), 'utf-8')) as SectionMetadata)
  .sort(byNumber);
writeFileSync(indexFile, `${JSON.stringify(index, null, 2)}\n`);
console.log(`Index created with ${index.length} entries: ${indexFile}`);
