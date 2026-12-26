/**
 * Parser for pyproject.toml files
 */

import { parse as parseToml } from 'smol-toml';
import type { Pattern } from '../core/types.js';
import { PatternType } from '../core/types.js';
import type { Parser } from '../plugin/types.js';
import { isGlobPattern } from '../validator/glob.js';

type TomlValue = Record<string, unknown>;

/** Whitespace between tokens; also covers a leading BOM, which smol-toml accepts */
const WHITESPACE = /\s+/y;

/** A comment, from its `#` to the end of the line */
const COMMENT = /#[^\n]*/y;

/** A bare value (number, boolean or date), which ends at a delimiter, a comment or a newline */
const BARE_VALUE = /[^\]},#\n\r]*/y;

/**
 * Known path/pattern fields in pyproject.toml. pytest `python_classes`/`python_functions`
 * (test names) and coverage `exclude_lines` (source lines) are not paths and are left out.
 */
const PATTERN_FIELDS = [
  // pytest
  'tool.pytest.ini_options.testpaths',
  'tool.pytest.ini_options.python_files',
  'tool.pytest.ini_options.norecursedirs',
  // coverage
  'tool.coverage.run.source',
  'tool.coverage.run.omit',
  'tool.coverage.run.include',
  'tool.coverage.report.omit',
  // mypy
  'tool.mypy.exclude',
  'tool.mypy.files',
  // ruff
  'tool.ruff.exclude',
  'tool.ruff.extend-exclude',
  'tool.ruff.include',
  'tool.ruff.lint.exclude',
  // black
  'tool.black.exclude',
  'tool.black.extend-exclude',
  'tool.black.include',
  // isort
  'tool.isort.skip',
  'tool.isort.skip_glob',
  'tool.isort.src_paths'
];

/** Parse pyproject.toml and extract patterns */
function parsePyproject(_filename: string, content: string): Pattern[] {
  const patterns: Pattern[] = [];

  let toml: TomlValue;
  try {
    toml = parseToml(content) as TomlValue;
  } catch {
    return patterns;
  }

  // smol-toml reports no positions, so locate each value by its own key path in the raw text
  const offsets = findValueOffsets(content);
  const lineStarts = findLineStarts(content);

  for (const fieldPath of PATTERN_FIELDS) {
    const value = getNestedValue(toml, fieldPath);
    if (!value) continue;

    const values = Array.isArray(value) ? value : [value];
    const fieldOffsets = offsets.get(keyOf(fieldPath.split('.')));

    for (const [index, v] of values.entries()) {
      if (typeof v !== 'string') continue;

      const { line, column } = toPosition(lineStarts, fieldOffsets?.[index] ?? 0);

      const type = determinePatternType(v);

      // isort compares skip to every component of a path, without globs
      const anyDepth =
        fieldPath === 'tool.isort.skip' && type === PatternType.PATH && !v.includes('/');
      const moduleName = fieldPath === 'tool.coverage.run.source';

      patterns.push({
        value: v,
        type,
        line,
        column,
        ...(anyDepth && { anyDepth, matchDirectories: true }),
        ...(moduleName && { moduleName })
      });
    }
  }

  return patterns;
}

/** Determine pattern type based on value */
function determinePatternType(value: string): PatternType {
  // Glob patterns
  if (isGlobPattern(value)) {
    return PatternType.GLOB;
  }

  // Default to path
  return PatternType.PATH;
}

/** Get a nested value from an object using dot notation */
function getNestedValue(obj: TomlValue, path: string): unknown {
  const parts = path.split('.');
  let current: unknown = obj;

  for (const part of parts) {
    if (current === null || typeof current !== 'object') {
      return undefined;
    }
    current = (current as Record<string, unknown>)[part];
  }

  return current;
}

/** Map key for a key path; JSON keeps segments containing dots or quotes from colliding */
function keyOf(path: string[]): string {
  return JSON.stringify(path);
}

/**
 * Offset of every located value, keyed by `keyOf` of its path: one offset for a string value
 * (its opening quote), or the offset of every direct element of an array, by index. Only runs
 * on content smol-toml accepted, so it may assume valid TOML.
 */
function findValueOffsets(content: string): Map<string, number[]> {
  const offsets = new Map<string, number[]>();
  let tablePath: string[] = [];
  let i = skipTrivia(content, 0);

  while (i < content.length) {
    if (content[i] === '[') {
      const array = content[i + 1] === '[';
      const open = i + (array ? 2 : 1);
      const close = findHeaderEnd(content, open);
      tablePath = parseKeyPath(content.slice(open, close));
      i = skipTrivia(content, close + (array ? 2 : 1));
      continue;
    }

    const keyEnd = findKeyEnd(content, i);
    const path = [...tablePath, ...parseKeyPath(content.slice(i, keyEnd))];
    i = skipTrivia(content, scanValue(content, keyEnd + 1, path, offsets));
  }

  return offsets;
}

/** Segments of a dotted or quoted key or header name; smol-toml itself unescapes them */
function parseKeyPath(text: string): string[] {
  const segments: string[] = [];
  let current: unknown = parseToml(`${text} = 0`);

  while (current !== null && typeof current === 'object') {
    const [key, value] = Object.entries(current as TomlValue)[0];
    segments.push(key);
    current = value;
  }

  return segments;
}

