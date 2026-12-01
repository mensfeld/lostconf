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
});
