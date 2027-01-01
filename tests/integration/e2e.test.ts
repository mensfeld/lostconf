/**
 * End-to-end integration tests
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createEngine } from '../../src/core/engine.js';
import { discoverConfigs } from '../../src/core/discovery.js';
import { getBuiltinParsers } from '../../src/parsers/index.js';
import type { Parser } from '../../src/plugin/types.js';
import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import { dirname } from 'path';
import { execFileSync } from 'child_process';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

describe('End-to-End Integration Tests', () => {
  const testDir = path.join(__dirname, '../temp-test-dir');

  beforeEach(async () => {
    // Create test directory
    await fs.mkdir(testDir, { recursive: true });
  });

  afterEach(async () => {
    // Clean up test directory
    await fs.rm(testDir, { recursive: true, force: true });
  });

  const run = async () => {
    const engine = createEngine(getBuiltinParsers(), {
      paths: [testDir],
      verbose: false
    });
    return engine.run();
  };

  const configPaths = async () =>
    (await discoverConfigs(getBuiltinParsers(), { paths: [testDir] })).map((c) => c.path);

  const touch = async (file: string) => {
    await fs.mkdir(path.dirname(path.join(testDir, file)), { recursive: true });
    await fs.writeFile(path.join(testDir, file), '');
  };

  const writeRubocop = async (dir: string, excludes: string[]) => {
    await fs.writeFile(
      path.join(dir, '.rubocop.yml'),
      `AllCops:\n  Exclude:\n${excludes.map((e) => `    - ${e}`).join('\n')}\n`
    );
  };

  // The files map of `mix credo gen.config`, verbatim
  const credoDefaultConfig = `%{configs: [%{
  name: "default",
  files: %{
    included: [
      "lib/",
      "src/",
      "test/",
      "web/",
      "apps/*/lib/",
      "apps/*/src/",
      "apps/*/test/",
      "apps/*/web/"
    ],
    excluded: [~r"/_build/", ~r"/deps/", ~r"/node_modules/"]
  }
}]}`;

  const touchCredoDefaultProject = async () => {
    for (const file of [
      'lib/a.ex',
      'src/a.ex',
      'test/a_test.exs',
      'web/a.ex',
      'apps/web/lib/web.ex',
      'apps/web/src/web.ex',
      'apps/web/test/web_test.exs',
      'apps/web/web/web.ex',
      '_build/a',
      'deps/jason/mix.exs',
      'node_modules/a'
    ]) {
      await touch(file);
    }
  };

  it('should detect stale patterns in .gitignore', async () => {
    // Create .gitignore with stale patterns
    await fs.writeFile(
      path.join(testDir, '.gitignore'),
      `node_modules
dist
legacy-folder-that-does-not-exist
*.log`
    );

    // Create some files
    await fs.mkdir(path.join(testDir, 'node_modules'), { recursive: true });
    await fs.mkdir(path.join(testDir, 'dist'), { recursive: true });
    await fs.writeFile(path.join(testDir, 'app.log'), 'test');

    const parsers = getBuiltinParsers();
    const engine = createEngine(parsers, {
      paths: [testDir],
      verbose: false
    });

    const result = await engine.run();

    expect(result.findings.length).toBeGreaterThan(0);
    const stalePaths = result.findings.map((f) => f.pattern);
    expect(stalePaths).toContain('legacy-folder-that-does-not-exist');
  });

  it('should detect stale patterns in biome.json', async () => {
    // Create biome.json with stale patterns
    await fs.writeFile(
      path.join(testDir, 'biome.json'),
      JSON.stringify(
        {
          files: {
            ignore: ['dist', 'build', 'non-existent/**']
          }
        },
        null,
        2
      )
    );

    await fs.mkdir(path.join(testDir, 'dist'), { recursive: true });

    const parsers = getBuiltinParsers();
    const engine = createEngine(parsers, {
      paths: [testDir],
      verbose: false
    });

    const result = await engine.run();

    expect(result.findings.length).toBeGreaterThan(0);
    const stalePaths = result.findings.map((f) => f.pattern);
    expect(stalePaths).toContain('build');
    expect(stalePaths).toContain('non-existent/**');
  });

  it('should detect stale patterns in .flake8', async () => {
    // Create .flake8 with stale patterns
    await fs.writeFile(
      path.join(testDir, '.flake8'),
      `[flake8]
exclude =
    .git,
    __pycache__,
    old_directory,
    *.pyc`
    );

    await fs.mkdir(path.join(testDir, '.git'), { recursive: true });

    const parsers = getBuiltinParsers();
    const engine = createEngine(parsers, {
      paths: [testDir],
      verbose: false
    });

    const result = await engine.run();

    expect(result.findings.length).toBeGreaterThan(0);
    const stalePaths = result.findings.map((f) => f.pattern);
    expect(stalePaths).toContain('__pycache__');
    expect(stalePaths).toContain('old_directory');
    expect(stalePaths).toContain('*.pyc');
  });

  it('should report a stale pyproject.toml value at its own key', async () => {
    await fs.writeFile(
      path.join(testDir, 'pyproject.toml'),
      `[project]
name = "ghost"

