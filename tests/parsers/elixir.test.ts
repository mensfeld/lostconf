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
      ['lib/', PatternType.PATH, undefined, '.'],
      ['/_build/', PatternType.REGEX, true, '.'],
      ['/deps/', PatternType.REGEX, true, '.'],
      ['/node_modules/', PatternType.REGEX, true, '.']
    ]);
  });

  it('should extract regexes with / in a quote, slash or brace sigil', () => {
    const content =
      '%{configs: [%{files: %{excluded: [~r"/a\\"b/", ~r/\\/c\\//, ~r{a\\}b}, ~r{/d/}, "gone/"]}}]}';
    const patterns = credoParser.parse('.credo.exs', content);

    expect(patterns.map((p) => [p.value, p.resolvedValue, p.type, p.column])).toEqual([
      ['/a\\"b/', '/a"b/', PatternType.REGEX, 35],
      ['\\/c\\/', undefined, PatternType.REGEX, 47],
      ['a\\}b', undefined, PatternType.REGEX, 58],
      ['/d/', undefined, PatternType.REGEX, 68],
      ['gone/', undefined, PatternType.PATH, 77]
    ]);
  });

  it('should skip a regex with modifiers or syntax that JavaScript reads differently', () => {
    const content =
      '%{configs: [%{files: %{excluded: [~r"/DEPS/"i, ~r/legacy/u, ~r"(?i)/deps/", ~r"\\Alib", ~r"/x/"]}}]}';
    const patterns = credoParser.parse('.credo.exs', content);

    expect(patterns.map((p) => p.value)).toEqual(['/x/']);
  });

  it('should type a sigil that does not look like a regex as a regex', () => {
    const content = '%{configs: [%{files: %{excluded: [~r"legacy", ~r/old.ex/]}}]}';
    const patterns = credoParser.parse('.credo.exs', content);

    expect(patterns.map((p) => [p.value, p.type])).toEqual([
      ['legacy', PatternType.REGEX],
      ['old.ex', PatternType.REGEX]
    ]);
  });

  it('should extract uppercase ~R sigils as absolute-path regexes', () => {
    const content = '%{configs: [%{files: %{excluded: [~R"/deps/", ~R/deps/, ~R{deps/}]}}]}';
    const patterns = credoParser.parse('.credo.exs', content);

    expect(patterns.map((p) => [p.value, p.type, p.absolutePathRegex, p.basePath])).toEqual([
      ['/deps/', PatternType.REGEX, true, '.'],
      ['deps', PatternType.REGEX, true, '.'],
      ['deps/', PatternType.REGEX, true, '.']
    ]);
    expect(stale('.credo.exs', content)).toEqual([]);
    expect(stale('config/.credo.exs', content)).toEqual([]);
    expect(credoParser.parse('apps/web/.credo.exs', content)[0].basePath).toBe('apps/web');
  });

  it('should report a stale path in an uppercase sigil', () => {
    const content = '%{configs: [%{files: %{excluded: [~R"/gone/"]}}]}';

    expect(stale('.credo.exs', content)).toEqual(['1:/gone/']);
  });

  it('should skip an uppercase sigil with modifiers or syntax that JavaScript reads differently', () => {
    const content =
      '%{configs: [%{files: %{excluded: [~R"/DEPS/"i, ~R"(?i)/deps/", ~R"\\Alib", ~R"/x/"]}}]}';
    const patterns = credoParser.parse('.credo.exs', content);

    expect(patterns.map((p) => p.value)).toEqual(['/x/']);
  });

  it('should keep backslashes literal in an uppercase sigil', () => {
    const content =
      '%{configs: [%{files: %{excluded: [~R/a\\/b/, ~R{a\\}b}, ~R"\\.", ~R"a\\"b", "lib/"]}}]}';
    const patterns = credoParser.parse('.credo.exs', content);

    expect(patterns.map((p) => [p.value, p.resolvedValue, p.type, p.column])).toEqual([
      ['a\\/b', undefined, PatternType.REGEX, 35],
      ['a\\}b', undefined, PatternType.REGEX, 45],
      ['\\.', undefined, PatternType.REGEX, 55],
      ['lib/', undefined, PatternType.PATH, 73]
    ]);
  });

  it('should limit the regexes of a nested config to its directory', () => {
    const content = '%{configs: [%{files: %{excluded: [~r"/deps/"]}}]}';

    expect(credoParser.parse('apps/web/.credo.exs', content)[0].basePath).toBe('apps/web');
    expect(credoParser.parse('apps\\web\\.credo.exs', content)[0].basePath).toBe('apps/web');
  });

  it('should limit the regexes of a config in a config directory to the project directory', () => {
    const content = '%{configs: [%{files: %{excluded: [~r"/deps/"]}}]}';

    expect(credoParser.parse('config/.credo.exs', content)[0].basePath).toBe('.');
    expect(credoParser.parse('apps/web/config/.credo.exs', content)[0].basePath).toBe('apps/web');
    expect(credoParser.parse('apps/config_x/.credo.exs', content)[0].basePath).toBe(
      'apps/config_x'
    );
  });

  it('should resolve the files strings of a config in a config directory against the project directory', () => {
    const included = '%{configs: [%{files: %{included: ["lib/", "apps/*/lib/"]}}]}';

    expect(stale('config/.credo.exs', included)).toEqual([]);

    const nested = '%{configs: [%{files: %{included: ["lib/"]}}]}';
    expect(stale('apps/web/config/.credo.exs', nested)).toEqual([]);
    expect(credoParser.parse('apps\\web\\config\\.credo.exs', nested)[0].basePath).toBe('apps/web');
  });

  it('should resolve the files strings of a root or nested config against its own directory', () => {
    const nested = '%{configs: [%{files: %{included: ["lib/"]}}]}';

    expect(stale('.credo.exs', nested)).toEqual([]);
    expect(stale('apps/web/.credo.exs', nested)).toEqual([]);
  });

  it('should report files strings missing from the project directory as stale', () => {
    const content =
      '%{configs: [%{files: %{included: ["gone/", "apps/*/gone/"], excluded: ["missing/"]}}]}';

    expect(stale('config/.credo.exs', content)).toEqual([
      '1:gone/',
      '1:apps/*/gone/',
      '1:missing/'
    ]);
    expect(stale('config/.credo.exs', '%{configs: [%{files: %{excluded: ["deps/"]}}]}')).toEqual(
      []
    );
  });

  it('should not match a files glob without a slash at any depth', () => {
    const star = '%{configs: [%{files: %{included: ["*.ex"]}}]}';

    expect(stale('.credo.exs', star)).toEqual(['1:*.ex']);
    expect(stale('config/.credo.exs', star)).toEqual(['1:*.ex']);

    const braces = '%{configs: [%{files: %{included: ["{lib,test}/", "{src,web}/"]}}]}';
    expect(stale('config/.credo.exs', braces)).toEqual(['1:{src,web}/']);
  });

  it('should keep requires strings relative to the config directory', () => {
    const content = '%{configs: [%{requires: ["./lib/a.ex"]}]}';
    const patterns = credoParser.parse('config/.credo.exs', content);

    expect(patterns[0].basePath).toBeUndefined();
    expect(patterns[0].matchDirectories).toBeUndefined();
    expect(stale('config/.credo.exs', content)).toEqual(['1:./lib/a.ex']);
  });

  it('should match the default excluded regexes against absolute paths', () => {
    const content = `%{configs: [%{
  files: %{
    excluded: [~r"/_build/", ~r"/deps/", ~r"/node_modules/", ~r"^deps/"]
  }
}]}`;

    expect(stale('.credo.exs', content)).toEqual(['3:/node_modules/', '3:^deps/']);
    expect(stale('config/.credo.exs', content)).toEqual(['3:/node_modules/', '3:^deps/']);
    expect(stale('.credo.exs', content.replace('/deps/"', '/a\\"b/"'))).toEqual([
      '3:/a\\"b/',
      '3:/node_modules/',
      '3:^deps/'
    ]);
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

  it('should ignore commented-out requires entries', () => {
    const content = `%{configs: [%{
  requires: ["./lib/a.ex"
    # "./gone/x.ex"]
}]}
`;

    expect(stale('.credo.exs', content)).toEqual([]);
  });

  it('should ignore commented-out strings and sigils in the files map', () => {
    const content = `%{configs: [%{
  files: %{
    included: [
      "lib/",
      # "gone/",
      # ~r"/gone/",
      # ~R"/gone/"
    ],
    excluded: [
      ~r"/deps/",
      # "gone/",
      # ~r"/gone/",
      # ~R"/gone/"
    ]
  }
}]}`;

    expect(stale('.credo.exs', content)).toEqual([]);
  });

  it('should ignore a comment after an active entry on the same line', () => {
    const content = `%{configs: [%{
  files: %{
    excluded: ["lib/", # "gone/"
      ~r"/deps/", # ~r"/gone/"
      ~R"/deps/" # ~R"/gone/"
      ~R"a\\"b", # "gone2/"
    ]
  }
}]}`;

    expect(stale('.credo.exs', content)).toEqual([]);
  });

  it('should report an active entry next to a comment at its own line and column', () => {
    const content = `%{configs: [%{
  files: %{
    excluded: ["lib/", # "gone/"
      "legacy/", ~r"/gone/"
    ]
  }
}]}`;
    const patterns = credoParser.parse('.credo.exs', content);

    expect(patterns.map((p) => [p.value, p.type, p.line, p.column])).toEqual([
      ['lib/', PatternType.PATH, 3, 16],
      ['/gone/', PatternType.REGEX, 4, 18],
      ['legacy/', PatternType.PATH, 4, 7]
    ]);
    expect(stale('.credo.exs', content)).toEqual(['4:/gone/', '4:legacy/']);
  });

  it('should not treat a hash inside a string or sigil as a comment', () => {
    const content = '%{configs: [%{files: %{excluded: ["a#b/", ~r"#", ~r/#/, ~r{#}, "lib/"]}}]}';
    const patterns = credoParser.parse('.credo.exs', content);

    expect(patterns.map((p) => [p.value, p.type])).toEqual([
      ['#', PatternType.REGEX],
      ['#', PatternType.REGEX],
      ['#', PatternType.REGEX],
      ['a#b/', PatternType.PATH],
      ['lib/', PatternType.PATH]
    ]);
  });

  it('should not let a quote or bracket in a comment change the files map', () => {
    for (const junk of ['"', "'", '[', ']', '{', '}']) {
      const content = `%{configs: [%{
  files: %{
    excluded: [~r"/deps/", # ${junk}
      "lib/"],
    included: ["src/"]
  },
  checks: [{A, "other/"}]
}]}`;
      const patterns = credoParser.parse('.credo.exs', content);

      expect(patterns.map((p) => p.value)).toEqual(['/deps/', 'lib/', 'src/']);
    }
  });

  it('should not treat a question mark at the end of a word as a character literal', () => {
    const content = `%{configs: [%{
  valid?
  files: %{included: ["lib/"]}
}]}`;

    expect(credoParser.parse('.credo.exs', content).map((p) => [p.value, p.line])).toEqual([
      ['lib/', 3]
    ]);
  });

  it('should read entries after a character literal', () => {
    const hash = '%{configs: [%{files: %{included: [?#, "lib/"]}}]}';
    const quote = '%{configs: [%{a: ?", files: %{included: ["lib/"]}}]}';
    const charlist = '%{configs: [%{a: ?\', files: %{included: ["lib/"]}}]}';
    const backslash = '%{configs: [%{files: %{included: [?\\\\, "lib/"]}}]}';
    const escapedQuote = '%{configs: [%{a: ?\\", files: %{included: ["lib/"]}}]}';
    const beforeBracket = '%{configs: [%{files: %{included: [?a]}, checks: [{A, "other/"}]}]}';

    expect(credoParser.parse('.credo.exs', hash).map((p) => p.value)).toEqual(['lib/']);
    expect(credoParser.parse('.credo.exs', quote).map((p) => p.value)).toEqual(['lib/']);
    expect(credoParser.parse('.credo.exs', charlist).map((p) => p.value)).toEqual(['lib/']);
    expect(credoParser.parse('.credo.exs', backslash).map((p) => p.value)).toEqual(['lib/']);
    expect(credoParser.parse('.credo.exs', escapedQuote).map((p) => p.value)).toEqual(['lib/']);
    expect(credoParser.parse('.credo.exs', beforeBracket).map((p) => p.value)).toEqual([]);
  });

  it('should ignore a comment with two quotes that read as a path', () => {
    const content = `%{configs: [%{
  files: %{
    excluded: ["lib/", # "x" "gone/"
    ]
  }
}]}`;

    expect(stale('.credo.exs', content)).toEqual([]);
  });

  it('should ignore a comment on the last line without a newline and in CRLF lines', () => {
    const noNewline = '%{configs: [%{files: %{excluded: ["lib/"]}}]} # "gone/"';
    const crlf =
      '%{configs: [%{\r\n  files: %{\r\n    excluded: ["lib/", # "gone/"\r\n    ~r"/deps/"]\r\n  }\r\n}]}';

    expect(stale('.credo.exs', noNewline)).toEqual([]);
    expect(stale('.credo.exs', crlf)).toEqual([]);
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
