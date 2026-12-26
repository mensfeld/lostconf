/**
 * Integration tests for Gitleaks parser
 */

import { describe, it, expect } from 'vitest';
import { gitleaksParser } from '../../src/parsers/gitleaks.js';
import { PatternType } from '../../src/core/types.js';
import { validatePatterns } from '../../src/validator/validator.js';
import { FileTree } from '../../src/filetree/scanner.js';

const tree: FileTree = {
  files: new Set([
    'pkg/providers/microsoft.py',
    'gitleaks.toml',
    'tests/e2e/login.py',
    'src/a.py',
    'a.py'
  ]),
  directories: new Set(['pkg', 'pkg/providers', 'tests', 'tests/e2e', 'src']),
  basePath: '/project'
};

const inAllowlist = (value: string): string => `[allowlist]\npaths = ['''${value}''']`;

const inRuleAllowlist = (value: string): string =>
  `[[rules]]\nid = "rule"\n[rules.allowlist]\npaths = ['''${value}''']`;

const stale = (content: string): string[] => {
  const patterns = gitleaksParser.parse('.gitleaks.toml', content);
  return validatePatterns('.gitleaks.toml', patterns, 'gitleaks', tree).map(
    (f) => `${f.line}:${f.pattern}:${f.reason}`
  );
};

describe('Gitleaks Parser', () => {
  it('should parse .gitleaks.toml with allowlist paths', () => {
    const content = `[allowlist]
paths = [
  "test/**",
  "vendor",
  "node_modules"
]`;

    const patterns = gitleaksParser.parse('.gitleaks.toml', content);

    expect(patterns).toHaveLength(3);
    expect(patterns[0]).toMatchObject({
      value: 'test/**',
      type: PatternType.REGEX
    });
    expect(patterns[1].value).toBe('vendor');
    expect(patterns[2].value).toBe('node_modules');
  });

  it('should skip allowlist regexes, which match secrets', () => {
    const content = `[allowlist]
regexes = [
  '''219-09-9999''',
  '''dummy-token-[0-9a-f]+''',
  "^test_"
]`;

    const patterns = gitleaksParser.parse('.gitleaks.toml', content);

    expect(patterns).toHaveLength(0);
  });

  it('should parse rule-specific allowlists', () => {
    const content = `[[rules]]
id = "aws-access-key"
description = "AWS Access Key"
regex = '''AKIA[0-9A-Z]{16}'''

[rules.allowlist]
paths = [
  "tests/**",
  "fixtures/**"
]`;

    const patterns = gitleaksParser.parse('.gitleaks.toml', content);

    expect(patterns).toHaveLength(2);
    expect(patterns[0].value).toBe('tests/**');
    expect(patterns[1].value).toBe('fixtures/**');
  });

  it('should parse both global and rule allowlists', () => {
    const content = `[allowlist]
paths = ["vendor"]

[[rules]]
id = "test-rule"
regex = "secret"

[rules.allowlist]
paths = ["tests/**"]`;

    const patterns = gitleaksParser.parse('.gitleaks.toml', content);

    expect(patterns.length).toBeGreaterThanOrEqual(2);
    const values = patterns.map((p) => p.value);
    expect(values).toContain('vendor');
    expect(values).toContain('tests/**');
  });

  it('should skip paths that are not strings', () => {
    const content = `[allowlist]
paths = [1, true, "a.py"]

[[rules]]
id = "rule"
[rules.allowlist]
paths = [["nested"], "b.py"]`;

    const patterns = gitleaksParser.parse('.gitleaks.toml', content);

    expect(patterns.map((p) => p.value)).toEqual(['a.py', 'b.py']);
  });

  it('should handle empty allowlist', () => {
    const content = `[allowlist]
paths = []
regexes = []`;

    const patterns = gitleaksParser.parse('.gitleaks.toml', content);
    expect(patterns).toHaveLength(0);
  });

  it('should handle invalid TOML gracefully', () => {
    const content = '[allowlist invalid';
    const patterns = gitleaksParser.parse('.gitleaks.toml', content);
    expect(patterns).toHaveLength(0);
  });

  describe.each([
    ['top-level allowlist', inAllowlist, 2],
    ['rule allowlist', inRuleAllowlist, 4]
  ])('paths in the %s', (_name, config, line) => {
    it.each(['pkg/providers/microsoft\\.py', 'gitleaks\\.toml', 'tests/e2e/.*'])(
      'should match %s as a regex',
      (value) => {
        const patterns = gitleaksParser.parse('.gitleaks.toml', config(value));

        expect(patterns).toEqual([{ value, type: PatternType.REGEX, line, column: 12 }]);
        expect(stale(config(value))).toEqual([]);
      }
    );

    it.each([
      'pkg/providers/google\\.py',
      'tests/unit/.*',
      '^providers/',
      'src/?.py',
      './src',
      '\\Creadme',
      'readme\\Z'
    ])('should report %s, which matches no file', (value) => {
      expect(stale(config(value))).toEqual([`${line}:${value}:no_matches`]);
    });

    it('should report a glob that is not a valid regex', () => {
      expect(stale(config('*.py'))).toEqual([`${line}:*.py:invalid_pattern`]);
    });

    it.each([
      '(?i)README',
      '(?i:readme)',
      '(?s-i)readme',
      '(?P<name>readme)',
      '[[:alpha:]].py',
      '[[:^digit:]]\\.md',
      '[]x]\\.md',
      '[^]x]\\.md',
      '\\Areadme',
      'readme\\z',
      '\\Qreadme\\E',
      '\\areadme',
      '\\pLreadme',
      '\\PLreadme',
      '\\x{72}eadme'
    ])('should skip %s, which JavaScript cannot match as Go does', (value) => {
      expect(gitleaksParser.parse('.gitleaks.toml', config(value))).toEqual([]);
    });

    it.each(['(?:old|legacy)/', '(?<name>old)/', '[a-z]+\\.old', '\\x72eadme', '\\d\\.old'])(
      'should check %s, which JavaScript matches as Go does',
      (value) => {
        expect(stale(config(value))).toEqual([`${line}:${value}:no_matches`]);
      }
    );
  });

  it('should parse multiple rules', () => {
    const content = `[[rules]]
id = "rule1"
[rules.allowlist]
paths = ["tests/**"]

[[rules]]
id = "rule2"
[rules.allowlist]
paths = ["fixtures/**"]`;

    const patterns = gitleaksParser.parse('.gitleaks.toml', content);

    expect(patterns).toHaveLength(2);
    expect(patterns[0].value).toBe('tests/**');
    expect(patterns[1].value).toBe('fixtures/**');
  });

  it('should handle full gitleaks config', () => {
    const content = `title = "gitleaks config"

[allowlist]
paths = [
  "vendor/**",
  "node_modules"
]
regexes = [
  "^test_.*"
]

[[rules]]
id = "aws-key"
description = "AWS Access Key"
regex = '''AKIA[0-9A-Z]{16}'''
tags = ["key", "AWS"]

[rules.allowlist]
paths = ["tests/**"]
regexes = ["test_key"]`;

    const patterns = gitleaksParser.parse('.gitleaks.toml', content);

    expect(patterns).toHaveLength(3);
    const values = patterns.map((p) => p.value);
    expect(values).toContain('vendor/**');
    expect(values).toContain('node_modules');
    expect(values).not.toContain('^test_.*');
    expect(values).toContain('tests/**');
  });
});
