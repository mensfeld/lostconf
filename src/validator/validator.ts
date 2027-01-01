/**
 * Pattern validation engine
 */

import path from 'path';
import picomatch from 'picomatch';
import type { Pattern, Finding, StaleReason } from '../core/types.js';
import { PatternType } from '../core/types.js';
import { pathExists, existsInIgnoredDirectory } from '../filetree/tree.js';
import type { FileTree } from '../filetree/tree.js';
import { globMatches, isValidGlob } from './glob.js';
import type { GlobMatchOptions } from './glob.js';
import { isValidRegex } from './regex.js';
import { classifySeverity } from '../core/severity.js';

/** A Python identifier, one part of a dotted module name */
const PYTHON_IDENTIFIER = /^[\p{ID_Start}_]\p{ID_Continue}*$/u;

export interface ValidatorOptions {
  /** Base path for relative patterns in the config file */
  configBasePath?: string;
}

/** Validate a pattern against the file tree */
export function validatePattern(
  pattern: Pattern,
  tree: FileTree,
  options: ValidatorOptions = {}
): { valid: boolean; reason?: StaleReason } {
  // Skip negated patterns - they don't need to match anything
  if (pattern.negated) {
    return { valid: true };
  }

  const { configBasePath } = options;
  const value = pattern.resolvedValue ?? pattern.value;

  if (pattern.absolutePathRegex && pattern.type === PatternType.REGEX) {
    return validateAbsolutePathRegexPattern(value, tree, pattern.basePath);
  }

  if (pattern.anyDepth && pattern.type === PatternType.PATH) {
    return validateAnyDepthPathPattern(value, tree, configBasePath, pattern.matchDirectories);
  }

  // Resolve pattern relative to its base directory, the config file location unless it sets one
  const basePath = pattern.basePath ?? configBasePath;
  let resolvedPattern = pattern.anyDepth ? path.join('**', value) : value;
  if (basePath && !path.isAbsolute(value)) {
    resolvedPattern = path.join(basePath, resolvedPattern);
  }

  switch (pattern.type) {
    case PatternType.PATH: {
      const result = validatePathPattern(resolvedPattern, tree);
      if (result.valid || !pattern.moduleName) {
        return result;
      }
      return validateModuleNamePattern(value, tree, configBasePath);
    }

    case PatternType.GLOB: {
      const globOptions = {
        anchored: pattern.anchored,
        literalBang: pattern.literalBang,
        strictDirectoryGlobs: pattern.strictDirectoryGlobs
      };
      if (globBaseInIgnoredDirectory(resolvedPattern, tree, globOptions)) {
        return { valid: true };
      }
      if (!pattern.matchDirectories) {
        return validateGlobPattern(resolvedPattern, tree.files, globOptions);
      }
      const directoryOnly = resolvedPattern.endsWith('/');
      const globPattern = resolvedPattern.replace(/\/+$/, '');
      if (!directoryOnly) {
        const result = validateGlobPattern(globPattern, tree.files, globOptions);
        if (result.reason !== 'no_matches') {
          return result;
        }
      }
      // Default-ignored directories are listed but never read, so only the
      // directory entry can prove a glob like `**/node_modules/**` present
      return validateGlobPattern(globPattern, tree.directories, {
        ...globOptions,
        strictDirectoryGlobs: false
      });
    }

    case PatternType.REGEX: {
      // A regex is matched against file paths, so the config dir is never part of its text
      const result = validateRegexPattern(value, tree.files, configBasePath);
      if (result.reason === 'no_matches' && regexInIgnoredDirectory(value, tree, configBasePath)) {
        return { valid: true };
      }
      return result;
    }

    default:
      return { valid: true };
  }
}