[tool.coverage.run]
source = ["ghost"]
`
    );
    await touch('real/a.py');

    const findings = (await run()).findings;

    expect(findings.map((f) => [f.pattern, f.line])).toEqual([['ghost', 5]]);
  });

  it('should not report credo ~R sigils as stale paths', async () => {
    await touch('deps/jason/mix.exs');
    await fs.writeFile(
      path.join(testDir, '.credo.exs'),
      '%{configs: [%{files: %{excluded: [~R"/deps/", ~R/deps/, ~R{deps/}]}}]}'
    );

    const findings = (await run()).findings;

    expect(findings.filter((f) => f.parser === 'credo')).toEqual([]);
  });

  it('should not report the credo gen.config default files as stale', async () => {
    await touchCredoDefaultProject();
    await fs.mkdir(path.join(testDir, 'config'), { recursive: true });
    await fs.writeFile(path.join(testDir, 'config/.credo.exs'), credoDefaultConfig);

    const findings = (await run()).findings;

    expect(findings.filter((f) => f.parser === 'credo')).toEqual([]);
  });

  it('should not report the credo gen.config default files in a root config as stale', async () => {
    await touchCredoDefaultProject();
    await fs.writeFile(path.join(testDir, '.credo.exs'), credoDefaultConfig);

    const findings = (await run()).findings;

    expect(findings.filter((f) => f.parser === 'credo')).toEqual([]);
  });

  it('should report a credo files path that exists only under the config directory as stale', async () => {
    await touch('config/lib/x.ex');
    await fs.writeFile(
      path.join(testDir, 'config/.credo.exs'),
      '%{configs: [%{files: %{included: ["lib/"]}}]}'
    );

    const findings = (await run()).findings.filter((f) => f.parser === 'credo');

    expect(findings.map((f) => [f.pattern, f.reason])).toEqual([['lib/', 'file_not_found']]);
  });

  it('should match a credo files glob without a slash only in the project directory', async () => {
    await touch('lib/a.ex');
    await fs.mkdir(path.join(testDir, 'config'), { recursive: true });
    await fs.writeFile(
      path.join(testDir, 'config/.credo.exs'),
      '%{configs: [%{files: %{included: ["*.ex"]}}]}'
    );

    expect(
      (await run()).findings.filter((f) => f.parser === 'credo').map((f) => f.pattern)
    ).toEqual(['*.ex']);

    await touch('root.ex');

    expect((await run()).findings.filter((f) => f.parser === 'credo')).toEqual([]);
  });

  it('should not report findings for valid patterns', async () => {
    // Create config with all valid patterns
    await fs.writeFile(path.join(testDir, '.gitignore'), `*.log`);

    // Create matching file
    await fs.writeFile(path.join(testDir, 'app.log'), 'test');

    const parsers = getBuiltinParsers();
    const engine = createEngine(parsers, {
      paths: [testDir],
      verbose: false
    });

    const result = await engine.run();

    expect(result.findings).toHaveLength(0);
    expect(result.summary.total).toBe(0);
  });

  it('should handle multiple config files in one scan', async () => {
    // Create multiple config files
    await fs.writeFile(path.join(testDir, '.gitignore'), `stale-gitignore-pattern`);

    await fs.writeFile(path.join(testDir, '.prettierignore'), `stale-prettier-pattern`);

    const parsers = getBuiltinParsers();
    const engine = createEngine(parsers, {
      paths: [testDir],
      verbose: false
    });

    const result = await engine.run();

    expect(result.findings.length).toBe(2);
    expect(result.summary.files).toBe(2);

    const patterns = result.findings.map((f) => f.pattern);
    expect(patterns).toContain('stale-gitignore-pattern');
    expect(patterns).toContain('stale-prettier-pattern');
  });

  it('should respect include option', async () => {
    await fs.writeFile(path.join(testDir, '.gitignore'), `stale-pattern`);
    await fs.writeFile(path.join(testDir, '.prettierignore'), `another-stale-pattern`);

    const parsers = getBuiltinParsers();
    const engine = createEngine(parsers, {
      paths: [testDir],
      include: ['**/.gitignore'],
      verbose: false
    });

    const result = await engine.run();

    // Should only check .gitignore
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0].pattern).toBe('stale-pattern');
  });

  it('should respect exclude option', async () => {
    await fs.writeFile(path.join(testDir, '.gitignore'), `stale-pattern`);
    await fs.writeFile(path.join(testDir, '.prettierignore'), `another-stale-pattern`);

    const parsers = getBuiltinParsers();
    const engine = createEngine(parsers, {
      paths: [testDir],
      exclude: ['**/.gitignore'],
      verbose: false
    });

    const result = await engine.run();

    // Should only check .prettierignore
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0].pattern).toBe('another-stale-pattern');
  });

  it('should handle nested directories', async () => {
    // Create nested structure
    const srcDir = path.join(testDir, 'src');
    const libDir = path.join(testDir, 'lib');
    await fs.mkdir(srcDir, { recursive: true });
    await fs.mkdir(libDir, { recursive: true });

    await fs.writeFile(path.join(srcDir, '.eslintignore'), `stale-in-src`);
    await fs.writeFile(path.join(libDir, '.eslintignore'), `stale-in-lib`);

    const parsers = getBuiltinParsers();
    const engine = createEngine(parsers, {
      paths: [testDir],
      verbose: false
    });

    const result = await engine.run();

    expect(result.findings).toHaveLength(2);
    const patterns = result.findings.map((f) => f.pattern);
    expect(patterns).toContain('stale-in-src');
    expect(patterns).toContain('stale-in-lib');
  });

  it('should validate glob patterns correctly', async () => {
    await fs.writeFile(
      path.join(testDir, '.gitignore'),
      `*.test.js
