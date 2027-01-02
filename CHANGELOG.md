# Changelog

All notable changes to lostconf will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed
- Match glob and regex patterns against the scanned file set without copying it for every pattern
### Fixed
- A config file that cannot be checked (e.g. no read permission, or a pattern pointing through a directory that cannot be searched) is now reported on stderr and makes `--fail-on-stale` exit 2 instead of being skipped in silence, so a run no longer prints "No stale patterns found" and exits 0 when a config was not checked; a path that cannot name an existing file (too long for the file system, behind a symlink loop) now counts as not present instead of losing every finding in that config
- Credo `files.included`/`files.excluded` entries now resolve against the project directory (the parent of `config/` for `config/.credo.exs`), as credo resolves them from the directory it runs in: globs naming a directory (e.g. `apps/*/lib/`) count as present when that directory exists, and globs without a slash (e.g. `*.ex`) match only files and directories directly in that directory instead of at any depth, so the generated default `included` list is no longer reported as stale and a root `*.ex` with only nested `.ex` files now is
- Check credo `~r` regexes in `files` the way credo applies them, against each file's absolute path below the project directory (the config's directory, or its parent for `config/.credo.exs`): the generated defaults `~r"/_build/"`, `~r"/deps/"` and `~r"/node_modules/"` are no longer reported as missing files, a quoted string after a regex with an escaped quote on the same line is no longer skipped, a regex that does not look like one (`~r"legacy"`) is no longer checked as a glob, and a regex anchored to a relative path (`~r"^lib/old"`) is reported as stale, because it never matches. Regexes with modifiers (`~r"/deps/"i`) or with PCRE-only syntax that JavaScript reads differently (e.g., `\A`, `(?i)`) are skipped
- `.prettierignore` and `.eslintignore` now use the gitignore rules of the other ignore files: a pattern with no `/` other than a trailing one matches at any depth, globs also match directories, a leading `/` anchors the pattern and the escapes `\#`, `\!` and a trailing `\ ` are unescaped
- Count an any-depth ignore-file name as present when it matches only a nested default-ignored directory (e.g. `node_modules` with only `pkg/node_modules`)
- Count a symlink with a default-ignored name as present when it points to a directory or a file, as for other names (e.g. `node_modules` in `.gitignore` with only `pkg/node_modules -> ../real`)
- Count a `.git` file (git worktree or submodule) as present, instead of reporting `.git` references as stale
- `--no-progress` (listed in `--help`) is accepted again and disables the progress indicator instead of failing with `Unknown option`
- `.stylelintignore`, `.alexignore` and `.markdownlintignore` now use the gitignore rules of the other ignore files: a pattern with no `/` other than a trailing one matches at any depth, globs also match directories, a leading `/` anchors the pattern and the escapes `\#`, `\!` and a trailing `\ ` are unescaped
- Sort findings by file, line, column and pattern, so text, JSON and SARIF output is byte-identical between runs on the same tree
- Match regex patterns in a config inside a subdirectory against file paths relative to that config's directory or to the scan root, instead of reporting every such regex as stale
- lefthook `skip`, sqlfluff `ignore`/`ignore_templated_areas` and tflint plugin `source` are no longer checked as file paths: they hold git states, error categories, a boolean and a GitHub repository, so realistic values were reported as stale
- bandit `tests`, bundler-audit `ignore` and hadolint `ignored`/`trustedRegistries` are no longer checked as file paths: they hold test IDs, advisory IDs, rule codes and registry hosts, so realistic values were reported as stale
- Stop checking phpcs and PMD `<exclude name>` (sniff codes and rule names) and SpotBugs `<Bug pattern>` (bug pattern types) as files
- commitlint `ignores`, gitleaks `allowlist.regexes`, pytest `python_classes`/`python_functions` and coverage `exclude_lines` are no longer checked as file patterns: they match commit messages, secrets, test names and source lines, so realistic values were reported as stale. pytest `python_files` is always matched as an fnmatch pattern, never as a regex (e.g. `check_v+.py`)
- Credo values outside `files.included`/`files.excluded` and `requires` (e.g. check params such as `ignore_names`) and clang-format `IncludeCategories` regexes and `SortIncludes` values are no longer checked as file patterns: they match module names, `#include` spellings and sort modes, not files
- Text output always leaves at least two spaces between location, pattern and reason, also when a value fills or overflows its column, and pads the pattern column by its visible width when colors are on
- Config discovery skips the same default-ignored directories as the file scan (`vendor`, `.venv`, `venv`, `.tox`, `coverage`, `.next`, `__pycache__`, ...), so configs inside them (e.g. vendored gems) are no longer checked
- Jest `*PathIgnorePatterns` are always matched as regexes against the absolute path of files and directories below the `rootDir` (e.g. `__perf__`, `/node_modules/`), `<rootDir>` and the `rootDir` option are resolved as Jest does, and values with JSON escapes are reported at their real line, instead of reporting present paths as stale
- RuboCop `!ruby/regexp` entries in `Exclude`/`Include` are checked as regexps (Ruby `\A`, `\z`, `\Z` anchors mapped; entries with flags or Ruby-only syntax such as `\h` or `[[:alpha:]]` skipped) at their real line, instead of being reported as missing absolute paths at line 1; plain strings are always matched as paths or globs, never as regexps (e.g. `lib/c++_ext.rb`)
- Match gitleaks `paths` in the top-level `allowlist` and in rule allowlists always as regexes, as gitleaks does (e.g. `gitleaks\.toml`, `tests/e2e/.*`), instead of reporting present files as stale. A value that is not a valid regex (e.g. `*.py`) or matches only as a path or glob (e.g. `./src`) is now reported, and values with Go-only syntax that JavaScript rejects or reads differently (e.g. `(?i)`, `[[:alpha:]]`, `\z`) are skipped. In every config, a regex that starts with the literal path of an existing default-ignored directory (e.g. `\.venv/.*`) counts as present. A path or glob with a name too long for the file system before a default-ignored directory (e.g. `<256 characters>/vendor/x`) is reported, instead of hiding all findings of its config
- Report pyproject.toml findings at the line and column of their own key or array element, instead of the first place the same text appears in the file; values with TOML escapes (e.g. `\\.`) or in multi-line strings are no longer reported at line 1
- Report each RuboCop `Exclude`/`Include` finding at the line and column of its own entry, instead of reporting every occurrence of a repeated value at the first one's line; entries in flow lists (e.g. `Exclude: ["a", "b"]`) are now reported at their own position and entries aliased to a scalar (e.g. `- *anchor`) at the anchor's line and column, instead of line 1; a config that uses one anchor 100 or more times is now reported instead of being skipped entirely, and an entry with an unknown alias (e.g. `- *missing`) is skipped on its own instead of dropping every finding in the config
- Match pylint `ignore`, isort `skip` and flake8 `exclude`/`extend-exclude` names without a `/` against files and directories at any depth below the config's directory (e.g. `migrations` with only `app/migrations`), match flake8 `per-file-ignores` names and the globs without a `/` of these flake8 keys against files at any depth (e.g. `settings.py` with only `app/settings.py`), and accept in coverage `run.source` in `pyproject.toml` the name of a package or module at any depth (e.g. `pkg.sub` with `src/pkg/sub/` or `src/pkg/sub.py`), instead of being reported as stale
- A trailing `/**` in a gitignore-format ignore file no longer matches a file named after the directory: `foo/**` is reported as stale when only a file named `foo` exists, instead of reading as present
- Credo `~R` regex sigils are checked as regexes against absolute paths like `~r` ones, instead of `~R"/deps/"` being reported as a missing path and `~R/deps/` and `~R{deps/}` being ignored; a `~R` value with an escaped closing quote (e.g. `~R"a\"b"`) is skipped, and a `{...}` sigil with an escaped `}` is now checked for both `~r` and `~R` instead of skipped
- Commented-out entries in `.credo.exs` are no longer reported as stale: a commented-out path, glob, `~r` or `~R` regex in `files.included`/`files.excluded` or in `requires` is ignored, whether on a full comment line or after an active entry, and quoted text inside a comment no longer produces findings of its own; a `?` character literal (`?#`, `?"`, `?'`) is no longer read as a comment, string or charlist start that loses the entries after it

