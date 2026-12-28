# Changelog

All notable changes to this project will be documented in this file.

This project follows semantic versioning.

## [0.5.2] - 2026-12-29

### Added

- Add the Pi SDK smoke harness (`scripts/pi-sdk-smoke.mjs`, `scripts/pi-sdk-smoke-contract.mjs`, `npm run smoke:pi`) and its contract and package peer-compatibility tests. It drives the actual pinned Pi CLI 1.10.0 over RPC against isolated fixtures: a fake `multica` CLI, a valid registry file, a feedback-events directory and a known `MULTICA_TOKEN` presence/absence, so all five probes are exercised on load, happy, error, reload and host-shell paths. The generated evidence lives in `docs/verification/pi-sdk-smoke.json`; the harness stays a standalone local check rather than part of `npm run ci` until it has been confirmed on every CI runner.
- Add `tests/release-trigger-contract.test.mjs` for `main`'s manual, `release_authorized`-gated release flow and publish boundary, and validate in `.github/workflows/auto-release.yml` that the `package.json` version is a stable SemVer without leading zeros before creating a tag or release.

### Fixed

- Return a copy of `Text.render()` output from the `multica_doctor_check` tool's `renderCall` and `renderResult` components (`extensions/index.ts`), so a host that mutates the returned lines cannot corrupt pi-tui's cached array; add `tests/tool-renderer.test.mjs`.

## [0.5.1] - 2026-12-29

### Changed

- Update the Pi SDK development dependencies to 1.10.0 (`@earendil-works/pi-agent-core`, `@earendil-works/pi-ai`, `@earendil-works/pi-coding-agent` and `@earendil-works/pi-tui`) and `@types/node` to 26.6.12, so every Pi SDK package the repository develops against is on 1.10.0. `typebox` stays pinned to 1.3.27 (the exact version `@earendil-works/pi-coding-agent` 1.10.0 requires) and `typescript` stays at 6.0.3. No shipped probe, CLI or report behaviour changes.
- Set `target-branch: main` on both entries in `.github/dependabot.yml` so Dependabot opens future updates against `main`, the release branch, instead of the old default branch.

## [0.5.0] - 2026-12-13

### Added

- `registry_tables` now validates the `Local Issue Import mapping` keys against the `Projects` table (`src/probes/registry_tables.ts`): the first cell (`project_key`) of every valid mapping row must be the `project_key` of a syntactically valid `## Projects` row, because the Local Issue Import Seeder keys on that column to resolve a `multica_project_id`. An unknown key is a reported `fail` whose entry reads `Local Issue Import mapping: line <n>: project_key "<key>" is not in the Projects table`, deduplicated so one key is reported once, listed after the existing section/header/cell-count problems and still bounded by `MAX_REPORTED_LOCATIONS` plus "and N more". Only the key is named, never the registry's other cells; a `## Projects` row with an empty notes cell and a mapping row with empty optional columns still pass, and no unknown key is reported while a table's own section or header is broken, so the new rule adds no misleading noise. The passing `detail` now reads "Projects and Local Issue Import mapping tables match their pinned headers and row widths, and every mapping key exists in Projects", and the failure `hint` names the new rule. The probe stays read-only — it never writes, creates or repairs the registry file, and a read failure is never turned into a pass. The README's `registry_tables` feature bullet, JSON `checks` example and check description match the new behaviour, and `tests/registry-tables.test.mjs` covers the unknown key, its deduplication, the empty optional cells, the problem order and the bounded detail.

## [0.4.0] - 2026-12-13

### Added

