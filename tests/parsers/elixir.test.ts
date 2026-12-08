import { describe, it, expect } from 'vitest';
import { credoParser } from '../../src/parsers/elixir.js';
import { PatternType } from '../../src/core/types.js';
import { validatePatterns } from '../../src/validator/validator.js';
import { FileTree } from '../../src/filetree/scanner.js';

const tree: FileTree = {
  files: new Set(['lib/a.ex', 'deps/jason/mix.exs', 'apps/web/lib/web.ex']),
  directories: new Set(['lib', 'deps', 'deps/jason', '_build', 'apps', 'apps/web', 'apps/web/lib']),
  basePath: '/project'
};

const stale = (configFile: string, content: string): string[] => {
  const patterns = credoParser.parse(configFile, content);
  return validatePatterns(configFile, patterns, 'credo', tree).map((f) => `${f.line}:${f.pattern}`);
};

describe('credoParser', () => {
  it('should ignore regexes in check params', () => {
    const content =
      '%{configs: [%{name: "default", checks: [{Credo.Check.Readability.ModuleDoc, [ignore_names: [~r/(\\.\\w+Controller|\\.Repo)$/]]}]}]}';

    expect(credoParser.parse('.credo.exs', content)).toEqual([]);
  });

  it('should extract a files.excluded regex', () => {
    const content = '%{configs: [%{name: "default", files: %{excluded: [~r"^old_lib"]}}]}';
    const patterns = credoParser.parse('.credo.exs', content);

    expect(patterns).toHaveLength(1);
    expect(patterns[0].value).toBe('^old_lib');
    expect(patterns[0].type).toBe(PatternType.REGEX);
    expect(patterns[0].line).toBe(1);
  });

  it('should extract the gen.config default excluded regexes as absolute-path regexes', () => {
    const content = `%{configs: [%{
  files: %{
    included: ["lib/"],
    excluded: [~r"/_build/", ~r"/deps/", ~r"/node_modules/"]
  }
}]}`;
    const patterns = credoParser.parse('.credo.exs', content);

    expect(patterns.map((p) => [p.value, p.type, p.absolutePathRegex, p.basePath])).toEqual([
      ['lib/', PatternType.PATH, undefined, undefined],
      ['/_build/', PatternType.REGEX, true, '.'],
      ['/deps/', PatternType.REGEX, true, '.'],
      ['/node_modules/', PatternType.REGEX, true, '.']
    ]);
  });

  it('should extract regexes with / in a quote, slash or brace sigil', () => {
    const content =
      '%{configs: [%{files: %{excluded: [~r"/a\\"b/", ~r/\\/c\\//, ~r{/d/}, ~r"/e/"i]}}]}';
    const patterns = credoParser.parse('.credo.exs', content);

    expect(patterns.map((p) => [p.value, p.type, p.column])).toEqual([
      ['/a\\"b/', PatternType.REGEX, 35],
      ['\\/c\\/', PatternType.REGEX, 47],
      ['/d/', PatternType.REGEX, 58],
      ['/e/', PatternType.REGEX, 67]
    ]);
  });

  it('should type a sigil that does not look like a regex as a regex', () => {
    const content = '%{configs: [%{files: %{excluded: [~r"legacy", ~r/old.ex/]}}]}';
    const patterns = credoParser.parse('.credo.exs', content);

    expect(patterns.map((p) => [p.value, p.type])).toEqual([
      ['legacy', PatternType.REGEX],
      ['old.ex', PatternType.REGEX]
    ]);
  });

  it('should limit the regexes of a nested config to its directory', () => {
    const content = '%{configs: [%{files: %{excluded: [~r"/deps/"]}}]}';

    expect(credoParser.parse('apps/web/.credo.exs', content)[0].basePath).toBe('apps/web');
    expect(credoParser.parse('apps\\web\\.credo.exs', content)[0].basePath).toBe('apps/web');
  });

  it('should match the default excluded regexes against absolute paths', () => {
    const content = `%{configs: [%{
  files: %{
    excluded: [~r"/_build/", ~r"/deps/", ~r"/node_modules/", ~r"^deps/"]
  }
}]}`;

    expect(stale('.credo.exs', content)).toEqual(['3:/node_modules/', '3:^deps/']);
    expect(stale('apps/web/.credo.exs', content)).toEqual([
      '3:/_build/',
      '3:/deps/',
      '3:/node_modules/',
      '3:^deps/'
    ]);
  });

  it('should extract only files included and excluded values', () => {
    const content = `%{
  configs: [
    %{
      name: "default",
      # files: %{excluded: ["commented/"]}
      files: %{
        included: [
          "lib/",
          "apps/*/lib/"
        ],
        excluded: [~r"^old_lib"]
      },
      checks: %{
        enabled: [
          {Credo.Check.Readability.ModuleDoc, [ignore_names: [~r/^MyApp\\.Web$/]]},
          {Credo.Check.Design.AliasUsage, [excluded_namespaces: ["File/Path"]]}
        ]
      }
    }
  ]
}`;
    const patterns = credoParser.parse('.credo.exs', content);

    expect(patterns.map((p) => [p.value, p.type, p.line])).toEqual([
      ['lib/', PatternType.PATH, 8],
      ['apps/*/lib/', PatternType.GLOB, 9],
      ['^old_lib', PatternType.REGEX, 11]
    ]);
  });

  it('should not end the files map at a brace in a string or regex', () => {
    const content = `%{configs: [%{
  files: %{included: ["}"], excluded: [~r(^}]), "legacy/"]}
}]}`;
    const patterns = credoParser.parse('.credo.exs', content);

    expect(patterns.map((p) => p.value)).toEqual(['}', 'legacy/']);
  });

  it('should extract requires paths', () => {
    const content =
      '%{configs: [%{name: "default", requires: ["./gone/custom_check.ex", "./checks/*.ex"]}]}';
    const patterns = credoParser.parse('.credo.exs', content);

    expect(patterns.map((p) => [p.value, p.type])).toEqual([
      ['./gone/custom_check.ex', PatternType.PATH],
      ['./checks/*.ex', PatternType.GLOB]
    ]);
  });

  it('should not end the files map at a brace in a charlist or an escaped quote', () => {
    const content = `%{configs: [%{
  files: %{
    included: ['}'],
    excluded: ["a\\"}",
      "legacy/"]
  }
}]}`;
    const patterns = credoParser.parse('.credo.exs', content);

    expect(patterns.map((p) => p.value)).toContain('legacy/');
  });

  it('should not end the files map at its first list', () => {
    const content = '%{configs: [%{files: %{included: ["lib/"], excluded: ["legacy/"]}}]}';
    const patterns = credoParser.parse('.credo.exs', content);

    expect(patterns.map((p) => p.value)).toEqual(['lib/', 'legacy/']);
  });

  it('should ignore a key that only ends in files', () => {
    const content =
      '%{configs: [%{checks: [{MyCheck, [extra_files: %{excluded: ["generated/"]}]}]}]}';

    expect(credoParser.parse('.credo.exs', content)).toEqual([]);
  });

  it('should ignore a value right after the files map on a later line', () => {
    const content = `%{
  configs: [
    %{
${'      #\n'.repeat(20)}      name: "default",
      files: %{excluded: ["legacy/"]}, plugins: ["other/"]
    }
  ]
}`;
    const patterns = credoParser.parse('.credo.exs', content);

    expect(patterns.map((p) => p.value)).toEqual(['legacy/']);
  });

  it('should end the requires list at its closing bracket', () => {
    const content = `%{configs: [%{
  requires: ["./checks/custom_check.ex"],
  checks: %{enabled: [{Credo.Check.Readability.ModuleDoc, [ignore_names: [~r/(\\.\\w+Controller|\\.Repo)$/]]}]}
}]}`;
    const patterns = credoParser.parse('.credo.exs', content);

    expect(patterns.map((p) => p.value)).toEqual(['./checks/custom_check.ex']);
  });

  it('should not end the files map at a brace in an uppercase sigil', () => {
    const content = `%{configs: [%{
  files: %{excluded: [~S(}]), "legacy/"]}
}]}`;
    const patterns = credoParser.parse('.credo.exs', content);

    expect(patterns.map((p) => p.value)).toEqual(['legacy/']);
  });
});