## [0.5.0] - 2026-11-10

### Added
- Respect the `NO_COLOR` environment variable and disable ANSI colors when stdout is not a TTY

### Changed
- Replaced `chalk` dependency with inline ANSI color helpers (zero-dependency text coloring)
- Replaced `commander` dependency with Node.js built-in `node:util parseArgs` (stable since Node 18.3)
- Replaced `micromatch` dependency with `picomatch` (already a transitive dependency via `fast-glob`)
- Reduced runtime dependencies from 6 to 4: `fast-glob`, `picomatch`, `smol-toml`, `yaml`
- Minimum supported Node.js version is now 18.3.0 (required for `node:util parseArgs`)

### Fixed
- Symlinks no longer cause false stale findings: symlinks to files and directories count as present, paths through a directory symlink are checked against their target, and config discovery no longer follows directory symlinks (a symlink cycle no longer yields duplicate configs)
- Paths with a trailing `/` (`docs/`, `./logs/`) now match existing directories
- Ignore files (`.gitignore`, `.remarkignore`, ...): a leading `/` anchors the pattern to the ignore file's directory instead of the filesystem root, and the escapes `\#`, `\!` and a trailing `\ ` are unescaped; findings for anchored patterns now show the pattern without the leading `/`
- Ignore files: a pattern with no `/` other than a trailing one (`NOTES.md`, `*.log`, `logs/`) now matches at any depth below the ignore file's directory (not in `.dockerignore`, where every pattern, globs included, now matches from the build context root only, so `*.log` no longer matches `a/x.log`), and globs (`**/fixtures`, `spec/*`) also match directories
- References inside a default-ignored directory that the scan skips (`node_modules`, `.git`, `vendor`, `.venv`, ...) now count as present when that directory exists (`vendor/**/*`, `.venv/lib/a.py`), instead of being reported as stale