- Implement the `stuck_runs` probe (`src/probes/stuck_runs.ts`), so every advertised check now really runs and the report can fail on stuck runs: it executes one local, read-only `multica issue list --status in_progress --limit 100 --output json` with a 15-second timeout, parses the JSON envelope, and reports the `in_progress` issues whose `updated_at` is older than `STUCK_AGE_MS` (24 hours) with both `pull_request` and `pull_request_url` absent or empty. Nothing stuck passes with the detail "No in_progress issue older than 24h without a linked PR"; otherwise the check fails with a detail listing at most `MAX_REPORTED_ISSUES` (10) identifiers plus "and N more" and a hint naming them, so the operator can update or cancel each stuck issue or link its pull request. Malformed entries are skipped instead of crashing the probe, while a missing `multica` CLI, a spawn error, a timeout, a non-zero exit, invalid JSON or an unexpected envelope is a reported `fail` with an actionable hint instead of the previous stubbed pass. Issue bodies and environment values are never printed, and the probe never mutates Multica state — no `issue status`, `issue update` or `issue comment` call. The command runner is injected (`StuckRunsDeps`), `probeOverrides` keeps working, and no dependency is added. The README's "What this is" sentence, feature list, check descriptions, JSON `results` example, Package contents table and Security notes match the new behaviour, the fake `multica` CLI used by the end-to-end tests now answers the list query, and `tests/stuck-runs.test.mjs` covers the pass and fail branches with injected deps.

## [0.3.0] - 2026-12-08

### Added

- Implement the `registry_tables` probe (`src/probes/registry_tables.ts`): it reads the vault's `4_Project/Multica-Agent-Strategy/Registry/managed-projects.md` (under `OBSIDIAN_VAULT_ROOT` when set, otherwise the working directory) and validates the `## Projects` (8 columns) and `## Local Issue Import mapping` (5 columns) tables against the pinned header lines exported as `PROJECTS_HEADER` and `LOCAL_ISSUE_IMPORT_HEADER`. A missing or unreadable registry file, a missing section, a changed header, or a row whose cell count differs from its header is now a reported `fail` whose detail names the section and line, bounded to a short list plus "and N more", instead of the previous stubbed pass. The probe is read-only — it never writes or creates the registry file and never touches Multica. Dependencies are injected (`RegistryTablesDeps`), `probeOverrides` keeps working, and `stuck_runs` remains the only stubbed check. The README's feature list, check descriptions, JSON `results` example and Package contents table match the new behaviour.

## [0.2.0] - 2026-12-07

### Added

- Implement the `cli_syntax` probe (`src/probes/cli_syntax.ts`): it runs one local `multica issue status --help` command with a 5-second timeout and passes only when the help exits `0` and still shows the exact expected tokens exported as `EXPECTED_HELP_TOKENS` (`issue status` and `<status>`). A missing `multica` CLI, a spawn error, a timeout, a non-zero exit, or a changed help surface is now a reported `fail` with a bounded detail and an actionable hint instead of the previous stubbed pass. Help output and environment values are never printed, and no network call is made. The command runner is injected (`CliSyntaxDeps`), `probeOverrides` keeps working, and `registry_tables`/`stuck_runs` remain the only stubbed checks. The README's feature list, check descriptions, JSON `results` example and Package contents table match the new behaviour.

## [0.1.10] - 2026-12-05

- Stop the `/multica-doctor-check` slash command from printing JSON over the live Pi TUI: with a UI it now delivers the report as a `multica-doctor-check` custom message via `pi.sendMessage` (the same content the `multica_doctor_check` tool returns) and keeps the pass/fail `notify` summary, writing nothing to stdout. The headless path (`ctx.hasUI === false`, e.g. RPC mode) still prints the JSON report to stdout, which is the transport the host reads there. The CLI bins and the tool output are unchanged.
- Add `tests/extension-command.test.mjs`: drives the registered command handler with fake `ctx` objects and asserts the UI path sends the custom message plus notification with zero stdout writes, and the headless path prints the report and sends no message.

## [0.1.9] - 2026-12-05

