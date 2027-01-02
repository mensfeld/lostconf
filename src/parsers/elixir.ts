/**
 * Parser for Elixir linter configuration (.credo.exs)
 */

import path from 'path';
import type { Pattern } from '../core/types.js';
import { PatternType } from '../core/types.js';
import type { Parser } from '../plugin/types.js';
import { isGlobPattern } from '../validator/glob.js';
import { isValidRegex } from '../validator/regex.js';

/** Closing delimiter of a sigil whose opener is a bracket; any other opener closes itself */
const SIGIL_CLOSERS: Record<string, string> = { '{': '}', '[': ']', '(': ')', '<': '>' };

/** A `~r`/`~R` regex sigil: body in group 1, 2 or 3 (by delimiter), modifiers in group 4 */
const REGEX_SIGIL =
  /~[rR](?:"((?:[^"\\]|\\.)*)"|\/((?:[^/\\]|\\.)*)\/|\{((?:[^}\\]|\\.)*)\})([a-zA-Z]*)/g;

/**
 * Offset ranges of every `files: %{...}` map and `requires: [...]` list, each with whether it is
 * a `files` map, and `code`: `content` with every comment and character literal blanked to
 * spaces. Only they hold files (`included`/`excluded` filters, required check sources); every
 * other `~r`/`~R` (e.g. a check's `ignore_names`) matches module or other names. Comments are
 * blanked in the same scan, so a `#` inside a string, charlist or sigil, or one that is itself
 * a character literal (`?#`), is not read as one and offsets, lines and columns are kept.
 */
function scanFile(content: string): { ranges: [number, number, boolean][]; code: string } {
  const ranges: [number, number, boolean][] = [];
  const open: { start: number; depth: number; files: boolean }[] = [];
  const fileKey = /(files:\s*%\{)|(requires:\s*\[)/y;
  const chars = content.split('');
  let depth = 0;
  let i = 0;

  while (i < content.length) {
    const char = content[i];

    // ?# is a character literal, not a comment, and ?" does not open a string
    if (char === '?' && !/\w/.test(content[i - 1] ?? '')) {
      const stop = i + (content[i + 1] === '\\' ? 3 : 2);
      chars.fill(' ', i, stop);
      i = stop;
      continue;
    }

    if (char === '#') {
      const end = content.indexOf('\n', i);
      const stop = end === -1 ? content.length : end;
      chars.fill(' ', i, stop);
      i = stop;
      continue;
    }

    if (char === '"' || char === "'") {
      i = skipDelimited(content, i + 1, char);
      continue;
    }

    if (char === '~' && /[a-zA-Z]/.test(content[i + 1] ?? '')) {
      const opener = content[i + 2] ?? '';
      i = skipDelimited(content, i + 3, SIGIL_CLOSERS[opener] ?? opener);
      continue;
    }

    fileKey.lastIndex = i;
    const key = !/\w/.test(content[i - 1] ?? '') ? fileKey.exec(content) : null;
    if (key) {
      open.push({ start: i, depth, files: key[1] !== undefined });
      depth++;
      i = fileKey.lastIndex;
      continue;
    }

    if (char === '{' || char === '[') {
      depth++;
    } else if (char === '}' || char === ']') {
      depth--;
      const current = open[open.length - 1];
      if (current && current.depth === depth) {
        open.pop();
        ranges.push([current.start, i, current.files]);
      }
    }
    i++;
  }

  return { ranges, code: chars.join('') };
}

/** Index just past the unescaped `closer` that ends a string or sigil body starting at `from` */
function skipDelimited(content: string, from: number, closer: string): number {
  for (let i = from; i < content.length; i++) {
    if (content[i] === '\\') {
      i++;
    } else if (content[i] === closer) {
      return i + 1;
    }
  }
  return content.length;
}

/** Parse .credo.exs and extract patterns */
function parseCredoConfig(filename: string, content: string): Pattern[] {
  const patterns: Pattern[] = [];
  const configDir = path.posix.dirname(filename.replace(/\\/g, '/'));
  // Credo also reads config/.credo.exs, and resolves files from the project directory either way
  const projectDir =
    path.posix.basename(configDir) === 'config' ? path.posix.dirname(configDir) : configDir;
  const { ranges, code } = scanFile(content);
  const lines = code.split('\n');
  const fileKeyAt = (offset: number) =>
    ranges.find(([start, end]) => offset > start && offset < end);
  let lineStart = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineNum = i + 1;
    const offset = lineStart;
    lineStart += line.length + 1;

    for (const match of line.matchAll(REGEX_SIGIL)) {
      const index = match.index ?? 0;
      const value = match[1] ?? match[2] ?? match[3];
      // Modifiers (i, x, ...) change what a flagless JS RegExp would match
      if (!value || match[4] || !fileKeyAt(offset + index)) continue;

      // ~r unescapes \" (Elixir drops \ before a closing delimiter); ~R does not unescape
      // it (Elixir deprecates that escape, gone in v2.0), so the unicode check skips it
      const source =
        match[0][1] === 'R'
          ? value
          : value.replace(/\\(.)/g, (escape: string, char: string) =>
              char === '"' ? char : escape
            );
      // The unicode flag rejects PCRE syntax that a flagless JS RegExp reads differently (\A, (?i))
      if (!isValidRegex(source, 'u')) continue;

      // Credo tests a files.excluded regex against each file's absolute path (Credo.Sources)
      patterns.push({
        value,
        resolvedValue: source === value ? undefined : source,
        type: PatternType.REGEX,
        line: lineNum,
        column: index + 1,
        absolutePathRegex: true,
        basePath: projectDir
      });
    }

    // Blanked, not removed, so a quote inside a sigil cannot pair with a string and columns stay
    const strings = line.replace(REGEX_SIGIL, (sigil) => ' '.repeat(sigil.length));

    // Match quoted strings that look like paths
    const stringMatches = strings.matchAll(/"([^"]+)"/g);
    for (const match of stringMatches) {
      const value = match[1];
      const key = fileKeyAt(offset + (match.index ?? 0));
      if (!value || !key) continue;

      // Skip if it's part of a config key or looks like a URL
      if (value.includes(':') || value.startsWith('http')) continue;

      // Only include if it looks like a path or glob
      if (value.includes('/') || isGlobPattern(value)) {
        const type = isGlobPattern(value) ? PatternType.GLOB : PatternType.PATH;

        patterns.push({
          value,
          type,
          line: lineNum,
          column: (match.index ?? 0) + 1,
          // Credo files strings name files or directories directly under the project directory
          // (Path.expand + Path.wildcard in lib/credo/sources.ex)
          ...(key[2] && { anchored: true, basePath: projectDir, matchDirectories: true })
        });
      }
    }
  }

  return patterns;
}

/** Credo parser */
export const credoParser: Parser = {
  name: 'credo',
  filePatterns: ['.credo.exs', '**/.credo.exs'],
  parse: parseCredoConfig
};