## [0.4.0] - 2026-01-27

### Added
- Support for 5 new ignore file parsers (Issue #5):
  - **remark** (`.remarkignore`) - Markdown processor ignore file
  - **lychee** (`.lycheeignore`) - Link checker ignore file
  - **secretlint** (`.secretlintignore`) - Secret detection ignore file
  - **VS Code** (`.vscodeignore`) - VS Code extension ignore file
  - **git-leaks** (`.ignoresecrets`) - Gitleaks alternative ignore file
- Total supported configuration files increased from 62+ to 67+

### Fixed
- `--skip-ignore-files` now properly skips `.stylelintignore` files (Issue #5)
- `--skip-ignore-files` now dynamically skips all ignore file parsers (names ending with 'ignore')
- Future-proof: new ignore file parsers are automatically skipped when using `--skip-ignore-files`

## [0.3.0] - 2026-01-26

### Added
- Support for 10 new popular linters and configuration tools:
  - **ESLint Flat Config** (`eslint.config.json`) - New ESLint v9+ flat configuration format (JSON only)
  - **Oxlint** (`.oxlintrc.json`) - Fast Rust-based JavaScript/TypeScript linter
  - **commitlint** (`.commitlintrc`, `.commitlintrc.json`) - Commit message linting
  - **lint-staged** (`.lintstagedrc`, `.lintstagedrc.json`) - Run linters on staged files
  - **lefthook** (`lefthook.yml`, `.lefthook.yml`) - Fast Go-based git hooks manager
  - **pre-commit** (`.pre-commit-config.yaml`) - Python-based git hooks framework
  - **ansible-lint** (`.ansible-lint`, `.ansible-lint.yaml`) - Ansible playbook linter
  - **SQLFluff** (`.sqlfluff`, `setup.cfg`) - SQL linter supporting 24+ dialects
  - **buf** (`buf.yaml`, `buf.work.yaml`) - Protocol Buffers linter and generator
  - **alex** (`.alexignore`, `.alexrc`, `.alexrc.json`) - Inclusive language linter
- Support for 4 essential Ruby/Rails linters:
  - **Brakeman** (`config/brakeman.yml`, `.brakeman.yml`) - Security vulnerability scanner for Rails
  - **Reek** (`.reek.yml`, `.reek`, `config.reek`) - Code smell detector for Ruby
  - **bundler-audit** (`.bundler-audit.yml`) - Dependency vulnerability scanner
  - **YARD-Lint** (`.yard-lint.yml`) - Documentation linter for YARD docs
- Total supported configuration files increased from 48+ to 62+
- Comprehensive test coverage with 140+ new tests for all new parsers

### Changed
- Updated README with new linter documentation and usage examples

### Fixed
- Alex parser no longer attempts to validate linguistic terms as file paths
- SQLFluff parser now correctly identifies path-related fields (excludes rule IDs and file extensions)
- Commitlint parser logic improved to properly filter npm packages vs. local file paths
- Unused parameter warnings fixed in buf and sqlfluff parsers

## [0.2.1] - 2026-01-26

### Fixed
- Minor documentation updates

## [0.2.0] - 2026-01-26

### Added
- Smart severity classification system (LOW, MEDIUM, HIGH)
- Progress indicator for scanning large repositories
- `--min-severity` option to filter findings by severity level
- `--show-all` flag to show all findings including low severity
- `--skip-ignore-files` option to skip common ignore files
- `--exclude-parsers` option to exclude specific parsers
- `--no-progress` option to disable progress indicator
- Comprehensive validation report across 10 major OSS projects
- Automated NPM publishing workflow with provenance attestation
- Release automation script for streamlined version bumping
- NPM publishing guide with setup instructions
- CHANGELOG.md following Keep a Changelog format
- `.npmignore` to control published package contents

### Changed
- Default behavior now hides LOW severity patterns (use `--show-all` to see them)
- Improved path resolution for relative patterns in nested configs
- Enhanced output formatting with severity indicators

### Fixed
- Path resolution bug causing false positives in nested configuration files
- 52% reduction in false positives for projects like Vite

## [0.1.0] - 2026-01-26

### Added
- Initial release of lostconf meta-linter
- Support for 48+ configuration file types across 15+ languages
- File path, glob pattern, and regex pattern validation
- Multiple output formats: text, JSON, SARIF
- CI/CD integration support
- GitHub Code Scanning integration via SARIF
- Built-in parsers for:
  - JavaScript/TypeScript: ESLint, Prettier, TypeScript, Jest, Stylelint, Biome, Deno
  - Python: pytest, mypy, ruff, black, isort, flake8, pylint, bandit, pyright
  - Ruby: RuboCop
  - Go: golangci-lint
  - Rust: rustfmt, clippy
  - Java: Checkstyle, PMD, SpotBugs
  - Kotlin: detekt
  - PHP: PHP_CodeSniffer, PHPStan
  - Swift: SwiftLint
  - C/C++: clang-tidy, clang-format
  - Scala: Scalafmt, Scalafix
  - Elixir: Credo
  - .NET: EditorConfig, MSBuild
  - Shell: ShellCheck
  - YAML: yamllint
  - Terraform: TFLint
  - Security: Semgrep, Gitleaks
  - Docker: Hadolint
  - General: Git (.gitignore), Docker (.dockerignore), markdownlint
- Command-line options:
  - `--format` (text, json, sarif)
  - `--output` (write to file)
  - `--include` / `--exclude` (filter config files)
  - `--fail-on-stale` (exit code 1 for CI)
  - `--quiet` / `--verbose` (output control)
- Comprehensive test suite with 168+ tests
- Full TypeScript type definitions
- MIT License

### Documentation
- README with detailed usage instructions
- API documentation for programmatic usage
- Examples for CI/CD integration
- Contributing guidelines

[Unreleased]: https://github.com/mensfeld/lostconf/compare/v0.5.0...HEAD
[0.5.0]: https://github.com/mensfeld/lostconf/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/mensfeld/lostconf/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/mensfeld/lostconf/compare/v0.2.1...v0.3.0
[0.2.1]: https://github.com/mensfeld/lostconf/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/mensfeld/lostconf/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/mensfeld/lostconf/releases/tag/v0.1.0
