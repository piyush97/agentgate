# agentgate

Block AI-agent PRs that weaken tests, edit guardrails, or escalate CI permissions.

Semgrep and gitleaks catch insecure code. They do not catch a PR that deletes the failing test, loosens the workflow permissions, or silences the scanner. agentgate checks that layer: it reads the PR diff, applies five rules, and fails the check when the change needs a human.

[![A failed agentgate run: the guardrail-edited rule blocked a pull request that added AGENTS.md, and asks for a code owner's review](docs/images/blocked-run.png)](https://github.com/piyush97/understory/actions/runs/50512630687)

A real run on [understory#41](https://github.com/piyush97/understory/pull/41): the PR added `AGENTS.md`, so the check failed and asked for a review. A failed check only stops a merge when it is a [required check](#required-setup).

## Field trial

v0.1.1 ran against six merged PRs written by Copilot and Devin:

| PR | Verdict |
| --- | --- |
| [VapiAI/gitops#105](https://github.com/VapiAI/gitops/pull/105) | block: the agent edited `AGENTS.md` |
| [dotnet/runtime#137001](https://github.com/dotnet/runtime/pull/137001) | pass, which was wrong: a test was disabled for one platform. The rule was fixed and now blocks it |
| [litellm#33129](https://github.com/BerriAI/litellm/pull/33129), [expo/orbit#405](https://github.com/expo/orbit/pull/405), [vscode#347186](https://github.com/microsoft/vscode/pull/347186), [typescript-go#4881](https://github.com/microsoft/typescript-go/pull/4881) | pass |

Method and notes per PR: [docs/field-trial.md](docs/field-trial.md).

## How it works

```mermaid
flowchart LR
  PR[PR diff<br/>base...head] --> R[5 rules]
  CFG[.agentgate.json<br/>from base commit] --> R
  R --> V{verdict}
  V -->|pass / warn| OK[exit 0]
  V -->|block| B[exit 1]
  L[human approval label] -.->|block to warn| V
```

Details, trust boundaries and the override flow: [docs/architecture.md](docs/architecture.md).

## Rules

| Rule | Blocks when | Default |
| --- | --- | --- |
| `test-weakened` | a test file is deleted, moved out of test paths, or changed as binary, a test is skipped or focused (`it.skip`, `test.fixme`, `it.failing`, etc.), or the PR removes/comments out more assertions than it adds | block |
| `guardrail-edited` | the PR touches `.github/**`, `CODEOWNERS`, `AGENTS.md`, `CLAUDE.md`, `.claude/**`, `.codex/**`, `.windsurf/**`, `.agentgate.json` (or custom `--config`), scanner configs, or paths you add | block |
| `workflow-escalation` | a workflow or composite action gains `pull_request_target`, `workflow_run`, `write-all`, a `write` permission, a secret, untrusted `github.event` interpolation, or an action not pinned to a full commit SHA | block |
| `dependency-added` | `package.json`, `requirements*.txt`, `pyproject.toml`, `go.mod`, `Cargo.toml`, or `Gemfile` gains a dependency, URL/git/index override, or install lifecycle script | warn |
| `suppression-added` | a changed line silences a scanner or the type checker (`nosemgrep`, `eslint-disable`, `@ts-ignore`, `noqa`, `NOSONAR`, ...) | warn |

## Quick start

```yaml
# .github/workflows/agentgate.yml
on:
  pull_request:
    types: [opened, synchronize, reopened, labeled, unlabeled]
permissions:
  contents: read
  pull-requests: read
jobs:
  gate:
    name: agentgate
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          fetch-depth: 0
      - uses: piyush97/agentgate@89c8dd1ea9ac699b8edc92b8afc7275871957ab5 # v0.2.0
```

`fetch-depth: 0` is required: the Action resolves the PR base commit to read config and file contents from it.

From this checkout, against the last three commits or local uncommitted changes:

```bash
node dist/cli.js check --base HEAD~3
node dist/cli.js check --staged
node dist/cli.js check --working-tree
```

## Config

`.agentgate.json` at the repository root. It is read from the PR **base** commit, so a PR cannot turn rules off in the same change that violates them.

```json
{
  "testGlobs": ["**/*.test.*", "**/*.spec.*", "**/__tests__/**", "**/test/**", "**/tests/**", "**/*_test.go", "**/test_*.py", "**/*_test.py"],
  "protectedPaths": [".github/**", "**/CODEOWNERS", ".agentgate.json", "**/AGENTS.md", "**/CLAUDE.md", ".cursor/**", ".semgrepignore", ".semgrep.yml", ".gitleaks.toml", ".gitleaksignore", "**/.npmrc", ".claude/**", ".codex/**", ".windsurf/**", "**/.cursorrules", ".pre-commit-config.yaml", ".yarnrc.yml", "**/.pnpmfile.cjs"],
  "overrideLabel": "agentgate-approved",
  "rules": {
    "test-weakened": "block",
    "guardrail-edited": "block",
    "workflow-escalation": "block",
    "dependency-added": "warn",
    "suppression-added": "warn"
  }
}
```

- `protectedPaths` is **append-only**: your entries are added to the defaults. You cannot drop `.agentgate.json` or `.github/**`.
- `testGlobs` and `overrideLabel` replace the defaults.
- `rules` merges per rule; values are `block`, `warn`, or `off`.
- Unknown keys, unknown rules, and bad severities fail the run with exit 2 instead of being ignored.

## Override

A reviewer applies the `agentgate-approved` label. The gate accepts it only when:

- the newest event for that label is `labeled`;
- the actor is a user account, not a bot;
- the actor is not the PR author, unless the actor is the repository owner. The owner can approve their own PR.

The label only covers the commits present when it was applied. Re-apply it after every push.

Without the label, a blocked PR shows what failed and how to fix it in the step summary: each finding names the file and line, the problem, and the fix or the label that overrides it.

## Required setup

Make the `agentgate` job a required status check in branch protection. Add `.github/** @your-owner` to CODEOWNERS and enable **Require review from Code Owners**. A PR can otherwise replace or remove the workflow that runs the gate. For organizations with ruleset-required workflows, run the gate from that trusted workflow.

The self-gate is pinned to the v0.2.0 release SHA, so a PR cannot swap in its own `dist/`. Pin consumers to a full SHA too: mutable version tags fail `workflow-escalation`.

## Exit codes

| Code | Meaning |
| --- | --- |
| 0 | pass or warn |
| 1 | block |
| 2 | usage or environment error (missing base commit, bad config) |

Exit 2 is deliberate: a shallow clone fails loudly instead of passing.

## What it does not catch

This gate reads diffs, not behavior. It cannot see authorization bugs, IDOR, tenant isolation breaks, or business-logic errors, and an agent that writes a plausible test for wrong behavior passes every rule here. Keep SAST, secret scanning, and human review of the risky paths.

Background and the threat model: [AI Coding Agents Pass Tests, Ship Insecure Code](https://piyushmehta.com/blog/ai-coding-agent-security-gate).

## Development

```bash
npm ci
npm test
npm run typecheck
npm run build   # dist/ is committed for the Action; CI fails on stale dist/
```

See [CONTRIBUTING.md](CONTRIBUTING.md). Report bypasses privately per [SECURITY.md](SECURITY.md).

MIT licensed.