/** Scan the value starting at `from` (just past its `=` or as an array element) under `path` */
function scanValue(
  content: string,
  from: number,
  path: string[],
  offsets: Map<string, number[]>
): number {
  const i = skipTrivia(content, from);
  const char = content[i];

  if (char === '"' || char === "'") {
    recordOffset(offsets, path, i);
    return skipString(content, i);
  }
  if (char === '[') {
    return scanArray(content, i + 1, path, offsets);
  }
  if (char === '{') {
    return scanInlineTable(content, i + 1, path, offsets);
  }
  return skipBareValue(content, i);
}

/** Scan an array whose first element starts at `from`, recording every element under `path` */
function scanArray(
  content: string,
  from: number,
  path: string[],
  offsets: Map<string, number[]>
): number {
  const elements: number[] = [];
  offsets.set(keyOf(path), elements);
  let i = from;
  let index = 0;

  for (;;) {
    i = skipTrivia(content, i);
    if (content[i] === ']') return i + 1;

    elements.push(i);
    i = scanValue(content, i, [...path, String(index)], offsets);
    index++;

    i = skipTrivia(content, i);
    if (content[i] === ',') {
      i++;
    } else if (content[i] === ']') {
      return i + 1;
    }
  }
}

/** Scan an inline table whose first entry starts at `from`, recording entries under `path` + key */
function scanInlineTable(
  content: string,
  from: number,
  path: string[],
  offsets: Map<string, number[]>
): number {
  let i = from;

  for (;;) {
    i = skipTrivia(content, i);
    if (content[i] === '}') return i + 1;

    const keyEnd = findKeyEnd(content, i);
    const entryPath = [...path, ...parseKeyPath(content.slice(i, keyEnd))];
    i = scanValue(content, keyEnd + 1, entryPath, offsets);

    i = skipTrivia(content, i);
    if (content[i] === ',') {
      i++;
    } else if (content[i] === '}') {
      return i + 1;
    }
  }
}

/** Record the offset of the string value at `path` */
function recordOffset(offsets: Map<string, number[]>, path: string[], offset: number): void {
  offsets.set(keyOf(path), [offset]);
}

/** Index of the first character at or after `from` that is neither whitespace nor a comment */
function skipTrivia(content: string, from: number): number {
  let i = from;

  for (;;) {
    WHITESPACE.lastIndex = i;
    const ws = WHITESPACE.exec(content);
    if (ws) {
      i += ws[0].length;
      continue;
    }

    COMMENT.lastIndex = i;
    const comment = COMMENT.exec(content);
    if (!comment) return i;
    i += comment[0].length;
  }
}

/** Index just past the string starting at `from`, which must be a quote */
function skipString(content: string, from: number): number {
  const quote = content[from];
  const triple = content[from + 1] === quote && content[from + 2] === quote;
  const basic = quote === '"';
  let i = triple ? from + 3 : from + 1;

  while (i < content.length) {
    if (basic && content[i] === '\\') {
      i += 2;
    } else if (content[i] === quote) {
      if (!triple) return i + 1;

      let run = 1;
      while (content[i + run] === quote) run++;
      // a closing run of 3-5 quotes: up to two of them belong to the text
      if (run >= 3) return i + run;
      i += run;
    } else {
      i++;
    }
  }

  return content.length;
}

/** Index just past a bare value (number, boolean or date) starting at `from` */
function skipBareValue(content: string, from: number): number {
  BARE_VALUE.lastIndex = from;
  const match = BARE_VALUE.exec(content);
  return match ? from + match[0].length : from;
}

/** Index of the `=` that ends the key starting at `from`, stepping over quoted names */
function findKeyEnd(content: string, from: number): number {
  let i = from;

  while (i < content.length) {
    const char = content[i];
    if (char === '"' || char === "'") {
      i = skipString(content, i);
    } else if (char === '=') {
      return i;
    } else {
      i++;
    }
  }

  return content.length;
}

/** Index of the `]` that closes the table header starting at `from`, stepping over quoted names */
function findHeaderEnd(content: string, from: number): number {
  let i = from;

  while (i < content.length) {
    const char = content[i];
    if (char === '"' || char === "'") {
      i = skipString(content, i);
    } else if (char === ']') {
      return i;
    } else {
      i++;
    }
  }

  return content.length;
}

/** Offset of every line's first character: index i is line i + 1 */
function findLineStarts(content: string): number[] {
  const starts = [0];

  for (let i = content.indexOf('\n'); i !== -1; i = content.indexOf('\n', i + 1)) {
    starts.push(i + 1);
  }

  return starts;
}

/** 1-based line and column of an offset; lineStarts is findLineStarts(content) */
function toPosition(lineStarts: number[], offset: number): { line: number; column: number } {
  let low = 0;
  let high = lineStarts.length - 1;

  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (lineStarts[mid] <= offset) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }

  return { line: low + 1, column: offset - lineStarts[low] + 1 };
}

/** pyproject.toml parser */
export const pyprojectParser: Parser = {
  name: 'pyproject',
  filePatterns: ['pyproject.toml', '**/pyproject.toml'],
  parse: parsePyproject
};
