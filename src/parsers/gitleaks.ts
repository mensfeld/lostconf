/**
 * Parser for Gitleaks configuration files
 * Gitleaks is a SAST tool for detecting and preventing hardcoded secrets
 */

import { parse as parseToml } from 'smol-toml';
import type { Pattern } from '../core/types.js';
import { PatternType } from '../core/types.js';
import type { Parser } from '../plugin/types.js';

type TomlValue = Record<string, unknown>;

/**
 * Go regexp syntax that a JS RegExp rejects or reads differently: `(?i)`, `(?P<name>x)`,
 * `[[:alpha:]]`, a `]` first in a class, `\A`, `\z`, `\Q...\E`, `\a`, `\C`, `\pL`, `\x{1F600}`
 */
const GO_ONLY_SYNTAX = /\(\?(?:P<|[imsU-]+[:)])|\[:\^?[a-z]+:\]|\[\^?\]|\\(?:[AzQaCpP]|x\{)/;

/** Parse .gitleaks.toml file */
function parseGitleaks(_filename: string, content: string): Pattern[] {
  const patterns: Pattern[] = [];

  let toml: TomlValue;
  try {
    toml = parseToml(content) as TomlValue;
  } catch {
    return patterns;
  }

  const lineMap = buildLineMap(content);

  // Extract allowlist paths
  const allowlist = toml.allowlist as TomlValue | undefined;
  if (allowlist) {
    extractPaths(allowlist.paths, patterns, lineMap);

    // `regexes` is skipped: gitleaks matches it against the secret, not a path
  }

  // Extract rules with path filters
  const rules = toml.rules as TomlValue[] | undefined;
  if (rules && Array.isArray(rules)) {
    for (const rule of rules) {
      const allowlistRule = rule.allowlist as TomlValue | undefined;
      if (!allowlistRule) continue;

      extractPaths(allowlistRule.paths, patterns, lineMap);
    }
  }

  return patterns;
}

/** Extract the path regexes of an allowlist */
function extractPaths(
  paths: unknown,
  patterns: Pattern[],
  lineMap: Map<string, { line: number; column?: number }>
): void {
  if (!Array.isArray(paths)) {
    return;
  }

  for (const path of paths) {
    // A regex that JS cannot test the way Go does would be reported as stale by mistake
    if (typeof path !== 'string' || GO_ONLY_SYNTAX.test(path)) continue;

    const lineInfo = lineMap.get(path);
    patterns.push({
      value: path,
      // gitleaks compiles every value as a regex, also one that looks like a path or a glob
      type: PatternType.REGEX,
      line: lineInfo?.line ?? 1,
      column: lineInfo?.column
    });
  }
}

/** Build a map of string values to their line numbers */
function buildLineMap(content: string): Map<string, { line: number; column?: number }> {
  const map = new Map<string, { line: number; column?: number }>();
  const lines = content.split('\n');

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineNum = i + 1;

    // Match quoted strings in TOML
    const stringMatches = line.matchAll(/"([^"]+)"|'([^']+)'/g);
    for (const match of stringMatches) {
      const value = match[1] || match[2];
      if (value && !map.has(value)) {
        map.set(value, { line: lineNum, column: (match.index ?? 0) + 1 });
      }
    }
  }

  return map;
}

/** Gitleaks configuration parser */
export const gitleaksParser: Parser = {
  name: 'gitleaks',
  filePatterns: ['.gitleaks.toml', 'gitleaks.toml', '**/.gitleaks.toml'],
  parse: parseGitleaks
};
