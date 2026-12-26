import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { validatePattern, validatePatterns } from '../../src/validator/validator.js';
import { Pattern, PatternType } from '../../src/core/types.js';
import { FileTree } from '../../src/filetree/scanner.js';

describe('validatePattern', () => {
  const mockTree: FileTree = {
    files: new Set([
      'src/index.ts',
      'src/utils/helpers.ts',
      'tests/index.test.ts',
      'package.json',
      'README.md'
    ]),
    directories: new Set(['src', 'src/utils', 'tests']),
    basePath: '/project'
  };

  describe('path patterns', () => {
    it('should validate existing file path', () => {
      const pattern: Pattern = {
        value: 'src/index.ts',
        type: PatternType.PATH,
        line: 1
      };

      const result = validatePattern(pattern, mockTree);
      expect(result.valid).toBe(true);
    });

    it('should validate existing directory path', () => {
      const pattern: Pattern = {
        value: 'src/utils',
        type: PatternType.PATH,
        line: 1
      };

      const result = validatePattern(pattern, mockTree);
      expect(result.valid).toBe(true);
    });

    it('should validate existing directory path with a trailing slash', () => {
      const pattern: Pattern = {
        value: 'src/utils/',
        type: PatternType.PATH,
        line: 1
      };

      const result = validatePattern(pattern, mockTree);
      expect(result.valid).toBe(true);
    });

    it('should invalidate a file path with a trailing slash', () => {
      const pattern: Pattern = {
        value: 'README.md/',
        type: PatternType.PATH,
        line: 1
      };

      const result = validatePattern(pattern, mockTree);
      expect(result.valid).toBe(false);
      expect(result.reason).toBe('file_not_found');
    });

    it('should invalidate non-existent path', () => {
      const pattern: Pattern = {
        value: 'src/missing.ts',
        type: PatternType.PATH,
        line: 1
      };

      const result = validatePattern(pattern, mockTree);
      expect(result.valid).toBe(false);
      expect(result.reason).toBe('file_not_found');
    });
  });

  describe('glob patterns', () => {
    it('should validate matching glob pattern', () => {
      const pattern: Pattern = {
        value: 'src/**/*.ts',
        type: PatternType.GLOB,
        line: 1
      };

      const result = validatePattern(pattern, mockTree);
      expect(result.valid).toBe(true);
    });

    it('should validate matching wildcard pattern', () => {
      const pattern: Pattern = {
        value: '*.md',
        type: PatternType.GLOB,
        line: 1
      };

      const result = validatePattern(pattern, mockTree);
      expect(result.valid).toBe(true);
    });

    it('should invalidate non-matching glob pattern', () => {
      const pattern: Pattern = {
        value: 'lib/**/*.js',
        type: PatternType.GLOB,
        line: 1
      };

      const result = validatePattern(pattern, mockTree);
      expect(result.valid).toBe(false);
      expect(result.reason).toBe('no_matches');
    });
  });

  describe('negated patterns', () => {
    it('should skip validation for negated patterns', () => {
      const pattern: Pattern = {
        value: 'important.log',
        type: PatternType.PATH,
        line: 1,
        negated: true
      };

      const result = validatePattern(pattern, mockTree);
      expect(result.valid).toBe(true);
    });
  });

  describe('relative path resolution', () => {
    it('should resolve relative paths with configBasePath option', () => {
      const tree: FileTree = {
        files: new Set(['packages/foo/bar.ts', 'packages/foo/src/index.ts']),
        directories: new Set(['packages', 'packages/foo', 'packages/foo/src']),
        basePath: '/project'
      };

      const pattern: Pattern = {
        value: './bar.ts',
        type: PatternType.PATH,
        line: 1
      };

      const result = validatePattern(pattern, tree, { configBasePath: 'packages/foo' });
      expect(result.valid).toBe(true);
    });

    it('should resolve parent directory references', () => {
      const tree: FileTree = {
        files: new Set(['packages/shared/utils.ts', 'packages/foo/src/index.ts']),
        directories: new Set(['packages', 'packages/shared', 'packages/foo', 'packages/foo/src']),
        basePath: '/project'
      };

      const pattern: Pattern = {
        value: '../shared',
        type: PatternType.PATH,
        line: 1
      };

      const result = validatePattern(pattern, tree, { configBasePath: 'packages/foo' });
      expect(result.valid).toBe(true);
    });

    it('should not modify absolute paths', () => {
      const tree: FileTree = {
        files: new Set(['/absolute/path/file.ts']),
        directories: new Set(['/absolute', '/absolute/path']),
        basePath: '/project'
      };

      const pattern: Pattern = {
        value: '/absolute/path/file.ts',
        type: PatternType.PATH,
        line: 1
      };

      const result = validatePattern(pattern, tree, { configBasePath: 'packages/foo' });
      expect(result.valid).toBe(true);
    });

    it('should handle current directory reference', () => {
      const tree: FileTree = {
        files: new Set(['packages/foo/index.ts']),
        directories: new Set(['packages', 'packages/foo']),
        basePath: '/project'
      };

      const pattern: Pattern = {
        value: './index.ts',
        type: PatternType.PATH,
        line: 1
      };

      const result = validatePattern(pattern, tree, { configBasePath: 'packages/foo' });
      expect(result.valid).toBe(true);
    });
  });

  describe('regex patterns in a config inside a subdirectory', () => {
    const tree: FileTree = {
      files: new Set(['sub/x.pb.rb', 'sub/docs/a.md', 'other/y.txt', 'abc/docs/b.md']),
      directories: new Set(['sub', 'sub/docs', 'other', 'abc', 'abc/docs']),
      basePath: '/project'
    };
    const isValid = (value: string) =>
      validatePattern({ value, type: PatternType.REGEX, line: 1 }, tree, { configBasePath: 'sub' })
        .valid;

    it('should match an unanchored regex against a file below the config dir', () => {
      expect(isValid('\\.pb\\.rb$')).toBe(true);
    });

    it('should match an anchored regex against the path relative to the config dir', () => {
      expect(isValid('^docs/')).toBe(true);
    });

    it('should match an anchored regex against the path relative to the scan root', () => {
      expect(isValid('^other/')).toBe(true);
    });

    it('should not match an anchored regex against a file outside the config dir', () => {
      expect(isValid('^docs/b\\.md$')).toBe(false);
    });

    it('should report a regex that matches no file', () => {
      expect(isValid('\\.nothing$')).toBe(false);
    });

    it('should match the resolved value instead of the raw value', () => {
      const pattern: Pattern = {
        value: '\\.nothing$',
        resolvedValue: '^docs/',
        type: PatternType.REGEX,
        line: 1
      };

      expect(validatePattern(pattern, tree, { configBasePath: 'sub' }).valid).toBe(true);
    });
  });

  describe('default-ignored directories', () => {
    let tree: FileTree;

    beforeAll(async () => {
      const basePath = await fs.mkdtemp(path.join(os.tmpdir(), 'lostconf-'));
      await fs.mkdir(path.join(basePath, '.venv', 'lib'), { recursive: true });
      await fs.mkdir(path.join(basePath, 'sub', 'node_modules'), { recursive: true });
      await fs.writeFile(path.join(basePath, 'vendor'), '');
      tree = { files: new Set(['vendor']), directories: new Set(['sub']), basePath };
    });

    afterAll(async () => {
      await fs.rm(tree.basePath, { recursive: true, force: true });
    });

    const isValid = (value: string, type: PatternType, configBasePath?: string) =>
      validatePattern({ value, type, line: 1 }, tree, { configBasePath }).valid;

    it('should validate a glob inside an existing ignored directory', () => {
      expect(isValid('.venv/**/*', PatternType.GLOB)).toBe(true);
      expect(isValid('./.venv/lib/*.py', PatternType.GLOB)).toBe(true);
      expect(isValid('node_modules/**/*.js', PatternType.GLOB, 'sub')).toBe(true);
    });

    it('should validate a path inside an existing ignored directory', () => {
      expect(isValid('.venv/lib/missing.py', PatternType.PATH)).toBe(true);
      expect(isValid('sub/node_modules/x', PatternType.PATH)).toBe(true);
    });

    it('should validate a regex that starts with the literal path of an existing ignored directory', () => {
      expect(isValid('\\.venv/.*', PatternType.REGEX)).toBe(true);
      expect(isValid('.venv/lib/missing\\.py', PatternType.REGEX)).toBe(true);
      expect(isValid('node_modules/', PatternType.REGEX, 'sub')).toBe(true);
      expect(isValid('sub\\/node\\_modules/x', PatternType.REGEX, 'sub')).toBe(true);
    });

    it('should not read a regex escape before an ignored name as a literal path', () => {
      expect(isValid('\\node_modules/.*', PatternType.REGEX, 'sub')).toBe(false);
    });

    it('should report an invalid regex below an existing ignored directory', () => {
      const pattern: Pattern = { value: '.venv/**', type: PatternType.REGEX, line: 1 };

      expect(validatePattern(pattern, tree)).toEqual({ valid: false, reason: 'invalid_pattern' });
    });

    it('should report a value that cannot be a file name before an ignored directory', () => {
      const longName = 'a'.repeat(256);
      const value = `^(${longName}|third_party/vendor/x\\.py)$`;
      const pattern: Pattern = { value, type: PatternType.REGEX, line: 1 };

      expect(validatePattern(pattern, tree)).toEqual({ valid: false, reason: 'no_matches' });
      expect(isValid(`${longName}/vendor/x`, PatternType.PATH)).toBe(false);
      expect(isValid(`${longName}/vendor/**`, PatternType.GLOB)).toBe(false);
      expect(isValid('a\0/vendor/x', PatternType.REGEX)).toBe(false);
    });

    it('should invalidate references inside a missing ignored directory', () => {
      expect(isValid('node_modules/**/*', PatternType.GLOB)).toBe(false);
      expect(isValid('node_modules/foo', PatternType.PATH)).toBe(false);
      expect(isValid('node_modules/.*', PatternType.REGEX)).toBe(false);
      expect(isValid('.git/**/*', PatternType.GLOB, 'sub')).toBe(false);
    });

    it('should invalidate a reference below an ignored name that is a file', () => {
      expect(isValid('vendor/**/*', PatternType.GLOB)).toBe(false);
      expect(isValid('vendor/a.rb', PatternType.PATH)).toBe(false);
    });

    it('should keep a literal ! in the static base of a glob', () => {
      const pattern: Pattern = {
        value: '!.venv/**',
        type: PatternType.GLOB,
        line: 1,
        literalBang: true
      };

      expect(validatePattern(pattern, tree).valid).toBe(false);
    });

    it('should not validate a glob whose static base is above the ignored directory', () => {
      expect(isValid('**/*.py', PatternType.GLOB)).toBe(false);
      expect(isValid('*/lib/*.py', PatternType.GLOB)).toBe(false);
    });
  });
});

