/**
 * CLI integration tests
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { exec } from 'child_process';
import { promisify } from 'util';
import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import { dirname } from 'path';

const execAsync = promisify(exec);
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

describe('CLI Integration Tests', () => {
  const testDir = path.join(__dirname, '../temp-cli-test');
  const cliPath = path.join(__dirname, '../../dist/cli.js');

  beforeEach(async () => {
    await fs.mkdir(testDir, { recursive: true });
  });

  afterEach(async () => {
    await fs.rm(testDir, { recursive: true, force: true });
  });

  const findingKeys = async (): Promise<string[]> => {
    const { stdout } = await execAsync(
      `node ${cliPath} ${testDir} --format json --show-all --no-progress`
    );
    const findings: { file: string; line: number; column?: number; pattern: string }[] =
      JSON.parse(stdout).findings;
    return findings.map((f) => `${f.file}:${f.line}:${f.column ?? ''}:${f.pattern}`);
  };

  const runCli = async (args: string) => {
    try {
      const { stdout, stderr } = await execAsync(`node ${cliPath} ${args}`);
      return { stdout, stderr, code: 0 };
    } catch (error: any) {
      return { stdout: error.stdout ?? '', stderr: error.stderr ?? '', code: error.code };
    }
  };

  it('should run successfully with --help', async () => {
    const { stdout, stderr } = await execAsync(`node ${cliPath} --help`);

    expect(stdout).toContain('lostconf');
    expect(stdout).toContain('Options:');
    expect(stdout).toContain('--format');
    expect(stderr).toBe('');
  });

  it('should show version with --version', async () => {
    const { stdout } = await execAsync(`node ${cliPath} --version`);

    expect(stdout).toContain('0.5.0');
  });

  it('should output text format by default', async () => {
    await fs.writeFile(path.join(testDir, '.gitignore'), 'stale-pattern');

    const { stdout } = await execAsync(`node ${cliPath} ${testDir} --show-all`);

    expect(stdout).toContain('stale-pattern');
    expect(stdout).toContain('Found');
  });

  it('should output JSON format', async () => {
    await fs.writeFile(path.join(testDir, '.gitignore'), 'stale-pattern');

    const { stdout } = await execAsync(`node ${cliPath} ${testDir} --format json --show-all`);

    const result = JSON.parse(stdout);
    expect(result).toHaveProperty('findings');
    expect(result).toHaveProperty('summary');
    expect(result.findings).toBeInstanceOf(Array);
    expect(result.findings[0]).toHaveProperty('pattern', 'stale-pattern');
  });

  it('should output SARIF format', async () => {
    await fs.writeFile(path.join(testDir, '.gitignore'), 'stale-pattern');

    const { stdout } = await execAsync(`node ${cliPath} ${testDir} --format sarif`);

    const result = JSON.parse(stdout);
    expect(result).toHaveProperty('version', '2.1.0');
    expect(result).toHaveProperty('runs');
    expect(result.runs[0].tool.driver.name).toBe('lostconf');
  });

  it('should write output to file', async () => {
    await fs.writeFile(path.join(testDir, '.gitignore'), 'stale-pattern');

    const outputFile = path.join(testDir, 'output.json');
    await execAsync(`node ${cliPath} ${testDir} --format json --output ${outputFile}`);

    const content = await fs.readFile(outputFile, 'utf-8');
    const result = JSON.parse(content);
    expect(result).toHaveProperty('findings');
  });

  it('should exit with code 1 when --fail-on-stale and stale patterns found', async () => {
    await fs.writeFile(path.join(testDir, '.gitignore'), 'stale-pattern');

    try {
      await execAsync(`node ${cliPath} ${testDir} --fail-on-stale --show-all`);
      expect.fail('Should have thrown');
    } catch (error: any) {
      expect(error.code).toBe(1);
    }
  });

  it('should exit with code 0 when --fail-on-stale but no stale patterns', async () => {
    await fs.writeFile(path.join(testDir, '.gitignore'), '*.log');
    // Create matching file
    await fs.writeFile(path.join(testDir, 'test.log'), 'content');

    const { code } = await execAsync(`node ${cliPath} ${testDir} --fail-on-stale`).then(
      () => ({ code: 0 }),
      (error) => ({ code: error.code })
    );

    expect(code).toBe(0);
  });

  it('should suppress output with --quiet', async () => {
    await fs.writeFile(path.join(testDir, '.gitignore'), 'stale-pattern');

    const { stdout } = await execAsync(`node ${cliPath} ${testDir} --quiet`);

    expect(stdout).toBe('');
  });

  it('should respect --include option', async () => {
    await fs.writeFile(path.join(testDir, '.gitignore'), 'stale-git');
    await fs.writeFile(path.join(testDir, '.prettierignore'), 'stale-prettier');

    const { stdout } = await execAsync(
      `node ${cliPath} ${testDir} --format json --include "**/.gitignore" --show-all`
    );

    const result = JSON.parse(stdout);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0].pattern).toBe('stale-git');
  });

  it('should respect --exclude option', async () => {
    await fs.writeFile(path.join(testDir, '.gitignore'), 'stale-git');
    await fs.writeFile(path.join(testDir, '.prettierignore'), 'stale-prettier');

    const { stdout } = await execAsync(
      `node ${cliPath} ${testDir} --format json --exclude "**/.gitignore" --show-all`
    );

    const result = JSON.parse(stdout);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0].pattern).toBe('stale-prettier');
  });

  it('should scan multiple paths', async () => {
    const dir1 = path.join(testDir, 'dir1');
    const dir2 = path.join(testDir, 'dir2');
    await fs.mkdir(dir1, { recursive: true });
    await fs.mkdir(dir2, { recursive: true });

    await fs.writeFile(path.join(dir1, '.gitignore'), 'stale1');
    await fs.writeFile(path.join(dir2, '.gitignore'), 'stale2');

    const { stdout } = await execAsync(`node ${cliPath} ${dir1} ${dir2} --format json --show-all`);

    const result = JSON.parse(stdout);
    expect(result.findings.length).toBeGreaterThanOrEqual(2);
    const patterns = result.findings.map((f: any) => f.pattern);
    expect(patterns).toContain('stale1');
    expect(patterns).toContain('stale2');
  });

  it('should handle no stale patterns found', async () => {
    await fs.writeFile(path.join(testDir, '.gitignore'), '*.log');
    // Create matching file
    await fs.writeFile(path.join(testDir, 'test.log'), 'content');

    const { stdout } = await execAsync(`node ${cliPath} ${testDir} --show-all`);

    expect(stdout).toContain('No stale patterns found');
  });

  it('should show verbose output with --verbose', async () => {
    await fs.writeFile(path.join(testDir, '.gitignore'), 'stale');

    const { stderr } = await execAsync(`node ${cliPath} ${testDir} --verbose`);

    expect(stderr).toContain('[lostconf]');
    expect(stderr).toContain('Discovering config files');
  });

  it('should show progress on stderr by default', async () => {
    await fs.writeFile(path.join(testDir, '.gitignore'), '*.log');
    await fs.writeFile(path.join(testDir, 'test.log'), 'content');

    const { stderr } = await execAsync(`node ${cliPath} ${testDir}`);

    expect(stderr).toContain('Scanning file tree...');
  });

  it('should disable progress with --no-progress', async () => {
    await fs.writeFile(path.join(testDir, '.gitignore'), '*.log');
    await fs.writeFile(path.join(testDir, 'test.log'), 'content');

    const { stdout, stderr } = await execAsync(`node ${cliPath} ${testDir} --no-progress`);

    expect(stdout).toContain('No stale patterns found');
    expect(stderr).toBe('');
  });

  it('should skip ignore files with --skip-ignore-files', async () => {
    await fs.writeFile(path.join(testDir, '.gitignore'), 'stale-git');
    await fs.writeFile(path.join(testDir, '.prettierignore'), 'stale-prettier');
    await fs.writeFile(path.join(testDir, '.eslintignore'), 'stale-eslint');
    await fs.writeFile(path.join(testDir, '.stylelintignore'), 'stale-stylelint');
    await fs.writeFile(path.join(testDir, '.dockerignore'), 'stale-docker');
    await fs.writeFile(path.join(testDir, '.remarkignore'), 'stale-remark');
    await fs.writeFile(path.join(testDir, '.lycheeignore'), 'stale-lychee');
    await fs.writeFile(path.join(testDir, '.secretlintignore'), 'stale-secretlint');
    await fs.writeFile(path.join(testDir, '.vscodeignore'), 'stale-vscode');
    await fs.writeFile(path.join(testDir, '.ignoresecrets'), 'stale-ignoresecrets');
    await fs.writeFile(path.join(testDir, 'tsconfig.json'), '{"exclude": ["stale-ts"]}');

    const { stdout } = await execAsync(
      `node ${cliPath} ${testDir} --format json --skip-ignore-files --show-all`
    );

    const result = JSON.parse(stdout);
    // Should only find the tsconfig.json stale pattern, not the ignore files
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0].pattern).toBe('stale-ts');
  });

  it('should skip stylelintignore specifically with --skip-ignore-files', async () => {
    await fs.writeFile(path.join(testDir, '.stylelintignore'), 'stale-stylelint-pattern');

    // Without --skip-ignore-files, should find the stale pattern
    const { stdout: withoutSkip } = await execAsync(
      `node ${cliPath} ${testDir} --format json --show-all`
    );
    const resultWithout = JSON.parse(withoutSkip);
    expect(resultWithout.findings.length).toBeGreaterThan(0);
    expect(resultWithout.findings[0].pattern).toBe('stale-stylelint-pattern');

    // With --skip-ignore-files, should skip .stylelintignore
    const { stdout: withSkip } = await execAsync(
      `node ${cliPath} ${testDir} --format json --skip-ignore-files --show-all`
    );
    const resultWith = JSON.parse(withSkip);
    expect(resultWith.findings).toHaveLength(0);
  });

  describe('output order', () => {
    beforeEach(async () => {
      // Enough config files for discovery to finish in a different order between runs
      for (let i = 1; i <= 40; i++) {
        const dir = path.join(testDir, `pkg${i}`, 'sub');
        await fs.mkdir(dir, { recursive: true });
        await fs.writeFile(
          path.join(testDir, `pkg${i}`, '.gitignore'),
          `z-stale-${i}\na-stale-${i}`
        );
        await fs.writeFile(path.join(dir, '.prettierignore'), `stale-${i}`);
      }
    });

    for (const format of ['text', 'json', 'sarif']) {
      it(`should print byte-identical ${format} output on repeated runs`, async () => {
        const command = `node ${cliPath} ${testDir} --format ${format} --show-all --no-progress`;

        const { stdout: first } = await execAsync(command);
        const { stdout: second } = await execAsync(command);

        expect(first).toContain('stale-40');
        expect(second).toBe(first);
      });
    }

    it('should sort findings by file and line', async () => {
      const keys = await findingKeys();
      expect(keys).toHaveLength(120);
      expect(keys.slice(0, 3)).toEqual([
        'pkg1/.gitignore:1:1:z-stale-1',
        'pkg1/.gitignore:2:1:a-stale-1',
        'pkg1/sub/.prettierignore:1:1:stale-1'
      ]);
      const fileLines = keys.map((k) => k.split(':').slice(0, 2));
      expect(fileLines).toEqual(
        [...fileLines].sort(([fa, la], [fb, lb]) =>
          fa < fb ? -1 : fa > fb ? 1 : Number(la) - Number(lb)
        )
      );
    });
  });

  describe('finding sort keys', () => {
    it('should sort findings on one line by column', async () => {
      await fs.writeFile(
        path.join(testDir, 'tsconfig.json'),
        '{"exclude": ["zz-stale", "aa-stale"]}'
      );

      expect(await findingKeys()).toEqual([
        'tsconfig.json:1:14:zz-stale',
        'tsconfig.json:1:26:aa-stale'
      ]);
    });

    it('should sort findings on one line without a column by pattern', async () => {
      await fs.writeFile(path.join(testDir, '.reek.yml'), 'exclude_paths: [zz-stale, aa-stale]\n');

      expect(await findingKeys()).toEqual(['.reek.yml:1::aa-stale', '.reek.yml:1::zz-stale']);
    });

    it('should sort files by code unit, not by locale', async () => {
      for (const dir of ['a', 'B']) {
        await fs.mkdir(path.join(testDir, dir));
        await fs.writeFile(path.join(testDir, dir, '.gitignore'), `stale-${dir}`);
      }

      expect(await findingKeys()).toEqual(['B/.gitignore:1:1:stale-B', 'a/.gitignore:1:1:stale-a']);
    });
  });

  describe('configs that cannot be checked', () => {
    const makeUnreadable = async (file: string) => {
      await fs.writeFile(path.join(testDir, file), 'stale\n');
      await fs.chmod(path.join(testDir, file), 0);
    };

    const writeStaleRubocop = async () => {
      await fs.writeFile(
        path.join(testDir, '.rubocop.yml'),
        'AllCops:\n  Exclude:\n    - gone/**\n'
      );
    };

    it('should report the unreadable config on stderr and exit 2 with --fail-on-stale', async () => {
      await makeUnreadable('.gitignore');

      const { stdout, stderr, code } = await runCli(`${testDir} --fail-on-stale --no-progress`);

      expect(code).toBe(2);
      expect(stderr).toContain('Error: .gitignore');
      expect(stderr).toContain('EACCES');
      expect(stdout).toContain('could not be checked');
      expect(stdout.trim()).not.toBe('No stale patterns found');
    });

    it('should exit 0 with an unreadable config without --fail-on-stale', async () => {
      await makeUnreadable('.gitignore');

      const { stderr, code } = await runCli(`${testDir} --no-progress`);

      expect(code).toBe(0);
      expect(stderr).toContain('Error: .gitignore');
    });

    it('should exit 0 with stale findings and an unreadable config without --fail-on-stale', async () => {
      await makeUnreadable('.gitignore');
      await writeStaleRubocop();

      const { stdout, stderr, code } = await runCli(`${testDir} --no-progress`);

      expect(code).toBe(0);
      expect(stdout).toContain('gone/**');
      expect(stderr).toContain('Error: .gitignore');
    });

    it('should keep the findings of other configs and exit 1 with --fail-on-stale', async () => {
      await makeUnreadable('.gitignore');
      await writeStaleRubocop();

      const { stdout, stderr, code } = await runCli(`${testDir} --fail-on-stale --no-progress`);

      expect(code).toBe(1);
      expect(stdout).toContain('gone/**');
      expect(stderr).toContain('Error: .gitignore');
    });

    it('should keep JSON output valid with the error only on stderr', async () => {
      await makeUnreadable('.gitignore');
      await writeStaleRubocop();

      const { stdout, stderr, code } = await runCli(
        `${testDir} --format json --fail-on-stale --no-progress`
      );

      const result = JSON.parse(stdout);
      expect(result.findings.map((f: any) => f.pattern)).toEqual(['gone/**']);
      expect(result.summary).toEqual({ total: 1, files: 1 });
      expect(stdout).not.toContain('EACCES');
      expect(stderr).toContain('Error: .gitignore');
      expect(code).toBe(1);
    });

    it('should keep SARIF output valid and exit 2 when only a failed config is present', async () => {
      await makeUnreadable('.gitignore');

      const { stdout, stderr, code } = await runCli(
        `${testDir} --format sarif --fail-on-stale --no-progress`
      );

      const result = JSON.parse(stdout);
      expect(result.version).toBe('2.1.0');
      expect(result.runs[0].results).toHaveLength(0);
      expect(stdout).not.toContain('EACCES');
      expect(stderr).toContain('Error: .gitignore');
      expect(code).toBe(2);
    });

    it('should report one line per failed config', async () => {
      await makeUnreadable('.gitignore');
      await makeUnreadable('.prettierignore');

      const { stderr, code } = await runCli(`${testDir} --fail-on-stale --no-progress`);

      expect(stderr).toContain('Error: .gitignore');
      expect(stderr).toContain('Error: .prettierignore');
      expect(stderr.split('EACCES').length - 1).toBe(2);
      expect(code).toBe(2);
    });

    it('should not repeat the error line with --verbose', async () => {
      await makeUnreadable('.gitignore');

      const { stderr } = await runCli(`${testDir} --verbose`);

      expect(stderr).toContain('Error: .gitignore');
      expect(stderr).toContain('Could not be checked');
      expect(stderr.split('EACCES').length - 1).toBe(1);
    });

    it('should keep the error line on stderr with --quiet', async () => {
      await makeUnreadable('.gitignore');

      const { stdout, stderr, code } = await runCli(
        `${testDir} --quiet --fail-on-stale --no-progress`
      );

      expect(code).toBe(2);
      expect(stdout).toBe('');
      expect(stderr).toContain('Error: .gitignore');
    });
  });
});
