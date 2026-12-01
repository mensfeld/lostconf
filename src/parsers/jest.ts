/**
 * Parser for Jest configuration (jest.config.json)
 */

import path from 'path';
import type { Pattern } from '../core/types.js';
import { PatternType } from '../core/types.js';
import type { Parser } from '../plugin/types.js';
import { isGlobPattern } from '../validator/glob.js';

interface JestConfig {
  testPathIgnorePatterns?: string[];
  coveragePathIgnorePatterns?: string[];
  modulePathIgnorePatterns?: string[];
  transformIgnorePatterns?: string[];
  watchPathIgnorePatterns?: string[];
  testMatch?: string[];
  testRegex?: string | string[];
  collectCoverageFrom?: string[];
  moduleNameMapper?: Record<string, string | string[]>;
  roots?: string[];
  testEnvironment?: string;
  rootDir?: string;
}

/** Tag Jest replaces with the rootDir path */
const ROOT_DIR_TAG = '<rootDir>';

/** Replace a leading <rootDir> with the rootDir path relative to the config directory */
function replaceRootDir(value: string, rootDir: string): string {
  if (!value.startsWith(ROOT_DIR_TAG)) {
    return value;
  }
  return path.posix.join(rootDir, value.slice(ROOT_DIR_TAG.length));
}

/** Resolve a value Jest reads relative to the rootDir (roots, collectCoverageFrom), keeping a leading ! */
function resolveFromRootDir(value: string, rootDir: string): string {
  const bang = value.startsWith('!') ? '!' : '';
  const rest = value.slice(bang.length);
  if (rest.startsWith(ROOT_DIR_TAG)) {
    return bang + replaceRootDir(rest, rootDir);
  }
  if (path.posix.isAbsolute(rest)) {
    return value;
  }
  return bang + path.posix.join(rootDir, rest);
}

/**
 * Replace every <rootDir> as Jest does for ignore patterns: plain text substitution of the
 * rootDir path, with the scan root as /
 */
function replaceRootDirInRegex(value: string, rootDirPath: string): string {
  const absoluteRootDir = rootDirPath === '.' ? '' : '/' + rootDirPath;
  return value.replaceAll(ROOT_DIR_TAG, absoluteRootDir);
}

/** Parse jest.config.json and extract patterns */
function parseJestConfig(filename: string, content: string): Pattern[] {
  const patterns: Pattern[] = [];

  let config: JestConfig;
  try {
    config = JSON.parse(content) as JestConfig;
  } catch {
    return patterns;
  }

  if (!config || typeof config !== 'object') {
    return patterns;
  }

  const lineMap = buildLineMap(content);
  const configDir = path.posix.dirname(filename.replace(/\\/g, '/'));
  // Jest resolves the rootDir with path.resolve(), which drops a trailing /
  const rootDir =
    typeof config.rootDir === 'string' ? config.rootDir.replace(/(.)\/+$/, '$1') : '.';
  const rootDirPath = path.posix.join(configDir, rootDir);

  // Path ignore patterns: Jest tests them as regexes against the absolute path
  const regexFields = [
    'testPathIgnorePatterns',
    'coveragePathIgnorePatterns',
    'modulePathIgnorePatterns',
    'transformIgnorePatterns',
    'watchPathIgnorePatterns'
  ] as const;

  for (const field of regexFields) {
    const values = config[field];
    if (Array.isArray(values)) {
      for (const value of values) {
        if (typeof value !== 'string') continue;
        const lineInfo = lineMap.get(value);

        patterns.push({
          value,
          resolvedValue: replaceRootDirInRegex(value, rootDirPath),
          type: PatternType.REGEX,
          line: lineInfo?.line ?? 1,
          column: lineInfo?.column,
          absolutePathRegex: true,
          basePath: rootDirPath
        });
      }
    }
  }

  // Glob pattern fields
  const globFields = ['testMatch', 'collectCoverageFrom'] as const;

  for (const field of globFields) {
    const values = config[field];
    if (Array.isArray(values)) {
      for (const value of values) {
        if (typeof value !== 'string') continue;
        const lineInfo = lineMap.get(value);
        const type = isGlobPattern(value) ? PatternType.GLOB : PatternType.PATH;

        patterns.push({
          value,
          resolvedValue:
            field === 'collectCoverageFrom'
              ? resolveFromRootDir(value, rootDir)
              : replaceRootDir(value, rootDir),
          type,
          line: lineInfo?.line ?? 1,
          column: lineInfo?.column
        });
      }
    }
  }

  // testRegex
  if (config.testRegex) {
    const regexes = Array.isArray(config.testRegex) ? config.testRegex : [config.testRegex];
    for (const value of regexes) {
      if (typeof value !== 'string') continue;
      const lineInfo = lineMap.get(value);

      patterns.push({
        value,
        type: PatternType.REGEX,
        line: lineInfo?.line ?? 1,
        column: lineInfo?.column
      });
    }
  }

  // roots
  if (Array.isArray(config.roots)) {
    for (const value of config.roots) {
      if (typeof value !== 'string') continue;
      const lineInfo = lineMap.get(value);

      patterns.push({
        value,
        resolvedValue: resolveFromRootDir(value, rootDir),
        type: PatternType.PATH,
        line: lineInfo?.line ?? 1,
        column: lineInfo?.column
      });
    }
  }

  return patterns;
}

function buildLineMap(content: string): Map<string, { line: number; column?: number }> {
  const map = new Map<string, { line: number; column?: number }>();
  const lines = content.split('\n');

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineNum = i + 1;

    const stringMatches = line.matchAll(/"((?:[^"\\]|\\.)+)"/g);
    for (const match of stringMatches) {
      const value = unescapeJsonString(match[1]);
      if (value && !map.has(value)) {
        map.set(value, { line: lineNum, column: (match.index ?? 0) + 1 });
      }
    }
  }

  return map;
}

/** Unescape the raw text of a JSON string, so it matches the parsed value */
function unescapeJsonString(raw: string): string | undefined {
  try {
    return JSON.parse(`"${raw}"`) as string;
  } catch {
    return undefined;
  }
}

/** Jest config parser */
export const jestConfigParser: Parser = {
  name: 'jest',
  filePatterns: ['jest.config.json', '**/jest.config.json'],
  parse: parseJestConfig
};
