import { describe, it, expect } from 'vitest';
import { jestConfigParser } from '../../src/parsers/jest.js';
import { PatternType } from '../../src/core/types.js';
import { validatePatterns } from '../../src/validator/validator.js';
import { FileTree } from '../../src/filetree/scanner.js';

const tree: FileTree = {
  files: new Set([
    'commons/src/a.test.ts',
    'commons/src/__perf__/bench.ts',
    'tests/utils/test-utils.ts',
    'src/a.test.ts',
    'setup.ts'
  ]),
  directories: new Set([
    'commons',
    'commons/src',
    'commons/src/__perf__',
    'commons/dist',
    'commons/node_modules',
    'tests',
    'tests/utils',
    'src',
    'packages',
    'packages/legacy'
  ]),
  basePath: '/project'
};

const stale = (configFile: string, content: string): string[] => {
  const patterns = jestConfigParser.parse(configFile, content);
  return validatePatterns(configFile, patterns, 'jest', tree).map((f) => `${f.line}:${f.pattern}`);
};

describe('jestConfigParser', () => {
  it('should type every ignore pattern as a regex', () => {
    const content = JSON.stringify({ testPathIgnorePatterns: ['__perf__', '/dist/'] });
    const patterns = jestConfigParser.parse('jest.config.json', content);

    expect(patterns.map((p) => p.type)).toEqual([PatternType.REGEX, PatternType.REGEX]);
  });

  it('should test ignore patterns as regexes against absolute paths', () => {
    const content = JSON.stringify({
      testPathIgnorePatterns: ['/dist/', '<rootDir>/node_modules/', '__perf__'],
      coveragePathIgnorePatterns: ['<rootDir>/dist/'],
      transformIgnorePatterns: ['/node_modules/(?!foo)'],
      watchPathIgnorePatterns: ['/build/']
    });

    expect(stale('commons/jest.config.json', content)).toEqual(['1:/build/']);
    expect(stale('jest.config.json', '{"testPathIgnorePatterns": ["/setup\\\\.ts$"]}')).toEqual([]);
  });

  it('should replace every <rootDir> in ignore patterns as text, keeping the trailing /', () => {
    const root = JSON.stringify({ testPathIgnorePatterns: ['^<rootDir>/packages/legacy/'] });
    const nested = JSON.stringify({
      testPathIgnorePatterns: ['<rootDir>/util/', '<rootDir>/missing/|<rootDir>/utils/']
    });

    expect(stale('jest.config.json', root)).toEqual([]);
    expect(stale('tests/jest.config.json', nested)).toEqual(['1:<rootDir>/util/']);
  });

  it('should test ignore patterns only against paths below the rootDir', () => {
    const content = JSON.stringify({
      testPathIgnorePatterns: ['/dist/', '/utils/', '/test-utils']
    });

    expect(stale('tests/jest.config.json', content)).toEqual(['1:/dist/']);
    expect(stale('commons/jest.config.json', content)).toEqual(['1:/utils/', '1:/test-utils']);
  });

  it('should replace <rootDir> with the config directory', () => {
    const content = JSON.stringify({
      testMatch: ['<rootDir>/src/**/*.test.ts'],
      collectCoverageFrom: ['<rootDir>/src/**/*.ts'],
      roots: ['<rootDir>/src', '<rootDir>/missing'],
      modulePathIgnorePatterns: ['<rootDir>/dist/']
    });

    expect(stale('commons/jest.config.json', content)).toEqual(['1:<rootDir>/missing']);
  });

  it('should resolve <rootDir>, roots and collectCoverageFrom through the rootDir option', () => {
    const content = JSON.stringify({
      rootDir: 'tests',
      testPathIgnorePatterns: ['<rootDir>/utils'],
      testMatch: ['<rootDir>/utils/*.ts'],
      collectCoverageFrom: ['utils/*.ts', '!utils/*.ts'],
      roots: ['utils', 'src']
    });

    expect(stale('jest.config.json', content)).toEqual(['1:src']);
  });

  it('should drop a trailing / from the rootDir option', () => {
    const current = JSON.stringify({
      rootDir: './',
      testPathIgnorePatterns: ['__perf__', '<rootDir>/commons/src/']
    });
    const tests = JSON.stringify({
      rootDir: 'tests/',
      testPathIgnorePatterns: ['<rootDir>/utils/', 'utils'],
      roots: ['<rootDir>/utils', 'utils']
    });

    expect(stale('jest.config.json', current)).toEqual([]);
    expect(stale('jest.config.json', tests)).toEqual([]);
  });

  it('should test ignore patterns only below the rootDir option', () => {
    const content = JSON.stringify({
      rootDir: 'tests',
      testPathIgnorePatterns: ['/src/', 'utils']
    });

    expect(stale('jest.config.json', content)).toEqual(['1:/src/']);
  });

  it('should keep absolute roots and collectCoverageFrom values when the rootDir option is set', () => {
    const content = JSON.stringify({
      rootDir: 'tests',
      collectCoverageFrom: ['/utils/*.ts'],
      roots: ['/utils']
    });

    expect(stale('jest.config.json', content)).toEqual(['1:/utils/*.ts', '1:/utils']);
  });

  it('should report the line of values with JSON escapes', () => {
    const content = '{\n  "testEnvironment": "node",\n  "testRegex": "\\\\.spec\\\\.ts$"\n}\n';
    const patterns = jestConfigParser.parse('jest.config.json', content);

    expect(patterns).toMatchObject([{ value: '\\.spec\\.ts$', line: 3, column: 16 }]);
  });
});