- Ship the docs the README links: `CONTRIBUTING.md`, `SECURITY.md` and `CODE_OF_CONDUCT.md` are now in `package.json` `files`, so the README's Docs and Security links no longer 404 on the npm package page. The README's "Package contents" table lists the new shipped docs, and its GitHub-workflow links now point at absolute GitHub URLs because the workflows stay repository-only.
- Add a tarball link guard (`tests/readme-links.test.mjs`): it parses `npm pack --dry-run --json` and fails when a relative Markdown link target in `README.md` is absent from the packed file list ("README links X but the tarball omits it"). Anchors and external URLs are skipped, and a directory link must match a packed entry prefix. No runtime dependency, report-contract, probe, or CLI change.

## [0.1.8] - 2026-12-04

- Make `npm run build` actually build: it now runs `tsc -p tsconfig.build.json` and emits the compiled CLI into `dist/`, the output both installed bins run. The `build:cli` alias is folded into `build`, and `prepack` calls `npm run build`. `npm run typecheck` stays the `--noEmit` gate used by `npm run ci`, and no report-contract, probe, or CLI behaviour changes.
- Add a build-output test (`tests/build-output.test.mjs`) that runs `npm run build` twice into a temporary out directory and proves the emitted `bin/multica-doctor-check.js` has no `.ts` import and runs green under plain `node`. It derives the expected path from `package.json` `bin` and `tsconfig.build.json` `outDir` instead of hard-coding `dist/`, so a re-named output directory or a stale `bin` target fails the test. The shipped-runtime path is now covered by `npm test` without `npm pack`, and no build output is committed.

## [0.1.7] - 2026-12-03

- Fix the installed CLI bins: `npm pack` now builds the CLI to `dist/` via a `prepack` script (`build:cli`, `tsconfig.build.json`), both `bin` entries point at the emitted `dist/bin/multica-doctor-check.js`, and `dist/` ships in the tarball. `npx pi-multica-doctor` and `npx multica-doctor-check` no longer fail with `ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING`; the source-checkout path `node ./bin/multica-doctor-check.js` keeps working.
- The CLI now decides whether it is the entry point by comparing resolved paths, so it still prints the report when it is started through a symlink — the `node_modules/.bin` shim npm installs, or macOS resolving its temp directories through `/private/var`. Previously that comparison failed there and the bin exited `0` without printing anything.
- Add a pack-and-install smoke test (`tests/pack-install.test.mjs`) that packs the tarball, installs it offline into a temp project, and checks the installed bin exits 0 with a passing JSON report and 1 with `pass: false` on a failing probe set. It runs as part of `npm run ci`.

## [0.1.6] - 2026-12-02

- Rewrite `README.md` to the Pi package README template: badge block, `What this is`, `Features`, `Install`, `Quick start`, `Usage`, `Package contents`, `Development`, `Release`, `Docs`, `Security`, `Links`, and `License`.
- Document the real release flow (Trusted Publishing by GitHub OIDC, CI-only merges, explicit `auto-release.yml` dispatch) and drop internal planning references from the shipped README.

## [0.1.5] - 2026-10-20

- Remove the automatic `package.json` push release trigger. Merges run CI only; publication goes through the explicit `release_authorized` dispatch, matching the managed OSS release-hold policy.
- Stop `publish.yml` from publishing on a `package.json` push to `main`; tag, release, and manual dispatch remain.

## [0.1.4] - 2026-09-30

- Update `@earendil-works/pi-*` dependencies to `0.99.1`.

## [0.1.3] - 2026-09-27

- chore: periodic patch bump after 7+ days without npm publish
## [0.1.2] - 2026-09-28

- chore: periodic patch bump after 7+ days without npm publish
## [0.1.1] - 2026-09-28

- chore: periodic patch bump after 7+ days without npm publish
## Unreleased

- Add an additive `results` array to the doctor report so a passing report shows which probes really ran; the stubbed `cli_syntax`, `registry_tables` and `stuck_runs` probes now say in their `detail` that they are not implemented yet.