**/*.spec.js
src/**/*.tmp`
    );

    // Create matching files
    await fs.mkdir(path.join(testDir, 'src'), { recursive: true });
    await fs.writeFile(path.join(testDir, 'app.test.js'), 'test');
    await fs.writeFile(path.join(testDir, 'src', 'file.tmp'), 'tmp');

    const parsers = getBuiltinParsers();
    const engine = createEngine(parsers, {
      paths: [testDir],
      verbose: false
    });

    const result = await engine.run();

    // **/*.spec.js has no matches (stale)
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0].pattern).toBe('**/*.spec.js');
  });

  describe('ignore file syntax', () => {
    it('should resolve anchored, trailing-slash and escaped patterns', async () => {
      await fs.writeFile(path.join(testDir, 'CHANGELOG.md'), '');
      await fs.mkdir(path.join(testDir, 'docs'));
      await fs.writeFile(path.join(testDir, 'docs', 'a.md'), '');
      await fs.writeFile(path.join(testDir, '#notes.md'), '');
      await fs.writeFile(path.join(testDir, '!bang.md'), '');
      await fs.writeFile(
        path.join(testDir, '.remarkignore'),
        '/CHANGELOG.md\ndocs/\n\\#notes.md\n\\!bang.md\n'
      );

      const result = await run();

      expect(result.findings).toHaveLength(0);
    });

    it('should anchor a leading / to the ignore file directory', async () => {
      await fs.mkdir(path.join(testDir, 'sub'));
      await fs.writeFile(path.join(testDir, 'sub', 'a.txt'), '');
      await fs.writeFile(path.join(testDir, 'sub', '.gitignore'), '/a.txt\n');

      const result = await run();

      expect(result.findings).toHaveLength(0);
    });

    it('should match an anchored glob in a root ignore file at the root only', async () => {
      await fs.mkdir(path.join(testDir, 'sub'));
      await fs.writeFile(path.join(testDir, 'sub', 'x.md'), '');
      await fs.writeFile(path.join(testDir, '.remarkignore'), '/*.md\n');

      const result = await run();

      expect(result.findings).toHaveLength(1);
      expect(result.findings[0].pattern).toBe('*.md');
    });

    it('should match an escaped leading ! in a glob literally', async () => {
      await fs.writeFile(path.join(testDir, 'x.md'), '');
      await fs.writeFile(path.join(testDir, '.remarkignore'), '\\!*.md\n');

      expect((await run()).findings).toHaveLength(1);

      await fs.writeFile(path.join(testDir, '!a.md'), '');

      expect((await run()).findings).toHaveLength(0);
    });

    it('should not match a file with a trailing slash pattern', async () => {
      await fs.writeFile(path.join(testDir, 'docs'), '');
      await fs.writeFile(path.join(testDir, '.remarkignore'), 'docs/\n');

      const result = await run();

      expect(result.findings).toHaveLength(1);
    });

    it('should report a missing anchored pattern', async () => {
      await fs.writeFile(path.join(testDir, '.remarkignore'), '/missing.md\n');

      const result = await run();

      expect(result.findings).toHaveLength(1);
      expect(result.findings[0].pattern).toBe('missing.md');
    });
  });

  describe('ignore file depth and directories', () => {
    it('should match a name without / at any depth', async () => {
      await touch('docs/NOTES.md');
      await fs.writeFile(path.join(testDir, '.remarkignore'), 'NOTES.md\n');

      expect((await run()).findings).toHaveLength(0);
    });

    it('should match a glob without / at any depth below a nested ignore file', async () => {
      await touch('sub/deep/x.log');
      await fs.writeFile(path.join(testDir, 'sub', '.gitignore'), '*.log\n');

      expect((await run()).findings).toHaveLength(0);
    });

    it('should match a directory name with a trailing / at any depth', async () => {
      await touch('a/logs/x.txt');
      await touch('b/cache');
      await fs.writeFile(path.join(testDir, '.remarkignore'), 'logs/\ncache/\n');

      const result = await run();

      expect(result.findings.map((f) => f.pattern)).toEqual(['cache/']);
    });

    it('should match globs against directories', async () => {
      await touch('spec/fixtures/a.md');
      await touch('spec/unit/a.md');
      await fs.writeFile(path.join(testDir, '.remarkignore'), '**/fixtures\nspec/*\n');

      expect((await run()).findings).toHaveLength(0);
    });

    it('should match .dockerignore globs against directories', async () => {
      await touch('tmp/cache/a.bin');
      await fs.writeFile(path.join(testDir, '.dockerignore'), 'tmp/*\n');

      expect((await run()).findings).toHaveLength(0);
    });

    it('should keep .dockerignore names at the build context root', async () => {
      await touch('deep/secret.txt');
      await fs.writeFile(path.join(testDir, '.dockerignore'), 'secret.txt\n');

      expect((await run()).findings).toHaveLength(1);
    });

    it('should match .dockerignore globs from the build context root only', async () => {
      await touch('a/tmp/x');
      await touch('b/x.log');
      await fs.writeFile(path.join(testDir, '.dockerignore'), 'tm*\ntm?/\n*.log\n');

      expect((await run()).findings.map((f) => f.pattern)).toEqual(['tm*', 'tm?/', '*.log']);
    });

    it('should match a glob with a trailing / against directories only', async () => {
      await touch('a/buildx');
      await fs.writeFile(path.join(testDir, '.remarkignore'), 'build*/\n');

      expect((await run()).findings).toHaveLength(1);
    });

    it('should match a name only below the ignore file directory', async () => {
      await touch('other/NOTES.md');
      await touch('sub/a.md');
      await fs.writeFile(path.join(testDir, 'sub', '.gitignore'), 'NOTES.md\n');

      expect((await run()).findings).toHaveLength(1);
    });

    it('should match a name only as a whole path segment', async () => {
      await touch('docs/NOTES.md');
      await fs.writeFile(path.join(testDir, '.remarkignore'), 'TES.md\n');

      expect((await run()).findings).toHaveLength(1);
    });

    it('should report a missing name', async () => {
      await touch('docs/a.md');
      await fs.writeFile(path.join(testDir, '.remarkignore'), 'MISSING.md\n\\!*.md\n');

      expect((await run()).findings.map((f) => f.pattern)).toEqual(['MISSING.md', '!*.md']);
    });

    it.each([
      '.prettierignore',
      '.eslintignore',
      '.stylelintignore',
      '.alexignore',
      '.markdownlintignore'
    ])('should match %s names at any depth and globs against directories', async (file) => {
      await touch('docs/NOTES.md');
      await touch('spec/fixtures/a.md');
      await fs.writeFile(path.join(testDir, file), 'NOTES.md\n**/fixtures\nMISSING.md\n');

      expect((await run()).findings.map((f) => f.pattern)).toEqual(['MISSING.md']);
    });

    it('should not match directories for other parsers', async () => {
      await touch('spec/unit/a_spec.rb');
      await fs.writeFile(
        path.join(testDir, '.rubocop.yml'),
        'AllCops:\n  Exclude:\n    - spec/*\n'
      );

      expect((await run()).findings).toHaveLength(1);
    });

    it.each(['.gitignore', '.dockerignore', '.prettierignore'])(
      'should report a trailing /** glob in %s as stale when the name is a file',
      async (file) => {
        await touch('foo');
        await fs.writeFile(path.join(testDir, file), 'foo/**\n');

        expect((await run()).findings.map((f) => f.pattern)).toEqual(['foo/**']);
      }
    );

    it('should match a trailing /** glob against the content of the directory', async () => {
      await touch('foo/a.txt');
      await fs.writeFile(path.join(testDir, '.gitignore'), 'foo/**\n');

      expect((await run()).findings).toHaveLength(0);
    });

    it('should report anchored and prefixed trailing /** globs as stale when the name is a file', async () => {
      await touch('foo');
      await touch('a/foo');
      await touch('x/foo');
      await fs.writeFile(path.join(testDir, '.gitignore'), '/foo/**\na/foo/**\n**/foo/**\n');

      expect((await run()).findings.map((f) => f.pattern)).toEqual([
        'foo/**',
        'a/foo/**',
        '**/foo/**'
      ]);
    });

    it('should report a trailing /** glob in a nested ignore file as stale when the name is a file', async () => {
      await touch('sub/foo');
      await fs.writeFile(path.join(testDir, 'sub', '.gitignore'), 'foo/**\n');

      expect((await run()).findings.map((f) => f.pattern)).toEqual(['foo/**']);
    });

    it('should not require a negated trailing /** glob to match', async () => {
      await touch('foo');
      await fs.writeFile(path.join(testDir, '.gitignore'), '!foo/**\n');

      expect((await run()).findings).toHaveLength(0);
    });

    it('should match a single-star glob only against the content of the directory', async () => {
      await touch('foo');
      await fs.writeFile(path.join(testDir, '.gitignore'), 'foo/*\n');

      expect((await run()).findings.map((f) => f.pattern)).toEqual(['foo/*']);
    });

    it('should match a trailing /** glob against a default-ignored directory', async () => {
      await touch('node_modules/x/i.js');
      await fs.writeFile(path.join(testDir, '.gitignore'), '**/node_modules/**\n');

      expect((await run()).findings).toHaveLength(0);
    });

    it('should match a trailing /** glob against a nested default-ignored directory', async () => {
      await touch('pkg/a/node_modules/x/i.js');
      await fs.writeFile(path.join(testDir, '.gitignore'), '**/node_modules/**\n');

      expect((await run()).findings).toHaveLength(0);
    });

    it('should match a prefixed trailing /** glob against a default-ignored directory', async () => {
      await touch('packages/app/dist/bundle.js');
      await fs.writeFile(path.join(testDir, '.gitignore'), 'packages/*/dist/**\n');

      expect((await run()).findings).toHaveLength(0);
    });

    it('should match a trailing /** glob in a nested ignore file against a default-ignored directory', async () => {
      await touch('sub/a/__pycache__/x.pyc');
      await fs.writeFile(path.join(testDir, 'sub', '.gitignore'), '**/__pycache__/**\n');

      expect((await run()).findings).toHaveLength(0);
    });

    it('should match a trailing /** glob against a symlink to a directory', async () => {
      await touch('real/a.txt');
      await fs.symlink('real', path.join(testDir, 'link'));
      await fs.writeFile(path.join(testDir, '.gitignore'), 'link/**\n');

      expect((await run()).findings).toHaveLength(0);
    });

    it('should match a trailing /**/ glob against the content of the directory', async () => {
      await touch('foo/a.txt');
      await fs.writeFile(path.join(testDir, '.gitignore'), 'foo/**/\n');

      expect((await run()).findings).toHaveLength(0);
    });
  });

  describe('symlinks', () => {
    it('should treat a symlink to a file as present', async () => {
      await fs.writeFile(path.join(testDir, 'real.rb'), '');
      await fs.symlink('real.rb', path.join(testDir, 'link.rb'));
      await writeRubocop(testDir, ['link.rb']);

      const result = await run();

      expect(result.findings).toHaveLength(0);
    });

    it('should treat a path through a directory symlink as present', async () => {
      await fs.mkdir(path.join(testDir, 'real'));
      await fs.writeFile(path.join(testDir, 'real', 'a.rb'), '');
      await fs.symlink('real', path.join(testDir, 'linked'));
      await writeRubocop(testDir, ['linked', 'linked/a.rb']);

      const result = await run();

      expect(result.findings).toHaveLength(0);
    });

    it('should match a trailing slash through a directory symlink to directories only', async () => {
      await fs.mkdir(path.join(testDir, 'real', 'sub'), { recursive: true });
      await fs.writeFile(path.join(testDir, 'real', 'a.rb'), '');
      await fs.symlink('real', path.join(testDir, 'linked'));
      await writeRubocop(testDir, ['linked/', 'linked/sub/', 'linked/a.rb/']);

      const result = await run();

      expect(result.findings.map((f) => f.pattern)).toEqual(['linked/a.rb/']);
    });

    it('should report a path through a directory symlink whose target is missing', async () => {
      await fs.mkdir(path.join(testDir, 'real'));
      await fs.symlink('real', path.join(testDir, 'linked'));
      await writeRubocop(testDir, ['linked/missing.rb']);

      const result = await run();

      expect(result.findings).toHaveLength(1);
      expect(result.findings[0].pattern).toBe('linked/missing.rb');
    });

    it('should report a dangling symlink as stale', async () => {
      await fs.symlink('nothing.rb', path.join(testDir, 'gone.rb'));
      await writeRubocop(testDir, ['gone.rb']);

      const result = await run();

      expect(result.findings).toHaveLength(1);
      expect(result.findings[0].pattern).toBe('gone.rb');
    });

    it('should find a config once when a directory symlink points to its directory', async () => {
      await fs.mkdir(path.join(testDir, 'real'));
      await fs.writeFile(path.join(testDir, 'real', 'a.rb'), '');
      await writeRubocop(path.join(testDir, 'real'), ['a.rb']);
      await fs.symlink('real', path.join(testDir, 'linked'));

      expect(await configPaths()).toEqual(['real/.rubocop.yml']);
      expect((await run()).findings).toHaveLength(0);
    });

    it('should not loop on a symlink cycle', async () => {
      await fs.mkdir(path.join(testDir, 'a'));
      await fs.symlink('..', path.join(testDir, 'a', 'up'));
      await fs.writeFile(path.join(testDir, 'real.rb'), '');
      await writeRubocop(testDir, ['real.rb']);

      expect(await configPaths()).toEqual(['.rubocop.yml']);
      expect((await run()).findings).toHaveLength(0);
    });

    it('should discover a config file that is a symlink to a file', async () => {
      await fs.writeFile(path.join(testDir, 'real.rb'), '');
      await writeRubocop(testDir, ['real.rb', 'missing.rb']);
      await fs.rename(path.join(testDir, '.rubocop.yml'), path.join(testDir, 'shared.yml'));
      await fs.symlink('shared.yml', path.join(testDir, '.rubocop.yml'));

      expect(await configPaths()).toEqual(['.rubocop.yml']);
      const result = await run();
      expect(result.findings.map((f) => f.pattern)).toEqual(['missing.rb']);
    });

    it('should not discover a config symlink to a FIFO', async () => {
      execFileSync('mkfifo', [path.join(testDir, 'pipe')]);
      await fs.symlink('pipe', path.join(testDir, '.rubocop.yml'));

      expect(await configPaths()).toEqual([]);
      expect((await run()).findings).toHaveLength(0);
    });

    it('should report a path too long for the file system through a directory symlink as stale', async () => {
      await fs.mkdir(path.join(testDir, 'real'));
      await fs.writeFile(path.join(testDir, 'real', 'a.rb'), '');
      await fs.symlink('real', path.join(testDir, 'link'));
      const tooLong = `link/${'x'.repeat(256)}/`;
      await fs.writeFile(path.join(testDir, '.gitignore'), `${tooLong}\n`);

      const result = await run();

      expect(result.errors ?? []).toEqual([]);
      expect(result.findings.map((f) => f.pattern)).toEqual([tooLong]);
    });

    it('should report a path behind a symlink loop through a directory symlink as stale', async () => {
      await fs.mkdir(path.join(testDir, 'real'));
      await fs.symlink('loop', path.join(testDir, 'real', 'loop'));
      await fs.symlink('real', path.join(testDir, 'link'));
      await fs.writeFile(path.join(testDir, '.gitignore'), 'link/loop\ngone.txt\n');

      const result = await run();

      expect(result.errors ?? []).toEqual([]);
      expect(result.findings.map((f) => f.pattern)).toEqual(['link/loop', 'gone.txt']);
    });

    it('should report paths behind a looping default-ignored symlink as stale', async () => {
      await fs.symlink('node_modules', path.join(testDir, 'node_modules'));
      await fs.writeFile(
        path.join(testDir, '.gitignore'),
        'node_modules/\nnode_modules/**/*.js\ngone.txt\n'
      );

      const result = await run();

      expect(result.errors ?? []).toEqual([]);
      expect(result.findings.map((f) => f.pattern)).toEqual([
        'node_modules/',
        'node_modules/**/*.js',
        'gone.txt'
      ]);
    });
  });

  describe('default-ignored directories', () => {
    it('should treat references inside an existing ignored directory as present', async () => {
      await touch('.venv/lib/a.py');
      await touch('vendor/bundle/a.rb');
      await writeRubocop(testDir, ['.venv/**/*', 'vendor/**/*', 'node_modules/foo']);
      await fs.mkdir(path.join(testDir, 'node_modules'));

      expect((await run()).findings).toHaveLength(0);
    });

    it('should report a glob inside a missing ignored directory', async () => {
      await writeRubocop(testDir, ['.venv/**/*']);

      expect((await run()).findings.map((f) => f.pattern)).toEqual(['.venv/**/*']);
    });

    it('should treat a reference inside a nested ignored directory as present', async () => {
      await touch('sub/node_modules/x/a.js');
      await writeRubocop(testDir, ['sub/node_modules/x', 'sub/node_modules/**/*.js']);

      expect((await run()).findings).toHaveLength(0);
    });

    it('should resolve an ignored directory relative to a nested config', async () => {
      await touch('sub/vendor/a.rb');
      await writeRubocop(path.join(testDir, 'sub'), ['vendor/**/*']);
      await writeRubocop(testDir, ['vendor/**/*']);

      const findings = (await run()).findings;
      expect(findings.map((f) => `${f.file}:${f.pattern}`)).toEqual(['.rubocop.yml:vendor/**/*']);
    });

    it('should treat an any-depth name that matches only a nested ignored directory as present', async () => {
      await fs.mkdir(path.join(testDir, 'pkg', 'node_modules'), { recursive: true });
      await fs.writeFile(path.join(testDir, '.gitignore'), 'node_modules\nnode_modules/\n');

      expect((await run()).findings).toHaveLength(0);
    });

    it('should report a directory-only ignored name that matches only a file', async () => {
      await touch('pkg/node_modules');
      await fs.writeFile(path.join(testDir, '.gitignore'), 'node_modules/\n');

      expect((await run()).findings.map((f) => f.pattern)).toEqual(['node_modules/']);
    });

    it('should report an any-depth ignored directory name that matches nothing', async () => {
      await touch('pkg/index.js');
      await fs.writeFile(path.join(testDir, '.gitignore'), 'node_modules\n');

      expect((await run()).findings.map((f) => f.pattern)).toEqual(['node_modules']);
    });

    it('should treat a .git file of a worktree or submodule as present', async () => {
      await fs.writeFile(path.join(testDir, '.git'), 'gitdir: ../repo/.git/worktrees/a\n');
      await fs.mkdir(path.join(testDir, 'sub'));
      await fs.writeFile(path.join(testDir, 'sub', '.git'), 'gitdir: ../.git/modules/sub\n');
      await fs.writeFile(
        path.join(testDir, '.gitignore'),
        '.git\n/.git\nsub/.git\n**/.git\n.gi?\n'
      );

      expect((await run()).findings).toHaveLength(0);
    });

    it.each(['node_modules', 'vendor', '.venv', 'linked'])(
      'should treat a nested %s symlink to a directory as present',
      async (name) => {
        await touch('real/a.js');
        await touch('pkg/b.js');
        await fs.symlink('../real', path.join(testDir, 'pkg', name));
        await fs.writeFile(path.join(testDir, '.gitignore'), `${name}\n${name}/\n/${name}\n`);

        expect((await run()).findings.map((f) => f.pattern)).toEqual([name]);
      }
    );

    it.each(['build', 'linked'])(
      'should treat a nested %s symlink to a file as a file',
      async (name) => {
        await touch('real/a.js');
        await touch('pkg/b.js');
        await fs.symlink('../real/a.js', path.join(testDir, 'pkg', name));
        await fs.writeFile(path.join(testDir, '.gitignore'), `${name}\n${name}/\n`);

        expect((await run()).findings.map((f) => f.pattern)).toEqual([`${name}/`]);
      }
    );

    it.each(['dist', 'linked'])(
      'should report a nested %s symlink whose target is missing',
      async (name) => {
        await touch('pkg/b.js');
        await fs.symlink('../missing', path.join(testDir, 'pkg', name));
        await fs.writeFile(path.join(testDir, '.gitignore'), `${name}\n${name}/\n`);

        expect((await run()).findings.map((f) => f.pattern)).toEqual([name, `${name}/`]);
      }
    );

    it('should not discover configs behind a symlink with an ignored name', async () => {
      await touch('real/a.rb');
      await writeRubocop(path.join(testDir, 'real'), ['a.rb']);
      await fs.mkdir(path.join(testDir, 'pkg'));
      await fs.symlink('../real', path.join(testDir, 'pkg', 'node_modules'));

      expect(await configPaths()).toEqual(['real/.rubocop.yml']);
    });

    it('should treat a .git symlink to a gitdir file as present', async () => {
      await fs.writeFile(path.join(testDir, 'gitdir'), 'gitdir: ../repo/.git/worktrees/a\n');
      await fs.symlink('gitdir', path.join(testDir, '.git'));
      await fs.writeFile(path.join(testDir, '.gitignore'), '.git\n/.git\n');

      expect((await run()).findings).toHaveLength(0);
    });

    it('should report directory references to a .git file', async () => {
      await fs.writeFile(path.join(testDir, '.git'), 'gitdir: ../repo/.git/worktrees/a\n');
      await fs.writeFile(path.join(testDir, '.gitignore'), '.git/\n.git/config\n');

      expect((await run()).findings.map((f) => f.pattern)).toEqual(['.git/', '.git/config']);
    });

    it('should treat a .git directory as present', async () => {
      await touch('.git/config');
      await fs.writeFile(path.join(testDir, '.gitignore'), '.git\n.git/\n.git/config\n');

      expect((await run()).findings).toHaveLength(0);
    });

    it('should report a .git reference when there is no .git', async () => {
      await touch('sub/a.js');
      await fs.writeFile(path.join(testDir, '.gitignore'), '.git\n');

      expect((await run()).findings.map((f) => f.pattern)).toEqual(['.git']);
    });

    it('should not change a glob whose static base is above an ignored directory', async () => {
      await touch('.venv/lib/a.py');
      await writeRubocop(testDir, ['"**/*.py"']);

      expect((await run()).findings.map((f) => f.pattern)).toEqual(['**/*.py']);
    });

    it('should not check configs inside a vendored bundle', async () => {
      const gem = path.join(testDir, 'vendor/bundle/ruby/3.4.0/gems/x');
      await fs.mkdir(gem, { recursive: true });
      await fs.writeFile(
        path.join(gem, '.pre-commit-config.yaml'),
        'repos:\n  - repo: local\n    hooks:\n      - id: x\n        exclude: ^docs/\n'
      );
      await writeRubocop(gem, ['/home/ci/fake/**/*']);

      expect(await configPaths()).toEqual([]);
      expect((await run()).findings).toHaveLength(0);
    });

    it('should not check configs inside a virtualenv', async () => {
      const pkg = path.join(testDir, '.venv/lib/python3.12/site-packages/x');
      await fs.mkdir(pkg, { recursive: true });
      await writeRubocop(pkg, ['/home/ci/fake/**/*']);

      expect(await configPaths()).toEqual([]);
      expect((await run()).findings).toHaveLength(0);
    });

    it('should not check configs inside nested ignored directories', async () => {
      const gem = path.join(testDir, 'packages/app/vendor/bundle/ruby/3.4.0/gems/x');
      const pkg = path.join(testDir, 'svc/.venv/lib/python3.12/site-packages/x');
      await fs.mkdir(gem, { recursive: true });
      await fs.mkdir(pkg, { recursive: true });
      await writeRubocop(gem, ['/home/ci/fake/**/*']);
      await writeRubocop(pkg, ['/home/ci/fake/**/*']);

      expect(await configPaths()).toEqual([]);
      expect((await run()).findings).toHaveLength(0);
    });
  });

  describe('regex patterns', () => {
    it('should treat a regex that matches a file as valid', async () => {
      await touch('lib/old_1.rb');
      await writeRubocop(testDir, ['!ruby/regexp /^lib\\/old_\\d+\\.rb$/']);

      expect((await run()).findings).toHaveLength(0);
    });

    it('should report a regex that matches no file', async () => {
      await touch('lib/new.rb');
      await writeRubocop(testDir, ['!ruby/regexp /^lib\\/old_\\d+\\.rb$/']);

      const findings = (await run()).findings;
      expect(findings.map((f) => [f.pattern, f.type, f.reason])).toEqual([
        ['/^lib\\/old_\\d+\\.rb$/', 'regex', 'no_matches']
      ]);
    });

    it('should match a regex in a nested config against paths relative to its directory', async () => {
      await touch('sub/lib/x.gen.rb');
      await touch('sub/docs/a.md');
      await writeRubocop(path.join(testDir, 'sub'), [
        '!ruby/regexp /\\.gen\\.rb$/',
        '!ruby/regexp /^docs\\//',
        '!ruby/regexp /\\.nothing$/'
      ]);

      const findings = (await run()).findings;
      expect(findings.map((f) => [f.pattern, f.type, f.reason])).toEqual([
        ['/\\.nothing$/', 'regex', 'no_matches']
      ]);
    });
  });

  describe('Python names matched at any depth', () => {
    const staleValues = async (file: string, content: string) => {
      await touch(file);
      await fs.writeFile(path.join(testDir, file), content);
      return (await run()).findings.map((f) => f.pattern);
    };

    it('should match pylint ignore names at any depth', async () => {
      await touch('app/migrations/0001_initial.py');
      await touch('app/tests/conftest.py');

      expect(
        await staleValues('.pylintrc', '[MAIN]\nignore=migrations,\n  conftest.py,\n  gone_dir\n')
      ).toEqual(['gone_dir']);
    });

    it('should keep pylint ignore paths and globs and other pylint keys relative to the config', async () => {
      await touch('sub/app/migrations/a.tmp');

      expect(
        await staleValues(
          'sub/.pylintrc',
          '[MAIN]\nignore=migrations/,*.tmp\nsource-roots=migrations\n'
        )
      ).toEqual(['*.tmp', 'migrations/', 'migrations']);
    });

    it('should match flake8 names and globs at any depth below a nested config', async () => {
      await touch('sub/app/migrations/0001_initial.py');
      await touch('sub/gen/api_pb2.py');
      await touch('sub/app/new!1.py');
      await touch('sub/app/settings.py');
      await touch('other/outside.py');

      expect(
        await staleValues(
          'sub/.flake8',
          `[flake8]
