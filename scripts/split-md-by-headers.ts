#!/usr/bin/env bun
// Cut a Markdown specification into one file per heading.
//
//   bun scripts/split-md-by-headers.ts [input.md] [output-dir]
//
// Defaults: refs/fhirpath-spec/index.md -> spec/sections.
// Files are named "§<numbers>-<kebab title>.md". Every "§*.md" already in the output directory is
// removed first, so a section that no longer exists in the input does not linger.
// The sections are cut verbatim: concatenating them in document order gives back the input from its
// first heading on (only the front matter before it is dropped).

import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, rmSync } from 'fs';
import { join } from 'path';

export interface HeaderInfo {
  level: number;
  /** heading text as written in the Markdown */
  raw: string;
  /** heading text without HTML anchors, entities and inline markup */
  title: string;
  lineNumber: number;
  levelNumbers: number[];
  file: string;
}

const entities: Record<string, string> = {
  '&gt;': '>',
  '&lt;': '<',
  '&amp;': '&',
  '&quot;': '"',
  '&#39;': '\'',
  '&nbsp;': ' ',
};

/** Plain title of a heading: kramdown anchors, attribute lists, entities and emphasis markers removed. */
export function cleanTitle(raw: string): string {
  return raw
    .replace(/<a\s+name="[^"]*"\s*>\s*<\/a>/gi, '')
    .replace(/<\/?[a-z][^>]*>/gi, '')
    .replace(/\s*\{:?\s*[#.][^}]*\}\s*$/, '')
    .replace(/&(gt|lt|amp|quot|#39|nbsp);/g, (m) => entities[m] ?? m)
    .replace(/`/g, '')
    .replace(/(^|[\s(])_([^_]+)_(?=$|[\s),])/g, '$1$2')
    .replace(/\s+/g, ' ')
    .trim();
}

export function kebabCase(str: string): string {
  return str
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

const fenceRe = /^ {0,3}(`{3,}|~{3,})/;

/** Headings outside fenced code blocks, numbered by position ("1.4.5"). */
export function parseHeaders(content: string): HeaderInfo[] {
  const lines = content.split('\n');
  const headers: HeaderInfo[] = [];
  const counters = [0, 0, 0, 0, 0, 0];
  let fence: string | null = null;

  lines.forEach((line, index) => {
    const f = line.match(fenceRe);
    if (f) {
      const marker = f[1]!;
      if (fence === null) {
        fence = marker;
      } else if (marker[0] === fence[0] && marker.length >= fence.length && line.trim() === marker) {
        fence = null;
      }
      return;
    }
    if (fence !== null) {
      return;
    }
    const m = line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (!m) {
      return;
    }
    const level = m[1]!.length;
    counters[level - 1] = (counters[level - 1] ?? 0) + 1;
    for (let i = level; i < counters.length; i++) {
      counters[i] = 0;
    }
    const levelNumbers = counters.slice(0, level).filter((n) => n > 0);
    const raw = m[2]!;
    const title = cleanTitle(raw);
    headers.push({
      level,
      raw,
      title,
      lineNumber: index,
      levelNumbers,
      file: `§${levelNumbers.join('.')}-${kebabCase(title)}.md`,
    });
  });
  if (fence !== null) {
    throw new Error(`unclosed code fence (${fence}) at the end of the input`);
  }
  return headers;
}

/** Sections in document order: header and the lines it owns. */
export function splitSections(content: string): Array<{ header: HeaderInfo; text: string }> {
  const lines = content.split('\n');
  const headers = parseHeaders(content);
  // A bare '<a name="…"></a>' line right above a heading is that heading's anchor: it moves down with it.
  const starts = headers.map((h) => {
    let s = h.lineNumber;
    while (s > 0 && /^<a\s+name="[^"]*"\s*>\s*<\/a>\s*$/i.test(lines[s - 1] ?? '')) {
      s--;
    }
    return s;
  });
  const hasFinalNewline = content.endsWith('\n');
  return headers.map((header, i) => {
    const end = i + 1 < headers.length ? starts[i + 1]! : (hasFinalNewline ? lines.length - 1 : lines.length);
    const body = lines.slice(starts[i], end).join('\n');
    const last = i + 1 === headers.length;
    return { header, text: last && !hasFinalNewline ? body : `${body}\n` };
  });
}

export function splitMarkdown(inputPath: string, outputDir: string): HeaderInfo[] {
  const content = readFileSync(inputPath, 'utf-8');
  const sections = splitSections(content);
  if (sections.length === 0) {
    throw new Error(`no headings found in ${inputPath}`);
  }
  const names = new Set<string>();
  for (const { header } of sections) {
    if (names.has(header.file)) {
      throw new Error(`two sections would be written to ${header.file}`);
    }
    names.add(header.file);
  }

  mkdirSync(outputDir, { recursive: true });
  let removed = 0;
  for (const f of readdirSync(outputDir)) {
    if (f.startsWith('§') && f.endsWith('.md')) {
      rmSync(join(outputDir, f));
      removed++;
    }
  }
  for (const { header, text } of sections) {
    writeFileSync(join(outputDir, header.file), text);
  }
  console.log(`Split ${sections.length} sections from ${inputPath} into ${outputDir} (replaced ${removed} old files)`);
  return sections.map((s) => s.header);
}

if (import.meta.main) {
  const root = join(import.meta.dir, '..');
  const inputFile = process.argv[2] ?? join(root, 'refs', 'fhirpath-spec', 'index.md');
  const outputDirectory = process.argv[3] ?? join(root, 'spec', 'sections');
  if (!existsSync(inputFile)) {
    console.error(`Input file not found: ${inputFile}`);
    process.exit(1);
  }
  splitMarkdown(inputFile, outputDirectory);
}
