import { describe, it, expect } from 'vitest';
import { pyprojectParser } from '../../src/parsers/pyproject.js';
import { PatternType } from '../../src/core/types.js';

describe('pyprojectParser', () => {
  it('should have correct name and patterns', () => {
    expect(pyprojectParser.name).toBe('pyproject');
    expect(pyprojectParser.filePatterns).toContain('pyproject.toml');
  });

  it('should parse pytest testpaths', () => {
    const content = `
[tool.pytest.ini_options]
testpaths = ["tests", "integration_tests"]
`;
    const patterns = pyprojectParser.parse('pyproject.toml', content);

    expect(patterns.length).toBeGreaterThanOrEqual(2);
    expect(patterns.some((p) => p.value === 'tests')).toBe(true);
    expect(patterns.some((p) => p.value === 'integration_tests')).toBe(true);
  });

  it('should parse coverage omit patterns', () => {
    const content = `
[tool.coverage.run]
omit = ["tests/*", "setup.py"]
`;
    const patterns = pyprojectParser.parse('pyproject.toml', content);

    expect(patterns.some((p) => p.value === 'tests/*')).toBe(true);
    expect(patterns.some((p) => p.type === PatternType.GLOB)).toBe(true);
  });

  it('should parse ruff exclude patterns', () => {
    const content = `
[tool.ruff]
exclude = [".git", "node_modules", "*.pyi"]
`;
    const patterns = pyprojectParser.parse('pyproject.toml', content);

    expect(patterns.some((p) => p.value === '.git')).toBe(true);
    expect(patterns.some((p) => p.value === 'node_modules')).toBe(true);
    expect(patterns.some((p) => p.value === '*.pyi')).toBe(true);
  });

  it('should skip coverage exclude_lines, which match source lines', () => {
    const content = `
[tool.coverage.report]
exclude_lines = ["pragma: no cover", "if TYPE_CHECKING:", '^\\s*\\.\\.\\.$']
omit = ["setup.py"]
`;
    const patterns = pyprojectParser.parse('pyproject.toml', content);

    expect(patterns.map((p) => p.value)).toEqual(['setup.py']);
  });

  it('should skip pytest python_classes and python_functions, which match test names', () => {
    const content = `
[tool.pytest.ini_options]
python_files = ["test_*.py"]
python_classes = ["Test", "Describe*"]
python_functions = ["test_", "it_*"]
`;
    const patterns = pyprojectParser.parse('pyproject.toml', content);

    expect(patterns.map((p) => p.value)).toEqual(['test_*.py']);
    expect(patterns[0].type).toBe(PatternType.GLOB);
  });

  it('should type pytest python_files as fnmatch patterns, not regexes', () => {
    const content = `
[tool.pytest.ini_options]
python_files = ["check_v+.py"]
`;
    const patterns = pyprojectParser.parse('pyproject.toml', content);

    expect(patterns).toHaveLength(1);
    expect(patterns[0].type).toBe(PatternType.PATH);
  });

  it('should report each value at the line of its own key', () => {
    const content = `[project]
name = "pdm"

[tool.coverage.run]
source = ["pdm"]
`;
    const patterns = pyprojectParser.parse('pyproject.toml', content);

    expect(patterns).toMatchObject([{ value: 'pdm', line: 5, column: 11 }]);
  });

  it('should report the line of a regex with backslashes in a basic string', () => {
    const content = `[project]
name = "pdm"

[tool.black]
exclude = "pdm/.+\\\\.py"
`;
    const patterns = pyprojectParser.parse('pyproject.toml', content);

    expect(patterns).toMatchObject([{ value: 'pdm/.+\\.py', line: 5, column: 11 }]);
  });

  it('should report the same value under two keys at their own lines', () => {
    const content = `[tool.coverage.run]
source = ["build"]
omit = ["build"]
`;
    const patterns = pyprojectParser.parse('pyproject.toml', content);

    expect(patterns).toMatchObject([
      { value: 'build', line: 2, column: 11 },
      { value: 'build', line: 3, column: 9 }
    ]);
  });

  it('should report the same value in two tool tables at their own lines', () => {
    const content = `[tool.ruff]
exclude = ["docs"]

[tool.black]
exclude = ["docs"]
`;
    const patterns = pyprojectParser.parse('pyproject.toml', content);

    expect(patterns).toMatchObject([
      { value: 'docs', line: 2, column: 12 },
      { value: 'docs', line: 5, column: 12 }
    ]);
  });

  it('should report a value twice in one multi-line array at each element line', () => {
    const content = `[tool.ruff]
exclude = [
  "docs",
  # "docs" ]
  "docs",
]
`;
    const patterns = pyprojectParser.parse('pyproject.toml', content);

    expect(patterns).toMatchObject([
      { value: 'docs', line: 3, column: 3 },
      { value: 'docs', line: 5, column: 3 }
    ]);
  });

  it('should report literal strings, including one ending in a backslash', () => {
    const content = `[tool.ruff]
exclude = ['a\\', 'b']
`;
    const patterns = pyprojectParser.parse('pyproject.toml', content);

    expect(patterns).toMatchObject([
      { value: 'a\\', line: 2, column: 12 },
      { value: 'b', line: 2, column: 18 }
    ]);
  });

  it('should report basic strings with escaped quotes, backslashes and unicode escapes', () => {
    const content = `[tool.ruff]
exclude = ["say \\"hi\\"", "a\\\\", "\\u0041"]
`;
    const patterns = pyprojectParser.parse('pyproject.toml', content);

    expect(patterns).toMatchObject([
      { value: 'say "hi"', line: 2, column: 12 },
      { value: 'a\\', line: 2, column: 26 },
      { value: 'A', line: 2, column: 33 }
    ]);
  });

  it('should report a multi-line basic string at its opening delimiter', () => {
    const content = `[tool.black]
exclude = """
src/legacy
"""
`;
    const patterns = pyprojectParser.parse('pyproject.toml', content);

    expect(patterns).toMatchObject([{ value: 'src/legacy\n', line: 2, column: 11 }]);
  });

  it('should report a multi-line literal string at its opening delimiter', () => {
    const content = `[tool.black]
exclude = '''
src/legacy
'''
`;
    const patterns = pyprojectParser.parse('pyproject.toml', content);

    expect(patterns).toMatchObject([{ value: 'src/legacy\n', line: 2, column: 11 }]);
  });

  it('should report a key after a multi-line string ending in four quotes', () => {
    const content = `[tool.black]
exclude = """
a""""

[tool.ruff]
exclude = ["b"]
`;
    const patterns = pyprojectParser.parse('pyproject.toml', content);

    expect(patterns).toMatchObject([
      { value: 'b', line: 6, column: 12 },
      { value: 'a"', line: 2, column: 11 }
    ]);
  });

  it('should ignore a comment holding the value, a bracket and a quote', () => {
    const content = `[tool.ruff]
# "docs" ] '
exclude = ["docs"]
`;
    const patterns = pyprojectParser.parse('pyproject.toml', content);

    expect(patterns).toMatchObject([{ value: 'docs', line: 3, column: 12 }]);
  });

  it('should ignore brackets and hashes inside strings', () => {
    const content = `[tool.ruff]
exclude = ["a]b", "c#d"]
`;
    const patterns = pyprojectParser.parse('pyproject.toml', content);

    expect(patterns).toMatchObject([
      { value: 'a]b', line: 2, column: 12 },
      { value: 'c#d', line: 2, column: 19 }
    ]);
  });

  it('should keep array element indexes when non-strings come first', () => {
    const content = `[tool.ruff]
exclude = [
  1,
  1979-05-27 07:32:00,
  ["x"],
  { k = "y" },
  "docs"
]
`;
    const patterns = pyprojectParser.parse('pyproject.toml', content);

    expect(patterns).toMatchObject([{ value: 'docs', line: 7, column: 3 }]);
  });

  it('should not let a nested array shift the outer element positions', () => {
    const content = `[tool.ruff]
exclude = ["a", ["b"], "c"]
`;
    const patterns = pyprojectParser.parse('pyproject.toml', content);

    expect(patterns).toMatchObject([
      { value: 'a', line: 2, column: 12 },
      { value: 'c', line: 2, column: 24 }
    ]);
  });

  it('should report an array element at column one', () => {
    const content = `[tool.ruff]
exclude = [
"docs"
]
`;
    const patterns = pyprojectParser.parse('pyproject.toml', content);

    expect(patterns).toMatchObject([{ value: 'docs', line: 3, column: 1 }]);
  });

  it('should report a dotted key at the root at its own line', () => {
    const content = `tool.ruff.exclude = ["docs"]
`;
    const patterns = pyprojectParser.parse('pyproject.toml', content);

    expect(patterns).toMatchObject([{ value: 'docs', line: 1, column: 22 }]);
  });

  it('should report a dotted key under a table at its own line', () => {
    const content = `[tool.ruff]
lint.exclude = ["docs"]
`;
    const patterns = pyprojectParser.parse('pyproject.toml', content);

    expect(patterns).toMatchObject([{ value: 'docs', line: 2, column: 17 }]);
  });

  it('should report quoted keys and table names at their own line', () => {
    const content = `["tool"."ruff"]
"exclude" = ["docs"]
`;
    const patterns = pyprojectParser.parse('pyproject.toml', content);

    expect(patterns).toMatchObject([{ value: 'docs', line: 2, column: 14 }]);
  });

  it('should report a dotted key with spaces around the dots', () => {
    const content = `tool . ruff . exclude = ["docs"]
`;
    const patterns = pyprojectParser.parse('pyproject.toml', content);

    expect(patterns).toMatchObject([{ value: 'docs', line: 1, column: 26 }]);
  });

  it('should step over an equals sign inside a quoted key', () => {
    const content = `["tool"."ruff"]
"exclude=x" = ["decoy"]
exclude = ["docs"]
`;
    const patterns = pyprojectParser.parse('pyproject.toml', content);

    expect(patterns).toMatchObject([{ value: 'docs', line: 3, column: 12 }]);
  });

  it('should step over a closing bracket inside a quoted table name', () => {
    const content = `["tool"."ruff]x"]
exclude = ["decoy"]

[tool.ruff]
exclude = ["docs"]
`;
    const patterns = pyprojectParser.parse('pyproject.toml', content);

    expect(patterns).toMatchObject([{ value: 'docs', line: 5, column: 12 }]);
  });

  it('should keep the position of the real table when a quoted dotted name follows', () => {
    const content = `[tool.coverage.run]
source = ["real"]

[tool."coverage.run"]
source = ["quoted"]
`;
    const patterns = pyprojectParser.parse('pyproject.toml', content);

    expect(patterns).toMatchObject([{ value: 'real', line: 2, column: 11 }]);
  });

  it('should report values in inline tables at their own position', () => {
    const content = `[tool]
ruff = { exclude = ["x"], lint = { exclude = ["y"] } }
`;
    const patterns = pyprojectParser.parse('pyproject.toml', content);

    expect(patterns).toMatchObject([
      { value: 'x', line: 2, column: 21 },
      { value: 'y', line: 2, column: 47 }
    ]);
  });

  it('should report tables after an array of tables at their own lines', () => {
    const content = `[tool.ruff]
exclude = ["a"]

[[tool.mypy.overrides]]
module = "x.*"

[tool.black]
exclude = ["b"]
`;
    const patterns = pyprojectParser.parse('pyproject.toml', content);

    expect(patterns).toMatchObject([
      { value: 'a', line: 2, column: 12 },
      { value: 'b', line: 8, column: 12 }
    ]);
  });

  it('should ignore TOML-looking text inside a multi-line string', () => {
    const content = `[project]
description = """
[tool.ruff]
exclude = ["x"]
"""

[tool.black]
exclude = ["real"]
`;
    const patterns = pyprojectParser.parse('pyproject.toml', content);

    expect(patterns).toEqual([{ value: 'real', type: PatternType.PATH, line: 8, column: 12 }]);
  });

  it('should report the same positions in a CRLF file', () => {
    const content = '[project]\r\nname = "pdm"\r\n\r\n[tool.coverage.run]\r\nsource = ["pdm"]\r\n';
    const patterns = pyprojectParser.parse('pyproject.toml', content);

    expect(patterns).toMatchObject([{ value: 'pdm', line: 5, column: 11 }]);
  });

  it('should report the right line in a file with a BOM', () => {
    const content = '\uFEFF[project]\nname = "pdm"\n\n[tool.coverage.run]\nsource = ["pdm"]\n';
    const patterns = pyprojectParser.parse('pyproject.toml', content);

    expect(patterns).toMatchObject([{ value: 'pdm', line: 5, column: 11 }]);
  });

  it('should report a key after a bare value line', () => {
    const content = `[tool.black]
line-length = 88
exclude = "docs"
`;
    const patterns = pyprojectParser.parse('pyproject.toml', content);

    expect(patterns).toMatchObject([{ value: 'docs', line: 3, column: 11 }]);
  });

  it('should report a key after a bare value with a comment', () => {
    const content = `[tool.black]
line-length = 88 # a, b
exclude = "docs"
`;
    const patterns = pyprojectParser.parse('pyproject.toml', content);

    expect(patterns).toMatchObject([{ value: 'docs', line: 3, column: 11 }]);
  });

  it('should report a string after a number in a single-line array', () => {
    const content = `[tool.ruff]
exclude = [1, "docs"]
`;
    const patterns = pyprojectParser.parse('pyproject.toml', content);

    expect(patterns).toMatchObject([{ value: 'docs', line: 2, column: 15 }]);
  });

  it('should report a key after a nested number array', () => {
    const content = `[tool.ruff]
x = [[1], 2]
exclude = ["docs"]
`;
    const patterns = pyprojectParser.parse('pyproject.toml', content);

    expect(patterns).toMatchObject([{ value: 'docs', line: 3, column: 12 }]);
  });

  it('should report a key after an inline table with a bare value', () => {
    const content = `[tool.ruff]
x = { a = 1 }
exclude = ["docs"]
`;
    const patterns = pyprojectParser.parse('pyproject.toml', content);

    expect(patterns).toMatchObject([{ value: 'docs', line: 3, column: 12 }]);
  });

  it('should report a string after an empty string in one array', () => {
    const content = `[tool.ruff]
exclude = ["", "docs"]
`;
    const patterns = pyprojectParser.parse('pyproject.toml', content);

    expect(patterns).toMatchObject([{ value: '' }, { value: 'docs', line: 2, column: 16 }]);
  });

  it('should report a key after a triple string holding two-quote runs', () => {
    const content = `[tool.ruff]
x = """a ""b"" = c"""
exclude = ["docs"]
`;
    const patterns = pyprojectParser.parse('pyproject.toml', content);

    expect(patterns).toMatchObject([{ value: 'docs', line: 3, column: 12 }]);
  });

  it('should report a key after a triple string with an escaped quote and quote runs', () => {
    const content = `[tool.ruff]
x = """a"\\""" b"""
exclude = ["docs"]
`;
    const patterns = pyprojectParser.parse('pyproject.toml', content);

    expect(patterns).toMatchObject([{ value: 'docs', line: 3, column: 12 }]);
  });

  it('should report a key after an empty inline table', () => {
    const content = `[tool.ruff]
x = {}
exclude = ["docs"]
`;
    const patterns = pyprojectParser.parse('pyproject.toml', content);

    expect(patterns).toMatchObject([{ value: 'docs', line: 3, column: 12 }]);
  });

  it('should skip a BOM before the extracted table', () => {
    const content = '\uFEFF[tool.ruff]\ninclude = ["a"]\nexclude = ["docs"]\n';
    const patterns = pyprojectParser.parse('pyproject.toml', content);

    expect(patterns).toMatchObject([
      { value: 'docs', line: 3, column: 12 },
      { value: 'a', line: 2, column: 12 }
    ]);
  });

  it('should handle invalid TOML gracefully', () => {
    const content = `invalid toml content [[[`;
    const patterns = pyprojectParser.parse('pyproject.toml', content);
    expect(patterns).toEqual([]);
  });
});