exclude =
  migrations,
  *_pb2.py,
  new!*.py,
  outside.py
extend-exclude = gen
per-file-ignores = settings.py:F401
`
        )
      ).toEqual(['outside.py']);
    });

    it('should keep flake8 paths with a / and filename relative to the config', async () => {
      await touch('sub/app/migrations/a.py');

      expect(
        await staleValues('sub/.flake8', '[flake8]\nexclude = migrations/\nfilename = a.py,*.py\n')
      ).toEqual(['migrations/', '*.py', 'a.py']);
    });

    it('should match nested directories with flake8 exclude names but not with globs or per-file-ignores', async () => {
      await touch('app/tests/a.py');
      await touch('app/conf/a.py');
      await touch('app/api_gen/a.py');

      expect(
        await staleValues(
          '.flake8',
          '[flake8]\nexclude = conf,*_gen\nextend-exclude = tests\nper-file-ignores =\n  tests:F401\n  a.py:F401\n'
        )
      ).toEqual(['*_gen', 'tests']);
    });

    it('should drop a leading ! of a flake8 name', async () => {
      await touch('kept.py');

      expect(await staleValues('.flake8', '[flake8]\nexclude = !kept.py,!gone.py\n')).toEqual([
        '!gone.py'
      ]);
    });

    it('should match isort skip names at any depth', async () => {
      await touch('tools/vendored/setup.py');
      await touch('app/migrations/0001_initial.py');

      expect(
        await staleValues(
          'pyproject.toml',
          '[tool.isort]\nskip = ["setup.py", "migrations", "gone_dir"]\n'
        )
      ).toEqual(['gone_dir']);
    });

    it('should keep isort skip paths and globs and other isort keys relative to the config', async () => {
      await touch('sub/app/migrations/a.tmp');

      expect(
        await staleValues(
          'sub/pyproject.toml',
          '[tool.isort]\nskip = ["migrations/", "*.tmp"]\nsrc_paths = ["migrations"]\n'
        )
      ).toEqual(['migrations/', '*.tmp', 'migrations']);
    });

    it('should match coverage source as a path, a glob, a package or a module', async () => {
      await touch('sub/src/mypkg/_nested/__init__.py');
      await touch('sub/src/mypkg/single.py');
      await touch('sub/src/żółw/__init__.py');
      await touch('sub/my-dir/a.py');
      await touch('sub/bin/script');
      await touch('sub/src/folder.py/data.txt');
      await touch('other/outside/__init__.py');
      await touch('other/lone.py');

      const source = [
        'src',
        'my-dir',
        'src/mypkg',
        'src/*/*.py',
        'mypkg',
        'mypkg._nested',
        'mypkg.single',
        'żółw',
        'mypkg.gone',
        'script',
        'folder',
        'outside',
        'lone'
      ];
      expect(
        await staleValues(
          'sub/pyproject.toml',
          `[tool.coverage.run]\nsource = ${JSON.stringify(source)}\n`
        )
      ).toEqual(['mypkg.gone', 'script', 'folder', 'outside', 'lone']);
    });

    it('should not match a coverage source that is no module name at any depth', async () => {
      await touch('src/my-pkg/a.py');
      await touch('src/1pkg/a.py');
      await touch('src/pkg/sub/a.py');

      expect(
        await staleValues(
          'pyproject.toml',
          '[tool.coverage.run]\nsource = ["my-pkg", "1pkg", "pkg/sub", "pkg.sub."]\n'
        )
      ).toEqual(['my-pkg', '1pkg', 'pkg/sub', 'pkg.sub.']);
    });

    it('should not match other coverage keys as module names', async () => {
      await touch('src/mypkg/__init__.py');

      expect(
        await staleValues('pyproject.toml', '[tool.coverage.run]\nomit = ["mypkg"]\n')
      ).toEqual(['mypkg']);
    });
  });

  describe('configs that cannot be checked', () => {
    const throwingParser = (thrown: unknown): Parser => ({
      name: 'throwing',
      filePatterns: ['throwing.json'],
      parse: () => {
        throw thrown;
      }
    });

    const runWith = async (extra: Parser) =>
      createEngine([extra, ...getBuiltinParsers()], { paths: [testDir], verbose: false }).run();

    it('should record a config whose check raises and keep checking the others', async () => {
      await fs.writeFile(path.join(testDir, 'throwing.json'), '{}');
      await writeRubocop(testDir, ['gone/**']);

      const result = await runWith(throwingParser(new Error('parser exploded')));

      expect(result.errors).toEqual([{ path: 'throwing.json', message: 'parser exploded' }]);
      expect(result.findings.map((f) => f.pattern)).toEqual(['gone/**']);
    });

    it('should record a thrown value that is not an Error by its string form', async () => {
      await fs.writeFile(path.join(testDir, 'throwing.json'), '{}');

      const result = await runWith(throwingParser('plain boom'));

      expect(result.errors).toEqual([{ path: 'throwing.json', message: 'plain boom' }]);
    });

    it('should report every failed config when none can be checked', async () => {
      await fs.writeFile(path.join(testDir, 'throwing.json'), '{}');
      await fs.writeFile(path.join(testDir, '.gitignore'), 'stale\n');
      await fs.chmod(path.join(testDir, '.gitignore'), 0);

      const result = await runWith(throwingParser(new Error('boom')));

      expect(result.findings).toHaveLength(0);
      expect(result.summary).toEqual({ total: 0, files: 0 });
      expect(result.errors?.map((e) => e.path)).toEqual(['.gitignore', 'throwing.json']);
    });

    it('should report no errors when every config is checked', async () => {
      await writeRubocop(testDir, ['gone/**']);

      const result = await run();

      expect(result.errors).toEqual([]);
    });
  });
});