describe('validatePatterns', () => {
  const mockTree: FileTree = {
    files: new Set(['src/index.ts', 'README.md']),
    directories: new Set(['src']),
    basePath: '/project'
  };

  it('should return findings for stale patterns', () => {
    const patterns: Pattern[] = [
      { value: 'src/index.ts', type: PatternType.PATH, line: 1 },
      { value: 'missing.ts', type: PatternType.PATH, line: 2 },
      { value: 'lib/**/*.js', type: PatternType.GLOB, line: 3 }
    ];

    const findings = validatePatterns('.gitignore', patterns, 'gitignore', mockTree);

    expect(findings).toHaveLength(2);
    expect(findings[0].pattern).toBe('missing.ts');
    expect(findings[0].reason).toBe('file_not_found');
    expect(findings[1].pattern).toBe('lib/**/*.js');
    expect(findings[1].reason).toBe('no_matches');
  });

  it('should include parser name in findings', () => {
    const patterns: Pattern[] = [{ value: 'nonexistent', type: PatternType.PATH, line: 1 }];

    const findings = validatePatterns('.eslintignore', patterns, 'eslintignore', mockTree);

    expect(findings[0].parser).toBe('eslintignore');
  });

  describe('nested config files', () => {
    it('should resolve relative paths in nested tsconfig files', () => {
      const tree: FileTree = {
        files: new Set([
          'packages/foo/tsconfig.json',
          'packages/foo/tsconfig.app.json',
          'packages/foo/tsconfig.node.json',
          'packages/foo/src/index.ts'
        ]),
        directories: new Set(['packages', 'packages/foo', 'packages/foo/src']),
        basePath: '/project'
      };

      const patterns: Pattern[] = [
        { value: './tsconfig.app.json', type: PatternType.PATH, line: 4 },
        { value: './tsconfig.node.json', type: PatternType.PATH, line: 5 },
        { value: './missing.json', type: PatternType.PATH, line: 6 }
      ];

      const findings = validatePatterns('packages/foo/tsconfig.json', patterns, 'tsconfig', tree);

      expect(findings).toHaveLength(1);
      expect(findings[0].pattern).toBe('./missing.json');
      expect(findings[0].file).toBe('packages/foo/tsconfig.json');
    });

    it('should resolve parent directory references in nested configs', () => {
      const tree: FileTree = {
        files: new Set([
          'packages/vite/src/client/tsconfig.json',
          'packages/vite/src/types/index.d.ts',
          'packages/vite/src/node/index.ts'
        ]),
        directories: new Set([
          'packages',
          'packages/vite',
          'packages/vite/src',
          'packages/vite/src/client',
          'packages/vite/src/types',
          'packages/vite/src/node'
        ]),
        basePath: '/project'
      };

      const patterns: Pattern[] = [
        { value: '../types', type: PatternType.PATH, line: 3 },
        { value: '../node', type: PatternType.PATH, line: 4 }
      ];

      const findings = validatePatterns(
        'packages/vite/src/client/tsconfig.json',
        patterns,
        'tsconfig',
        tree
      );

      expect(findings).toHaveLength(0);
    });

    it('should handle deeply nested template configs', () => {
      const tree: FileTree = {
        files: new Set([
          'packages/create-vite/template-react-ts/tsconfig.json',
          'packages/create-vite/template-react-ts/tsconfig.app.json',
          'packages/create-vite/template-react-ts/tsconfig.node.json'
        ]),
        directories: new Set([
          'packages',
          'packages/create-vite',
          'packages/create-vite/template-react-ts'
        ]),
        basePath: '/project'
      };

      const patterns: Pattern[] = [
        { value: './tsconfig.app.json', type: PatternType.PATH, line: 4 },
        { value: './tsconfig.node.json', type: PatternType.PATH, line: 5 }
      ];

      const findings = validatePatterns(
        'packages/create-vite/template-react-ts/tsconfig.json',
        patterns,
        'tsconfig',
        tree
      );

      expect(findings).toHaveLength(0);
    });
  });
});
