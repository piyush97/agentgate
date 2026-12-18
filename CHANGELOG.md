# Changelog

## 0.2.0 (2026-12-17)

- `test-weakened` now counts bare Python `assert` statements, strips single-line comment prefixes before counting assertions (catching commented-out assertions), and flags Playwright `test.fixme` / `test.describe.fixme` and Jest/Vitest `.failing` markers.
- `workflow-escalation` now checks composite actions (`.github/actions/**/action.ya?ml`), flags `workflow_run`, quoted/flow YAML permissions, and indexed untrusted expressions (`commits[0].message`), ignores YAML comments, and reports all findings on a line.
- `dependency-added` now flags URL/git/file spec swaps, `overrides`/`resolutions`/`pnpm.overrides`, extra npm lifecycle scripts (`prepack`, `postpack`, `preprepare`, `postprepare`, `prepublish`, `prepublishOnly`), and pip index options (`--extra-index-url`, `--index-url`, `--find-links`, `--trusted-host`), and adds support for `pyproject.toml`, `go.mod`, `Cargo.toml`, and `Gemfile`.
- `guardrail-edited` now auto-protects custom `--config` paths and adds `.claude/**`, `.codex/**`, `.windsurf/**`, `**/.cursorrules`, `.pre-commit-config.yaml`, `.yarnrc.yml`, and `**/.pnpmfile.cjs` to default `protectedPaths`.
- Action override verification now jumps to `rel="last"` on busy PRs (>1,000 events) instead of stopping after 10 forward pages.
- CLI adds `agentgate check --staged` and `agentgate check --working-tree` for local and pre-commit checks.
- Performance: replaced N+1 per-file `git diff` spawns with a single `git diff` and zero-split parser, collapsed `git.show()` to a single spawn with blob caching, precompiled glob matchers, and merged `test-weakened` into a single pass (~19–25x faster on large PRs).

## 0.1.3 (2026-11-21)

- `test-weakened` now counts C# (`Assert.*`, `CollectionAssert.*`, `StringAssert.*`), Rust (`assert!`, `assert_eq!`, `debug_assert!`) and GoogleTest (`EXPECT_*`, `ASSERT_*`) assertions in the net-assertion-loss check. Before, deleting them did not trip the check.
- `test-weakened` now flags more skip and focus markers: Jest/Vitest `.skip.each`, `.only.each` and `test.concurrent.skip`, Jasmine/Jest `fit`/`fdescribe`, RSpec/Minitest `xit`/`xdescribe`/`fcontext`/`skip "reason"`, `pytest.skip()`, `pytest.xfail()`, `self.skipTest()`, NUnit/MSTest `[Ignore]`, and Rust `#[ignore]`.

## 0.1.2 (2026-11-21)

- `test-weakened` now flags xUnit skip markers: `[ActiveIssue(...)]` and `Skip =` on `[Fact]`/`[Theory]`. Found in a field trial where a .NET test disabled this way passed the gate.
- Add `docs/field-trial.md`, a run of agentgate against six merged AI-agent PRs.

## 0.1.1 (2026-11-07)

- Explain blocking findings, fixes and override steps in reports.
- Let the repository owner approve their own PR with the configured override label. Other authors cannot self-approve; bot approvals remain rejected.
- Change the action display name to `Agentgate by piyush97` to avoid the GitHub Marketplace name collision. Repository and CLI names are unchanged.

## 0.1.0 (2026-11-01)

- Rules: `test-weakened`, `guardrail-edited`, `workflow-escalation`, `dependency-added`, `suppression-added`.
- `agentgate check` CLI with Markdown and JSON output.
- GitHub Action with step summary, annotations, `verdict` output, and human-only label override.
- Config read from the PR base commit; append-only `protectedPaths`.
