/**
 * Parser for Pylint configuration files
 * Pylint is a Python static code analysis tool
 */

import type { Pattern } from '../core/types.js';
import { PatternType } from '../core/types.js';
import type { Parser } from '../plugin/types.js';
import { isGlobPattern } from '../validator/glob.js';
import { looksLikeRegex } from '../validator/regex.js';

/** Parse .pylintrc or pylintrc file */
function parsePylint(_filename: string, content: string): Pattern[] {
  const patterns: Pattern[] = [];
  const lines = content.split('\n');

  let inMasterSection = false;
  let currentKey = '';

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineNum = i + 1;
    const trimmed = line.trim();

    // Check for [MASTER] or [MAIN] section
    if (trimmed === '[MASTER]' || trimmed === '[MAIN]') {
      inMasterSection = true;
      continue;
    }

    // Check if we've entered a different section
    if (
      trimmed.startsWith('[') &&
      trimmed.endsWith(']') &&
      trimmed !== '[MASTER]' &&
      trimmed !== '[MAIN]'
    ) {
      inMasterSection = false;
      continue;
    }

    if (!inMasterSection) continue;

    // Skip empty lines and comments
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith(';')) {
      continue;
    }

    // Parse key = value
    if (trimmed.includes('=')) {
      const [key, value] = trimmed.split('=').map((s) => s.trim());
      currentKey = key;

      // Check if this is a path-related field
      if (isPathField(key) && value) {
        extractPatterns(key, value, lineNum, patterns);
      }
    } else if (currentKey && isPathField(currentKey)) {
      // Continuation line
      extractPatterns(currentKey, trimmed, lineNum, patterns);
    }
  }

  return patterns;
}

/** Check if a key is a path-related field */
function isPathField(key: string): boolean {
  return ['ignore', 'ignore-paths', 'ignore-patterns', 'source-roots'].includes(key);
}

/** Extract patterns from a value string */
function extractPatterns(key: string, value: string, line: number, patterns: Pattern[]): void {
  // Split by comma
  const parts = value
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  for (const part of parts) {
    if (!part) continue;

    // Determine pattern type
    let type: PatternType;
    if (looksLikeRegex(part)) {
      type = PatternType.REGEX;
    } else if (isGlobPattern(part)) {
      type = PatternType.GLOB;
    } else {
      type = PatternType.PATH;
    }

    // pylint compares ignore to the base name of every path, without globs
    const anyDepth = key === 'ignore' && type === PatternType.PATH && !part.includes('/');

    patterns.push({
      value: part,
      type,
      line,
      column: 1,
      ...(anyDepth && { anyDepth, matchDirectories: true })
    });
  }
}

/** Pylint .pylintrc file parser */
export const pylintrcParser: Parser = {
  name: 'pylintrc',
  filePatterns: ['.pylintrc', 'pylintrc', '**/.pylintrc', '**/pylintrc'],
  parse: parsePylint
};
