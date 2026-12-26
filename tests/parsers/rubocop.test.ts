import { describe, it, expect } from 'vitest';
import { rubocopParser } from '../../src/parsers/rubocop.js';
import { PatternType } from '../../src/core/types.js';
import { validatePatterns } from '../../src/validator/validator.js';
import { FileTree } from '../../src/filetree/scanner.js';

const tree: FileTree = {
  files: new Set([
    '.rubocop.yml',
    'app/a.rb',
    'db/schema.rb',
    'lib/c++_ext.rb',
    'lib/proto/user.pb.rb',
    'sub/.rubocop.yml',
    'sub/gen/b.pb.rb'
  ]),
  directories: new Set(['app', 'db', 'lib', 'lib/proto', 'sub', 'sub/gen']),
  basePath: '/project'
};

const stale = (configFile: string, content: string): string[] => {
  const patterns = rubocopParser.parse(configFile, content);
  return validatePatterns(configFile, patterns, 'rubocop', tree).map(
    (f) => `${f.line}:${f.type}:${f.reason}:${f.pattern}`
  );
};

describe('rubocopParser', () => {
  it('should parse !ruby/regexp entries as regexes at their own line and column', () => {
    const content = `AllCops:
  Exclude:
    - 'vendor/**/*'
    - !ruby/regexp /\\.pb\\.rb$/
Style/Documentation:
  Include:
    - !ruby/regexp /\\Alib\\/.*\\.rb\\z/
    - !ruby/regexp /\\Aapp\\/.*\\.rb\\Z/
`;
    const regexps = rubocopParser
      .parse('.rubocop.yml', content)
      .filter((p) => p.type === PatternType.REGEX);

    expect(regexps).toEqual([
      {
        value: '/\\.pb\\.rb$/',
        resolvedValue: '\\.pb\\.rb$',
        type: PatternType.REGEX,
        line: 4,
        column: 20
      },
      {
        value: '/\\Alib\\/.*\\.rb\\z/',
        resolvedValue: '^lib\\/.*\\.rb$',
        type: PatternType.REGEX,
        line: 7,
        column: 20
      },
      {
        value: '/\\Aapp\\/.*\\.rb\\Z/',
        resolvedValue: '^app\\/.*\\.rb$',
        type: PatternType.REGEX,
        line: 8,
        column: 20
      }
    ]);
  });

  it('should keep an escaped backslash before A or z as is', () => {
    const content = `AllCops:
  Exclude:
    - !ruby/regexp /a\\\\Ab\\\\z/
`;
    const patterns = rubocopParser.parse('.rubocop.yml', content);

    expect(patterns.map((p) => p.resolvedValue)).toEqual(['a\\\\Ab\\\\z']);
  });

  it('should skip !ruby/regexp entries with flags or that are not valid JS regexes', () => {
    const content = `AllCops:
  Exclude:
    - !ruby/regexp /\\.PB\\.rb$/i
    - !ruby/regexp /lib\\/(/
    - !ruby/regexp /lib\\/\\h+\\.rb$/
    - !ruby/regexp /lib\\/[[:alpha:]]+\\.rb$/
`;
    expect(rubocopParser.parse('.rubocop.yml', content)).toEqual([]);
  });

  it('should not report AllCops and per-cop !ruby/regexp entries that match a file', () => {
    const content = `AllCops:
  Exclude:
    - !ruby/regexp /\\.pb\\.rb$/
  Include:
    - !ruby/regexp /\\.pb\\.rb$/
Style/Documentation:
  Exclude:
    - !ruby/regexp /\\.pb\\.rb$/
  Include:
    - !ruby/regexp /^lib\\/.*\\.rb$/
`;
    expect(stale('.rubocop.yml', content)).toEqual([]);
  });

  it('should report a !ruby/regexp entry that matches nothing as a regex with no matches', () => {
    const content = `AllCops:
  Exclude:
    - db/schema.rb
Style/Documentation:
  Include:
    - !ruby/regexp /^nothing\\/\\w+\\.rb$/
`;
    expect(stale('.rubocop.yml', content)).toEqual(['6:regex:no_matches:/^nothing\\/\\w+\\.rb$/']);
  });

  it('should report plain, quoted and tagged entries at their own line and column', () => {
    const content = `AllCops:
  Exclude:
    - db/schema.rb
    - "app/a.rb"
    - 'lib/*.rb'
    - !ruby/regexp '/quoted_single/'
    - !ruby/regexp "/quoted_double/"
    - !ruby/regexp /nomatch bar/ # a comment
    - !ruby/regexp /nomatch#b/${'  '}
`;
    const patterns = rubocopParser.parse('.rubocop.yml', content);

    expect(patterns.map((p) => [p.value, p.line, p.column])).toEqual([
      ['db/schema.rb', 3, 7],
      ['app/a.rb', 4, 8],
      ['lib/*.rb', 5, 8],
      ['/quoted_single/', 6, 21],
      ['/quoted_double/', 7, 21],
      ['/nomatch bar/', 8, 20],
      ['/nomatch#b/', 9, 20]
    ]);
  });

  it('should match a !ruby/regexp entry in a nested config against paths relative to it', () => {
    const content = `AllCops:
  Exclude:
    - !ruby/regexp /^gen\\/.*\\.pb\\.rb$/
`;
    expect(stale('sub/.rubocop.yml', content)).toEqual([]);
  });

  it('should type plain strings as paths or globs, never as regexes', () => {
    const content = `AllCops:
  Exclude:
    - lib/c++_ext.rb
    - db/*.rb
`;
    const patterns = rubocopParser.parse('.rubocop.yml', content);

    expect(patterns.map((p) => p.type)).toEqual([PatternType.PATH, PatternType.GLOB]);
    expect(stale('.rubocop.yml', content)).toEqual([]);
  });

  it('should report a value listed under AllCops and under a cop at their own lines', () => {
    const content = `AllCops:
  Exclude:
    - vendor/**
Style/MultilineOperationIndentation:
  Exclude:
    - vendor/**
`;
    expect(stale('.rubocop.yml', content)).toEqual([
      '3:glob:no_matches:vendor/**',
      '6:glob:no_matches:vendor/**'
    ]);
  });

  it('should report a value listed twice in one list at both lines', () => {
    const content = `AllCops:
  Exclude:
    - db/schema.rb
    - db/schema.rb
`;
    const patterns = rubocopParser.parse('.rubocop.yml', content);

    expect(patterns.map((p) => [p.value, p.line, p.column])).toEqual([
      ['db/schema.rb', 3, 7],
      ['db/schema.rb', 4, 7]
    ]);
  });

  it('should report the same value in two cops without AllCops at their own lines', () => {
    const content = `Style/A:
  Exclude:
    - db/schema.rb
Style/B:
  Include:
    - db/schema.rb
`;
    const patterns = rubocopParser.parse('.rubocop.yml', content);

    expect(patterns.map((p) => [p.value, p.line, p.column])).toEqual([
      ['db/schema.rb', 3, 7],
      ['db/schema.rb', 6, 7]
    ]);
  });

  it('should report a plain and a quoted duplicate at their own lines and columns', () => {
    const content = `AllCops:
  Exclude:
    - db/schema.rb
Style/A:
  Exclude:
    - "db/schema.rb"
`;
    const patterns = rubocopParser.parse('.rubocop.yml', content);

    expect(patterns.map((p) => [p.value, p.line, p.column])).toEqual([
      ['db/schema.rb', 3, 7],
      ['db/schema.rb', 6, 8]
    ]);
  });

  it('should report duplicate !ruby/regexp entries at their own lines', () => {
    const content = `AllCops:
  Exclude:
    - !ruby/regexp /nomatch bar/
    - !ruby/regexp /nomatch#b/
Style/A:
  Exclude:
    - !ruby/regexp /nomatch bar/
    - !ruby/regexp /nomatch#b/
`;
    const regexps = rubocopParser
      .parse('.rubocop.yml', content)
      .filter((p) => p.type === PatternType.REGEX);

    expect(regexps.map((p) => [p.value, p.line, p.column])).toEqual([
      ['/nomatch bar/', 3, 20],
      ['/nomatch#b/', 4, 20],
      ['/nomatch bar/', 7, 20],
      ['/nomatch#b/', 8, 20]
    ]);
  });

  it('should report flow list entries at their own line and column', () => {
    const content = `AllCops:
  Exclude: ["db/schema.rb", "db/schema.rb"]
`;
    const patterns = rubocopParser.parse('.rubocop.yml', content);

    expect(patterns.map((p) => [p.value, p.line, p.column])).toEqual([
      ['db/schema.rb', 2, 14],
      ['db/schema.rb', 2, 30]
    ]);
  });

  it('should report a value also listed under a key the parser skips at its own line', () => {
    const content = `Style/A:
  Methods:
    - db/schema.rb
AllCops:
  Exclude:
    - db/schema.rb
`;
    const patterns = rubocopParser.parse('.rubocop.yml', content);

    expect(patterns.map((p) => [p.value, p.line, p.column])).toEqual([['db/schema.rb', 6, 7]]);
  });

  it('should report aliased list entries at the anchor line', () => {
    const content = `AllCops:
  Exclude: &ex
    - db/schema.rb
Style/A:
  Exclude: *ex
`;
    const patterns = rubocopParser.parse('.rubocop.yml', content);

    expect(patterns.map((p) => [p.value, p.line, p.column])).toEqual([
      ['db/schema.rb', 3, 7],
      ['db/schema.rb', 3, 7]
    ]);
  });

  it('should report an aliased scalar at the anchor line and column', () => {
    const content = `inherit_from: .rubocop_todo.yml
Common: &stale db/schema.rb
AllCops:
  Exclude:
    - *stale
`;
    const patterns = rubocopParser.parse('.rubocop.yml', content);

    expect(patterns.map((p) => [p.value, p.line, p.column])).toEqual([['db/schema.rb', 2, 16]]);
  });

  it('should skip aliases of unknown anchors', () => {
    const content = `AllCops:
  Exclude:
    - *missing
    - db/schema.rb
`;
    const patterns = rubocopParser.parse('.rubocop.yml', content);

    expect(patterns.map((p) => p.value)).toEqual(['db/schema.rb']);
  });

  it('should report a cop whose value is an alias to a map anchored under a skipped key', () => {
    const content = `x-shared:
  strict: &strict
    Exclude:
      - lib/gone.rb
Style/B: *strict
`;
    const patterns = rubocopParser.parse('.rubocop.yml', content);

    expect(patterns.map((p) => [p.value, p.line, p.column])).toEqual([['lib/gone.rb', 4, 9]]);
  });

  it('should report a cop aliased to a map anchored on another cop value', () => {
    const content = `Style/A: &a
  Exclude:
    - lib/gone.rb
Style/B: *a
AllCops: *a
`;
    const patterns = rubocopParser.parse('.rubocop.yml', content);

    expect(patterns.map((p) => [p.value, p.line, p.column])).toEqual([
      ['lib/gone.rb', 3, 7],
      ['lib/gone.rb', 3, 7],
      ['lib/gone.rb', 3, 7]
    ]);
  });

  it('should report a path field reached through an aliased key', () => {
    const content = `Common:
  &k Exclude:
    - keep.rb
Style/A:
  *k :
    - lib/gone.rb
`;
    const patterns = rubocopParser.parse('.rubocop.yml', content);

    expect(patterns.map((p) => [p.value, p.line, p.column])).toEqual([
      ['keep.rb', 3, 7],
      ['lib/gone.rb', 6, 7]
    ]);
  });

  it('should resolve an alias to the anchor of its own name, not the nearest anchor', () => {
    const content = `Style/A:
  Exclude: &a
    - keep.rb
Style/B:
  Exclude: &b
    - lib/gone.rb
Style/C:
  Exclude: *a
`;
    const patterns = rubocopParser.parse('.rubocop.yml', content);

    expect(patterns.map((p) => [p.value, p.line, p.column])).toEqual([
      ['keep.rb', 3, 7],
      ['lib/gone.rb', 6, 7],
      ['keep.rb', 3, 7]
    ]);
  });

  it('should resolve an alias to the anchor of its name defined last before it', () => {
    const content = `Style/A:
  Exclude: &x
    - keep.rb
Style/B:
  Exclude: *x
Style/C:
  Exclude: &x
    - lib/gone.rb
Style/D:
  Exclude: *x
`;
    const patterns = rubocopParser.parse('.rubocop.yml', content);

    expect(patterns.map((p) => [p.value, p.line, p.column])).toEqual([
      ['keep.rb', 3, 7],
      ['keep.rb', 3, 7],
      ['lib/gone.rb', 8, 7],
      ['lib/gone.rb', 8, 7]
    ]);
  });

  it('should resolve an aliased scalar to the anchor defined last before it', () => {
    const content = `Style/A:
  Exclude:
    - &s keep.rb
Style/B:
  Exclude:
    - *s
Style/C:
  Exclude:
    - &s lib/gone.rb
`;
    const patterns = rubocopParser.parse('.rubocop.yml', content);

    expect(patterns.map((p) => [p.value, p.line, p.column])).toEqual([
      ['keep.rb', 3, 10],
      ['keep.rb', 3, 10],
      ['lib/gone.rb', 9, 10]
    ]);
  });

  it('should skip an alias placed before its anchor', () => {
    const content = `Style/A:
  Exclude:
    - *s
    - keep.rb
Style/B:
  Exclude:
    - &s lib/gone.rb
`;
    const patterns = rubocopParser.parse('.rubocop.yml', content);

    expect(patterns.map((p) => [p.value, p.line, p.column])).toEqual([
      ['keep.rb', 4, 7],
      ['lib/gone.rb', 7, 10]
    ]);
  });

  it('should skip an Exclude aliased to a scalar and keep reporting later cops', () => {
    const content = `Common:
  Methods: &x foo
Style/A:
  Exclude: *x
Style/B:
  Exclude:
    - lib/gone.rb
`;
    const patterns = rubocopParser.parse('.rubocop.yml', content);

    expect(patterns.map((p) => [p.value, p.line, p.column])).toEqual([['lib/gone.rb', 7, 7]]);
  });

  it('should report aliased configs larger than yaml parse() allows', () => {
    // yaml's parse() refuses an anchor used 100 or more times; the AST walk has no such limit
    let content = 'Common: &ex\n  - db/schema.rb\n';
    for (let c = 0; c < 150; c++) {
      content += `Style/C${c}:\n  Exclude: *ex\n`;
    }
    const patterns = rubocopParser.parse('.rubocop.yml', content);

    expect(patterns).toHaveLength(150);
    expect(
      patterns.every((p) => p.value === 'db/schema.rb' && p.line === 2 && p.column === 5)
    ).toBe(true);
  });

  it('should return no patterns for an empty or invalid config', () => {
    expect(rubocopParser.parse('.rubocop.yml', '')).toEqual([]);
    expect(
      rubocopParser.parse(
        '.rubocop.yml',
        'AllCops:\n  Exclude:\n    - db/schema.rb\nAllCops:\n  Exclude:\n    - lib/x.rb\n'
      )
    ).toEqual([]);
    expect(rubocopParser.parse('.rubocop.yml', 'AllCops:\n  Exclude: db/schema.rb\n')).toEqual([]);
  });

  it('should skip entries that are not strings', () => {
    const content = `AllCops:
  Exclude:
    - 5
    - true
    - db/schema.rb
`;
    const patterns = rubocopParser.parse('.rubocop.yml', content);

    expect(patterns.map((p) => p.value)).toEqual(['db/schema.rb']);
  });
});
