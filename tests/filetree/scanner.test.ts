import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { scanFileTree, pathExists, FileTree } from '../../src/filetree/scanner.js';

describe('scanFileTree', () => {
  describe('default-ignored directories', () => {
    let tree: FileTree;

    beforeAll(async () => {
      const basePath = await fs.mkdtemp(path.join(os.tmpdir(), 'lostconf-'));
      await fs.mkdir(path.join(basePath, 'pkg', 'node_modules', 'x'), { recursive: true });
      await fs.writeFile(path.join(basePath, 'pkg', 'node_modules', 'x', 'a.js'), '');
      await fs.writeFile(path.join(basePath, 'pkg', 'node_modules', 'b.js'), '');
      await fs.mkdir(path.join(basePath, 'lib'));
      await fs.writeFile(path.join(basePath, 'lib', 'a.js'), '');
      await fs.writeFile(path.join(basePath, 'lib', 'node_modules'), '');
      tree = await scanFileTree({ paths: [basePath] });
    });

    afterAll(async () => {
      await fs.rm(tree.basePath, { recursive: true, force: true });
    });

    it('should list a nested ignored directory and its parents', () => {
      expect([...tree.directories].sort()).toEqual(['lib', 'pkg', 'pkg/node_modules']);
    });

    it('should not list the contents of an ignored directory or a file with an ignored name', () => {
      expect([...tree.files]).toEqual(['lib/a.js']);
    });

    it('should scan a base path that has an ignored directory name', async () => {
      const subtree = await scanFileTree({
        paths: [path.join(tree.basePath, 'pkg', 'node_modules')]
      });

      expect([...subtree.files].sort()).toEqual(['b.js', 'x/a.js']);
    });
  });

  describe('symlinks with a default-ignored name', () => {
    let tree: FileTree;

    beforeAll(async () => {
      const basePath = await fs.mkdtemp(path.join(os.tmpdir(), 'lostconf-'));
      await fs.mkdir(path.join(basePath, 'real'));
      await fs.writeFile(path.join(basePath, 'real', 'a.js'), '');
      await fs.mkdir(path.join(basePath, 'pkg', 'app'), { recursive: true });
      await fs.symlink('real', path.join(basePath, 'vendor'));
      await fs.symlink('../real', path.join(basePath, 'pkg', 'node_modules'));
      await fs.symlink('../../real', path.join(basePath, 'pkg', 'app', '.venv'));
      await fs.symlink('../real/a.js', path.join(basePath, 'pkg', 'build'));
      await fs.symlink('../missing', path.join(basePath, 'pkg', 'dist'));
      tree = await scanFileTree({ paths: [basePath] });
    });

    afterAll(async () => {
      await fs.rm(tree.basePath, { recursive: true, force: true });
    });

    it('should list a symlink to a directory at any depth as a directory symlink', () => {
      const links = ['pkg/app/.venv', 'pkg/node_modules', 'vendor'];

      expect([...(tree.directorySymlinks ?? [])].sort()).toEqual(links);
      expect([...tree.directories]).toEqual(expect.arrayContaining(links));
    });

    it('should list a symlink to a file as a file, and neither a broken symlink nor files behind a directory symlink', () => {
      expect([...tree.files].sort()).toEqual(['pkg/build', 'real/a.js']);
      expect(tree.directories.has('pkg/dist')).toBe(false);
    });
  });

  describe('.git entries', () => {
    let tree: FileTree;

    beforeAll(async () => {
      const basePath = await fs.mkdtemp(path.join(os.tmpdir(), 'lostconf-'));
      await fs.mkdir(path.join(basePath, '.git'));
      await fs.writeFile(path.join(basePath, '.git', 'HEAD'), '');
      await fs.mkdir(path.join(basePath, 'sub'));
      await fs.writeFile(path.join(basePath, 'sub', '.git'), 'gitdir: ../.git/modules/sub\n');
      tree = await scanFileTree({ paths: [basePath] });
    });

    afterAll(async () => {
      await fs.rm(tree.basePath, { recursive: true, force: true });
    });

    it('should list a .git file and not a .git directory as a file', () => {
      expect([...tree.files]).toEqual(['sub/.git']);
      expect([...tree.directories].sort()).toEqual(['.git', 'sub']);
    });
  });

  describe('pathExists', () => {
    let tree: FileTree;

    beforeAll(async () => {
      const basePath = await fs.mkdtemp(path.join(os.tmpdir(), 'lostconf-'));
      await fs.mkdir(path.join(basePath, 'real'));
      await fs.writeFile(path.join(basePath, 'real', 'a.js'), '');
      await fs.symlink('real', path.join(basePath, 'link'));
      tree = await scanFileTree({ paths: [basePath] });
    });

    afterAll(async () => {
      await fs.chmod(path.join(tree.basePath, 'real'), 0o755);
      await fs.rm(tree.basePath, { recursive: true, force: true });
    });

    it('should count a path too long for the file system below a directory symlink as not present', () => {
      expect(pathExists(tree, `link/${'x'.repeat(256)}/`)).toBe(false);
    });

    it('should propagate a file system error that is not a too-long name', async () => {
      await fs.chmod(path.join(tree.basePath, 'real'), 0);
      try {
        expect(() => pathExists(tree, 'link/gone.js')).toThrow(/EACCES/);
      } finally {
        await fs.chmod(path.join(tree.basePath, 'real'), 0o755);
      }
    });

    it('should propagate a file system error below an unsearchable parent of an ignored directory', async () => {
      await fs.mkdir(path.join(tree.basePath, 'noperm'));
      await fs.chmod(path.join(tree.basePath, 'noperm'), 0);
      try {
        expect(() => pathExists(tree, 'noperm/vendor/x')).toThrow(/EACCES/);
      } finally {
        await fs.chmod(path.join(tree.basePath, 'noperm'), 0o755);
      }
    });
  });
});
