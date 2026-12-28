# pi-multica-doctor

[![CI](https://github.com/eiei114/pi-multica-doctor/actions/workflows/ci.yml/badge.svg)](https://github.com/eiei114/pi-multica-doctor/actions/workflows/ci.yml)
[![Publish](https://github.com/eiei114/pi-multica-doctor/actions/workflows/publish.yml/badge.svg)](https://github.com/eiei114/pi-multica-doctor/actions/workflows/publish.yml)
[![npm version](https://img.shields.io/npm/v/pi-multica-doctor.svg)](https://www.npmjs.com/package/pi-multica-doctor)
[![npm downloads](https://img.shields.io/npm/dm/pi-multica-doctor.svg)](https://www.npmjs.com/package/pi-multica-doctor)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Pi package](https://img.shields.io/badge/pi-package-purple.svg)](https://pi.dev/packages)
[![Trusted Publishing](https://img.shields.io/badge/npm-Trusted%20Publishing-blue.svg)](https://github.com/eiei114/pi-multica-doctor/blob/main/.github/workflows/publish.yml)

> Multica workspace health, one command.

## What this is

`pi-multica-doctor` is a TypeScript Pi package that reports read-only Multica workspace diagnostics as JSON. Run it as the `/multica-doctor-check` slash command, let an agent call the `multica_doctor_check` tool, or run the bundled CLI from a shell or script.

It surfaces problems and hints. It never repairs anything, never mutates Multica state, and never writes to your vault. All five probes really run today: `auth_context`, `cli_syntax`, `registry_tables`, `feedback_jsonl` and `stuck_runs`, and each one says in its own `detail` what it checked.

## Features

- Read-only diagnostics with a stable JSON report: `checks`, `pass`, `fail_count`, `failures`, and a per-check `results` array.
- `auth_context` probe: reports whether `MULTICA_TOKEN` is set and whether a stale `.multica/daemon_task_context.json` is left in the working directory. Presence only — the token value is never read or printed.
- `cli_syntax` probe: runs one local `multica issue status --help` command with a timeout and passes only when the help still shows the exact expected tokens (`issue status` and `<status>`). A missing `multica` CLI, a non-zero exit, a timeout, or a changed surface is a reported `fail` with a hint — never a silent pass. Help output and environment values are never printed.
- `registry_tables` probe: validates the `Projects` and `Local Issue Import mapping` tables in the vault's `4_Project/Multica-Agent-Strategy/Registry/managed-projects.md` against pinned header lines, verifies that each mapping key exists in `Projects`, and reports a missing file, a missing section, a changed header, a row with the wrong cell count or an unknown mapping key as a `fail` with a bounded section/line list.
- `feedback_jsonl` probe: parses every nonblank line of the `.jsonl` files directly in the vault's `feedback-events` directory and reports invalid lines as a bounded `file:line` list plus one short excerpt.
- `stuck_runs` probe: runs one local read-only `multica issue list --status in_progress --limit 100 --output json` query with a timeout and reports the `in_progress` issues whose `updated_at` is older than 24 hours with no linked pull request, bounded to ten identifiers plus "and N more". A missing CLI, a non-zero exit, a timeout or malformed JSON is a reported `fail` with a hint — never a silent pass.
- `results` lists one entry per check in `checks` order with its own `status` and `detail`, so a passing report still shows which probes really ran.
- Three entry points: a Pi slash command, a Pi tool for agents, and a CLI that prints the report to stdout and exits `0` on pass or `1` on fail.
- No direct network calls and no secret handling beyond token presence checks: the only external process is the local `multica` CLI, which the package queries read-only and never asks to write.

## Install

Install the published npm package into your user Pi settings:

```bash
pi install npm:pi-multica-doctor
```

Install into the current project instead:

```bash
pi install npm:pi-multica-doctor -l
```

The package also ships two CLI bins that point at the same compiled entry script, `pi-multica-doctor` and `multica-doctor-check`, so the checks can run without Pi. Node `>=22.18.0` is required.

## Quick start

With the package installed in Pi, run the slash command:

```txt
/multica-doctor-check
```

From a source checkout, load the extension without installing it and run the same command:

```bash
npm install
pi -e .
```

The CLI prints the same report. Run it from a source checkout:

```bash
node ./bin/multica-doctor-check.js
```

Set `OBSIDIAN_VAULT_ROOT` when the checkout is not the vault root.

## Usage

### Pi slash command

```txt
/multica-doctor-check
```

When Pi has a UI, the command never writes to stdout: it delivers the JSON report as a `multica-doctor-check` custom message in the transcript and notifies the UI with the pass/fail summary, so the live TUI stays intact. Without a UI (headless modes such as RPC), it prints the JSON report to stdout as before.

### Pi tool

Agents can call `multica_doctor_check` directly. The tool takes no parameters and returns JSON like:

```json
{
  "checks": [
    "auth_context",
    "cli_syntax",
    "registry_tables",
    "feedback_jsonl",
    "stuck_runs"
  ],
  "pass": true,
  "fail_count": 0,
  "failures": [],
  "results": [
    {
      "check": "auth_context",
      "status": "pass",
      "detail": "daemon_task_context.json: absent; MULTICA_TOKEN: present"
    },
    {
      "check": "cli_syntax",
      "status": "pass",
      "detail": "multica issue status --help exited 0 and shows: issue status, <status>"
    },
    {
      "check": "registry_tables",
      "status": "pass",
      "detail": "Projects and Local Issue Import mapping tables match their pinned headers and row widths, and every mapping key exists in Projects"
    },
    {
      "check": "feedback_jsonl",
      "status": "pass",
      "detail": "All 1 feedback-events JSONL file(s) have valid JSON lines"
    },
    {
      "check": "stuck_runs",
      "status": "pass",
      "detail": "No in_progress issue older than 24h without a linked PR"
    }
  ]
}
```

- **`auth_context`** checks that `MULTICA_TOKEN` is nonempty and that `.multica/daemon_task_context.json` is absent from the current working directory. It does not validate the token with Multica.
- **`feedback_jsonl`** parses each nonblank line of the `.jsonl` files directly in the vault's `feedback-events` directory. The probe looks for that directory under `OBSIDIAN_VAULT_ROOT` when the variable is set, and under the current working directory when it is unset, so `OBSIDIAN_VAULT_ROOT` takes precedence and there is no fallback to the working directory when the configured directory is missing. The directory is resolved from the `FEEDBACK_EVENTS_RELATIVE` constant in [`src/probes/feedback_jsonl.ts`](src/probes/feedback_jsonl.ts), and a failure `detail` names the relative path that was searched. Each line is parsed on its own, so a pretty-printed JSON object spread over several lines is reported as invalid. A missing or unreadable directory, an unreadable file, or an invalid JSON line fails the probe; an existing directory with no `.jsonl` files passes.
- **`cli_syntax`** runs the installed Multica CLI once, locally: `multica issue status --help`, with a 5-second timeout. It passes only when the command exits `0` and its help text contains the exact tokens exported as `EXPECTED_HELP_TOKENS` in [`src/probes/cli_syntax.ts`](src/probes/cli_syntax.ts) (`issue status` and `<status>`). The `multica` CLI must be installed and on `PATH`; a missing CLI, a non-zero exit, a timeout, or a changed help surface fails the check with an actionable hint instead of silently passing. Help output and environment values are never printed, and no network call is made.
- **`registry_tables`** reads the vault's `4_Project/Multica-Agent-Strategy/Registry/managed-projects.md` and validates its two tables: `## Projects` (8 columns) and `## Local Issue Import mapping` (5 columns). The registry file is resolved from the `MANAGED_PROJECTS_RELATIVE` constant in [`src/probes/registry_tables.ts`](src/probes/registry_tables.ts) under `OBSIDIAN_VAULT_ROOT` when the variable is set, and under the current working directory when it is unset, and a missing or unreadable file fails the check with a `detail` naming the relative path searched. Each table's header must match the pinned header line exported as `PROJECTS_HEADER` or `LOCAL_ISSUE_IMPORT_HEADER`, and every row must have its header's cell count. The probe also verifies that each mapping key exists in `Projects`: the first cell (`project_key`) of every valid `## Local Issue Import mapping` row must be the `project_key` of a valid `## Projects` row, because the Local Issue Import Seeder keys on that column to resolve a `multica_project_id`. A missing section, a changed header, a malformed row or an unknown mapping key fails the check with a `detail` that names the section and line — and, for an unknown key, the key itself and nothing else from the row — bounded to a short list plus "and N more", with each unknown key reported once. The probe is read-only: it never writes or creates the registry file.
- **`stuck_runs`** runs the installed Multica CLI once, locally and read-only: `multica issue list --status in_progress --limit 100 --output json`, with a 15-second timeout. It parses the JSON envelope and keeps the issues whose `status` is `in_progress`, whose `updated_at` is older than the `STUCK_AGE_MS` constant (24 hours) in [`src/probes/stuck_runs.ts`](src/probes/stuck_runs.ts), and whose `pull_request` and `pull_request_url` are both absent or empty. Nothing stuck passes with the detail "No in_progress issue older than 24h without a linked PR"; otherwise the check fails with a detail listing at most ten identifiers plus "and N more" and a hint naming them, so the operator can update or cancel each stuck issue or link its pull request. Malformed entries are skipped instead of failing the probe, while a missing `multica` CLI, a non-zero exit, a timeout, invalid JSON or an unexpected envelope fails the check with an actionable hint instead of silently passing. The probe never prints issue bodies or environment values, and it never calls `issue status`, `issue update` or `issue comment`: Multica state is left untouched.

### CLI

```bash
node ./bin/multica-doctor-check.js
```

The CLI writes the JSON report to stdout whether the checks pass or fail. It exits with status `0` when `pass` is `true` and `1` when `pass` is `false`. On failure, see `fail_count` and `failures` in the report. On any run, `results` shows which probes really ran. A startup error may exit without a report. Set `OBSIDIAN_VAULT_ROOT` if the checkout isn't the vault root.

The installed package exposes the same checks as the bins `pi-multica-doctor` and `multica-doctor-check`, so `npx pi-multica-doctor` and `npx multica-doctor-check` work after installing the package: both bins run the compiled JavaScript entry in `dist/`, with no TypeScript loading at runtime.

## Package contents

| Path | Purpose |
|---|---|
| `bin/multica-doctor-check.js` | Source-checkout CLI entry and the Pi `multica-doctor-check` command |
| `dist/` | Compiled JavaScript (`dist/bin/multica-doctor-check.js` and `dist/src/`) that both installed bins run |
| `extensions/index.ts` | Pi extension entry: registers the `/multica-doctor-check` command and the `multica_doctor_check` tool |
| `src/multica_doctor_check.ts` | Check runner and the JSON report contract (`CHECK_NAMES`, `results`) |
| `src/probes/auth_context.ts` | `auth_context` probe |
| `src/probes/cli_syntax.ts` | `cli_syntax` probe and its expected help-token contract |
| `src/probes/registry_tables.ts` | `registry_tables` probe and the pinned managed-projects table headers |
| `src/probes/feedback_jsonl.ts` | `feedback_jsonl` probe and feedback-events directory discovery |
| `src/probes/stuck_runs.ts` | `stuck_runs` probe and its read-only `multica issue list` contract |
| `README.md`, `LICENSE`, `CHANGELOG.md`, `CONTRIBUTING.md`, `SECURITY.md`, `CODE_OF_CONDUCT.md` | Shipped package docs |

Those are the paths listed in `files` in [`package.json`](package.json); `tests/` and the GitHub workflows stay in the repository and are not part of the npm tarball.

## Development

```bash
npm install
npm run ci
pi -e .
```

`npm run ci` runs `npm run check`: `tsc --noEmit`, `node --test tests/*.test.mjs`, and `npm pack --dry-run`. Run `npm pack --dry-run` yourself whenever you add, remove, or rename a shipped file. CI runs the same command on Ubuntu, Windows, and macOS. See [`CONTRIBUTING.md`](CONTRIBUTING.md).

`npm run smoke:pi` drives the actual pinned Pi CLI over RPC against isolated fixtures for all five probes and writes `.tmp/pi-sdk-smoke.json`; pass `--update-curated-report` to refresh the committed evidence under `docs/verification/`. It runs locally after extension or Pi SDK changes and is kept separate from `npm run ci` until it has been exercised on every CI runner.

`npm run build` emits the compiled CLI to `dist/` (`tsc -p tsconfig.build.json`), the output both installed bins run; `prepack` runs the same build before `npm pack`. `npm run typecheck` is the `--noEmit` gate. `dist/` is git-ignored build output, never committed.

## Release

Publishing uses npm Trusted Publishing by GitHub OIDC (`id-token: write` in [`.github/workflows/publish.yml`](https://github.com/eiei114/pi-multica-doctor/blob/main/.github/workflows/publish.yml)). No `NPM_TOKEN` is stored in repository secrets, and none should be added.

Pushes and merges to `main` run CI only. A release is prepared in a pull request and then started explicitly:

1. The `version` bump in `package.json` and the matching `CHANGELOG.md` entry ride in the same pull request. The workflows read the version from `package.json` on `main`.
2. After that pull request merges, an owner dispatches [`.github/workflows/auto-release.yml`](https://github.com/eiei114/pi-multica-doctor/blob/main/.github/workflows/auto-release.yml) on `main` with `release_authorized` set to `true`. It refuses a `package.json` version that is not a stable SemVer (`X.Y.Z`, no leading zeros), skips when the version matches the last `v*` tag or the tag already exists, and otherwise creates and pushes `v<version>`, opens the GitHub release, and triggers `publish.yml` for that tag.
3. `publish.yml` checks out the ref, runs `npm ci` and `npm run ci`, skips a version that npm already has, and runs `npm publish --access public`.

`publish.yml` also runs on a `v*.*.*` tag push, on a published GitHub release, on a manual dispatch with an optional `ref`, and when the workflow file itself changes on `main`. Ordinary maintenance verification must not publish: do not tag or dispatch these workflows unless a release is authorized.

## Docs

- [`CHANGELOG.md`](CHANGELOG.md) — released versions and notable changes
- [`CONTRIBUTING.md`](CONTRIBUTING.md) — development setup, local Pi testing, and the pull request checklist
- [`SECURITY.md`](SECURITY.md) — supported versions and vulnerability reporting
- [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md) — community expectations

This README is the entry point on both GitHub and npm; the package ships no separate `docs/` directory. Repository-only `npm run smoke:pi` evidence lives under `docs/verification/` and is not packed.

## Security

Pi packages can execute code with your local user permissions. Review extensions before installing third-party packages.

This package is read-only: it checks whether `MULTICA_TOKEN` is set without reading its value, looks for a stale `.multica/daemon_task_context.json`, runs one local `multica issue status --help` command and one local read-only `multica issue list` query, validates the managed-projects registry tables, and parses feedback JSONL files. It makes no direct network call, writes nothing, and never mutates Multica state.

Only the latest published version receives security fixes. To report a vulnerability, see [`SECURITY.md`](SECURITY.md).

## Links

- npm: https://www.npmjs.com/package/pi-multica-doctor
- GitHub: https://github.com/eiei114/pi-multica-doctor
- Issues: https://github.com/eiei114/pi-multica-doctor/issues

## License

MIT — see [`LICENSE`](LICENSE).
