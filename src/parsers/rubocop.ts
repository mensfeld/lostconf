/**
 * Parser for .rubocop.yml files
 */

import { parse as parseYaml } from 'yaml';
import type { ScalarTag } from 'yaml';
import type { Pattern } from '../core/types.js';
import { PatternType } from '../core/types.js';
import type { Parser } from '../plugin/types.js';
import { isGlobPattern } from '../validator/glob.js';
import { isValidRegex } from '../validator/regex.js';

/** A RuboCop `!ruby/regexp /source/flags` value */
class RubyRegexp {
  constructor(readonly raw: string) {}
}

/** Resolves `!ruby/regexp` scalars instead of dropping the tag (RuboCop matches them as regexps) */
const rubyRegexpTag: ScalarTag = {
  tag: '!ruby/regexp',
  resolve: (str: string) => new RubyRegexp(str.trim())
};

interface RubocopConfig {
  AllCops?: {
    Exclude?: (string | RubyRegexp)[];
    Include?: (string | RubyRegexp)[];
  };
  [key: string]: unknown;
}

/** Parse .rubocop.yml and extract patterns */
function parseRubocop(_filename: string, content: string): Pattern[] {
  const patterns: Pattern[] = [];

  let config: RubocopConfig;
  try {
    config = parseYaml(content, { customTags: [rubyRegexpTag] }) as RubocopConfig;
  } catch {
    return patterns;
  }

  if (!config || typeof config !== 'object') {
    return patterns;
  }

  // Build line map for accurate line numbers
  const lineMap = buildLineMap(content);

  // Extract patterns from AllCops
  if (config.AllCops) {
    extractPatterns(config.AllCops.Exclude, patterns, lineMap);
    extractPatterns(config.AllCops.Include, patterns, lineMap);
  }

  // Extract patterns from individual cops
  for (const [key, value] of Object.entries(config)) {
    if (key === 'AllCops' || !value || typeof value !== 'object') {
      continue;
    }

    const cop = value as Record<string, unknown>;
    if (Array.isArray(cop.Exclude)) {
      extractPatterns(cop.Exclude, patterns, lineMap);
    }
    if (Array.isArray(cop.Include)) {
      extractPatterns(cop.Include, patterns, lineMap);
    }
  }

  return patterns;
}

/** Extract patterns from an array of values */
function extractPatterns(
  values: unknown[] | undefined,
  patterns: Pattern[],
  lineMap: Map<string, { line: number; column?: number }>
): void {
  if (!Array.isArray(values)) {
    return;
  }

  for (const value of values) {
    if (value instanceof RubyRegexp) {
      const source = rubyRegexpToSource(value.raw);
      if (source === null) {
        continue;
      }
      const lineInfo = lineMap.get(value.raw);
      patterns.push({
        value: value.raw,
        resolvedValue: source,
        type: PatternType.REGEX,
        line: lineInfo?.line ?? 1,
        column: lineInfo?.column
      });
      continue;
    }

    if (typeof value !== 'string') {
      continue;
    }

    const lineInfo = lineMap.get(value);
    const line = lineInfo?.line ?? 1;
    const column = lineInfo?.column;

    // RuboCop matches a plain string as a glob (File.fnmatch?), never as a regexp
    const type = isGlobPattern(value) ? PatternType.GLOB : PatternType.PATH;

    patterns.push({
      value,
      type,
      line,
      column
    });
  }
}

/** Convert a Ruby regexp literal to a JS regex source, or null when it cannot be checked faithfully */
function rubyRegexpToSource(raw: string): string | null {
  const match = raw.match(/^\/(.*)\/([a-z]*)$/s);
  if (!match || match[2] !== '') {
    // Flags (i, m, x) change what a flagless JS RegExp would match
    return null;
  }
  // \A, \z and \Z are not JS escapes; a path is one line, so ^ and $ match the same
  const source = match[1].replace(/\\(.)/gs, (escape: string, char: string) =>
    char === 'A' ? '^' : char === 'z' || char === 'Z' ? '$' : escape
  );
  // The unicode flag rejects Ruby syntax that a flagless JS RegExp reads differently (\h, [[:alpha:]])
  return isValidRegex(source, 'u') ? source : null;
}

/** Build a map of string values to their line numbers */
function buildLineMap(content: string): Map<string, { line: number; column?: number }> {
  const map = new Map<string, { line: number; column?: number }>();
  const lines = content.split('\n');

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineNum = i + 1;

    // Match YAML list items: - value or - "value" or - 'value', optionally tagged (- !ruby/regexp /re/)
    const listMatch = line.match(/^\s*-\s+(!\S+\s+)?(?:"([^"]+)"|'([^']+)'|([^\s#]+))/);
    if (listMatch) {
      let value = listMatch[2] || listMatch[3] || listMatch[4];
      if (listMatch[1] && listMatch[4]) {
        // An unquoted tagged value may hold spaces and # (- !ruby/regexp /a b#c/), so it runs to a ' #' comment
        const rest = line.slice(listMatch[0].length - listMatch[4].length);
        const comment = rest.search(/\s#/);
        value = (comment === -1 ? rest : rest.slice(0, comment)).trimEnd();
      }
      if (value && !map.has(value)) {
        map.set(value, { line: lineNum, column: line.indexOf(value) + 1 });
      }
    }
  }

  return map;
}

/** Rubocop parser */
export const rubocopParser: Parser = {
  name: 'rubocop',
  filePatterns: ['.rubocop.yml', '**/.rubocop.yml'],
  parse: parseRubocop
};
