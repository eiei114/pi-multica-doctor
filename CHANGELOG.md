# Changelog

All notable changes to this project will be documented in this file.

This project follows semantic versioning.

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

