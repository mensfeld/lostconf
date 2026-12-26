/**
 * Parser for .rubocop.yml files
 */

import { isAlias, isMap, isScalar, isSeq, parseDocument, Scalar, visit } from 'yaml';
import type { Document, ParsedNode, ScalarTag, YAMLSeq } from 'yaml';
import type { Pattern } from '../core/types.js';
import { PatternType } from '../core/types.js';
import type { Parser } from '../plugin/types.js';
import { findLineStarts, toPosition } from './positions.js';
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

/** Parse .rubocop.yml and extract patterns */
function parseRubocop(_filename: string, content: string): Pattern[] {
  let doc: Document.Parsed;
  try {
    doc = parseDocument(content, { customTags: [rubyRegexpTag] });
  } catch {
    return [];
  }
  if (doc.errors.length > 0 || !isMap(doc.contents)) {
    return [];
  }

  // Node ranges give each occurrence of a value its own position; a text lookup by value cannot
  const lineStarts = findLineStarts(content);
  const anchors: AnchorIndex = { collected: false, byName: new Map() };
  const patterns: Pattern[] = [];

  for (const cop of doc.contents.items) {
    if (!isMap(cop.value)) {
      continue;
    }
    for (const setting of cop.value.items) {
      if (!isScalar(setting.key) || !isPathField(setting.key.value)) {
        continue;
      }
      const list = findPathList(setting.value, doc, anchors);
      if (list) {
        extractPatterns(list, doc, lineStarts, anchors, patterns);
      }
    }
  }

  return patterns;
}

/** Check if a key is a path-related field */
function isPathField(key: unknown): boolean {
  return key === 'Exclude' || key === 'Include';
}

/** Document anchors, collected on first use so alias-free configs never walk for them */
interface AnchorIndex {
  collected: boolean;
  byName: Map<string, ParsedNode>;
}

/** The node an anchor name points at; Alias.resolve(doc) without a ctx re-walks the document per call */
function anchorFor(
  name: string,
  doc: Document.Parsed,
  anchors: AnchorIndex
): ParsedNode | undefined {
  if (!anchors.collected) {
    visit(doc, {
      Node: (_key, node) => {
        if (node.anchor) {
          // visit() types nodes as unparsed; the nodes of a parsed document carry their range
          anchors.byName.set(node.anchor, node as ParsedNode);
        }
      }
    });
    anchors.collected = true;
  }
  return anchors.byName.get(name);
}

/** The Exclude/Include list a setting holds; an alias stands for the list it points at */
function findPathList(
  value: ParsedNode | null,
  doc: Document.Parsed,
  anchors: AnchorIndex
): YAMLSeq.Parsed | undefined {
  if (isSeq(value)) {
    return value;
  }
  const list = isAlias(value) ? anchorFor(value.source, doc, anchors) : undefined;
  return isSeq(list) ? list : undefined;
}

/** Extract patterns from one Exclude/Include list, each entry at its own position */
function extractPatterns(
  list: YAMLSeq.Parsed,
  doc: Document.Parsed,
  lineStarts: number[],
  anchors: AnchorIndex,
  patterns: Pattern[]
): void {
  for (const entry of list.items) {
    const item = scalarOf(entry, doc, anchors);
    if (!item) {
      continue;
    }

    if (item.value instanceof RubyRegexp) {
      const source = rubyRegexpToSource(item.value.raw);
      if (source === null) {
        continue;
      }
      const { line, column } = positionOf(item, lineStarts);
      patterns.push({
        value: item.value.raw,
        resolvedValue: source,
        type: PatternType.REGEX,
        line,
        column
      });
      continue;
    }

    if (typeof item.value !== 'string') {
      continue;
    }

    // RuboCop matches a plain string as a glob (File.fnmatch?), never as a regexp
    const type = isGlobPattern(item.value) ? PatternType.GLOB : PatternType.PATH;
    const { line, column } = positionOf(item, lineStarts);
    patterns.push({ value: item.value, type, line, column });
  }
}

/** The scalar an entry holds; an alias stands for the scalar it points at */
function scalarOf(
  entry: ParsedNode,
  doc: Document.Parsed,
  anchors: AnchorIndex
): Scalar.Parsed | undefined {
  if (isScalar(entry)) {
    return entry;
  }
  const node = isAlias(entry) ? anchorFor(entry.source, doc, anchors) : undefined;
  return isScalar(node) ? node : undefined;
}

/** Line and column of a scalar's value text; a quoted scalar's range starts at its opening quote */
function positionOf(item: Scalar.Parsed, lineStarts: number[]): { line: number; column: number } {
  const { line, column } = toPosition(lineStarts, item.range[0]);
  if (item.type === Scalar.QUOTE_SINGLE || item.type === Scalar.QUOTE_DOUBLE) {
    return { line, column: column + 1 };
  }
  return { line, column };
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

/** Rubocop parser */
export const rubocopParser: Parser = {
  name: 'rubocop',
  filePatterns: ['.rubocop.yml', '**/.rubocop.yml'],
  parse: parseRubocop
};
