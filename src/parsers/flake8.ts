/**
 * Parser for Flake8 configuration files
 * Flake8 is a Python linting tool that checks for PEP 8 compliance
 */

import type { Pattern } from '../core/types.js';
import { PatternType } from '../core/types.js';
import type { Parser } from '../plugin/types.js';
import { isGlobPattern } from '../validator/glob.js';

/** Parse .flake8 or setup.cfg file */
function parseFlake8(filename: string, content: string): Pattern[] {
  const patterns: Pattern[] = [];
  const lines = content.split('\n');

  let inFlake8Section = false;
  let currentKey = '';

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineNum = i + 1;
    const trimmed = line.trim();

    // Check for [flake8] section
    if (trimmed === '[flake8]') {
      inFlake8Section = true;
      continue;
    }

    // Check if we've entered a different section
    if (trimmed.startsWith('[') && trimmed.endsWith(']') && trimmed !== '[flake8]') {
      inFlake8Section = false;
      continue;
    }

    if (!inFlake8Section) continue;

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
  return ['exclude', 'extend-exclude', 'filename', 'per-file-ignores'].includes(key);
}

/** Extract patterns from a value string */
function extractPatterns(key: string, value: string, line: number, patterns: Pattern[]): void {
  // Split by comma or newline
  const parts = value
    .split(/[,\n]/)
    .map((s) => s.trim())
    .filter(Boolean);

  for (const part of parts) {
    // For per-file-ignores, extract the file pattern before the colon
    let patternValue = part;
    if (part.includes(':')) {
      patternValue = part.split(':')[0].trim();
    }

    if (!patternValue) continue;

    const type = isGlobPattern(patternValue) ? PatternType.GLOB : PatternType.PATH;

    // flake8 matches a value without a / against base names: of files and directories in exclude and
    // extend-exclude, of files only in per-file-ignores. The glob check drops a leading ! only at
    // the start of a pattern, so an any-depth prefix would make it literal
    const isExclude = key === 'exclude' || key === 'extend-exclude';
    const anyDepth = (isExclude || key === 'per-file-ignores') && !/^!|\//.test(patternValue);
    const matchDirectories = anyDepth && isExclude && type === PatternType.PATH;

    patterns.push({
      value: patternValue,
      type,
      line,
      column: 1,
      ...(anyDepth && { anyDepth }),
      ...(matchDirectories && { matchDirectories })
    });
  }
}

/** Flake8 .flake8 file parser */
export const flake8Parser: Parser = {
  name: 'flake8',
  filePatterns: ['.flake8', '**/.flake8'],
  parse: parseFlake8
};

/** Flake8 setup.cfg parser (only processes [flake8] section) */
export const flake8SetupCfgParser: Parser = {
  name: 'flake8-setup',
  filePatterns: ['setup.cfg', '**/setup.cfg'],
  parse: parseFlake8
};