/** Check if a glob's static base (before the first glob character) is in an existing default-ignored directory */
function globBaseInIgnoredDirectory(
  patternValue: string,
  tree: FileTree,
  globOptions: GlobMatchOptions = {}
): boolean {
  const normalized = patternValue.replace(/\\/g, '/').replace(/^\.\//, '');
  const { base } = picomatch.scan(normalized, { nonegate: globOptions.literalBang });
  return base !== '' && existsInIgnoredDirectory(tree, base);
}

/** Check if a regex that starts with a literal path names one in an existing default-ignored directory */
function regexInIgnoredDirectory(
  patternValue: string,
  tree: FileTree,
  configBasePath = '.'
): boolean {
  // Only an escaped punctuation character is literal: \d or \b is not
  const literal = patternValue.replace(/\\(?=\W|_)/g, '');
  return (
    existsInIgnoredDirectory(tree, literal) ||
    existsInIgnoredDirectory(tree, path.posix.join(configBasePath, literal))
  );
}

/** Validate a path name that matches at any depth below the config directory */
function validateAnyDepthPathPattern(
  patternValue: string,
  tree: FileTree,
  configBasePath = '.',
  matchDirectories = false
): { valid: boolean; reason?: StaleReason } {
  if (pathExists(tree, path.join(configBasePath, patternValue))) {
    return { valid: true };
  }

  const directoryOnly = patternValue.endsWith('/');
  const suffix = '/' + patternValue.replace(/\/+$/, '');
  const prefix = configBasePath === '.' ? '' : configBasePath + '/';
  const matches = (entry: string) => entry.startsWith(prefix) && entry.endsWith(suffix);

  if (matchDirectories) {
    for (const dir of tree.directories) {
      if (matches(dir)) {
        return { valid: true };
      }
    }
  }
  if (!directoryOnly) {
    for (const file of tree.files) {
      if (matches(file)) {
        return { valid: true };
      }
    }
  }
  return { valid: false, reason: 'file_not_found' };
}

/** Validate a dotted Python module name: a package directory or a .py file at any depth */
function validateModuleNamePattern(
  patternValue: string,
  tree: FileTree,
  configBasePath?: string
): { valid: boolean; reason?: StaleReason } {
  const parts = patternValue.split('.');
  if (!parts.every((part) => PYTHON_IDENTIFIER.test(part))) {
    return { valid: false, reason: 'file_not_found' };
  }

  const modulePath = parts.join('/');
  const result = validateAnyDepthPathPattern(modulePath + '/', tree, configBasePath, true);
  if (result.valid) {
    return result;
  }
  return validateAnyDepthPathPattern(modulePath + '.py', tree, configBasePath);
}

/** Validate an exact path pattern */
function validatePathPattern(
  patternValue: string,
  tree: FileTree
): { valid: boolean; reason?: StaleReason } {
  if (pathExists(tree, patternValue)) {
    return { valid: true };
  }
  return { valid: false, reason: 'file_not_found' };
}

/** Validate a glob pattern */
function validateGlobPattern(
  patternValue: string,
  files: Iterable<string>,
  globOptions: GlobMatchOptions = {}
): { valid: boolean; reason?: StaleReason } {
  if (!isValidGlob(patternValue)) {
    return { valid: false, reason: 'invalid_pattern' };
  }

  const matches = globMatches(patternValue, files, globOptions);
  if (matches.length > 0) {
    return { valid: true };
  }
  return { valid: false, reason: 'no_matches' };
}

/** Validate a regex pattern against paths relative to the scan root or to the config dir */
function validateRegexPattern(
  patternValue: string,
  files: Iterable<string>,
  configBasePath = '.'
): { valid: boolean; reason?: StaleReason } {
  if (!isValidRegex(patternValue)) {
    return { valid: false, reason: 'invalid_pattern' };
  }

  const regex = new RegExp(patternValue);
  const prefix = configBasePath && configBasePath !== '.' ? configBasePath + '/' : undefined;
  for (const file of files) {
    if (
      regex.test(file) ||
      (prefix && file.startsWith(prefix) && regex.test(file.slice(prefix.length)))
    ) {
      return { valid: true };
    }
  }
  return { valid: false, reason: 'no_matches' };
}

/** Validate a regex tested against absolute paths below a base path, with the scan root as / */
function validateAbsolutePathRegexPattern(
  patternValue: string,
  tree: FileTree,
  basePath = '.'
): { valid: boolean; reason?: StaleReason } {
  if (!isValidRegex(patternValue)) {
    return { valid: false, reason: 'invalid_pattern' };
  }

  const regex = new RegExp(patternValue);
  const prefix = basePath === '.' ? '' : basePath + '/';
  for (const file of tree.files) {
    if (file.startsWith(prefix) && regex.test('/' + file)) {
      return { valid: true };
    }
  }
  for (const dir of tree.directories) {
    if ((dir + '/').startsWith(prefix) && regex.test('/' + dir + '/')) {
      return { valid: true };
    }
  }
  return { valid: false, reason: 'no_matches' };
}

/** Validate all patterns from a config file */
export function validatePatterns(
  configFile: string,
  patterns: Pattern[],
  parserName: string,
  tree: FileTree
): Finding[] {
  const findings: Finding[] = [];
  const configBasePath = path.dirname(configFile);

  for (const pattern of patterns) {
    const result = validatePattern(pattern, tree, { configBasePath });

    if (!result.valid && result.reason) {
      const severity = classifySeverity(pattern.value, parserName, configFile);

      findings.push({
        file: configFile,
        line: pattern.line,
        column: pattern.column,
        pattern: pattern.value,
        type: pattern.type,
        reason: result.reason,
        parser: parserName,
        severity
      });
    }
  }

  return findings;
}
