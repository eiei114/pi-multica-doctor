import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { EXPECTED_HELP_TOKENS } from "../src/probes/cli_syntax.ts";

/** An empty JSON issue list, so the stuck_runs probe finds nothing stuck. */
const ISSUE_LIST_JSON = JSON.stringify({ issues: [] });

/**
 * Create a fake `multica` CLI in `dir` whose `--help` output contains every
 * expected token and whose `issue list --output json` prints an empty JSON issue
 * list, so end-to-end runs of the doctor find the real cli_syntax and stuck_runs
 * surfaces without installing Multica. Prepend `dir` to PATH for passing runs.
 */
export function createMulticaCliShim(dir) {
  mkdirSync(dir, { recursive: true });
  const helpText = `Usage: multica ${EXPECTED_HELP_TOKENS.join(" ")}\n`;
  writeFileSync(
    join(dir, "multica.js"),
    `const args = process.argv.slice(2);
const issueList = args[0] === "issue" && args[1] === "list";
process.stdout.write(issueList ? ${JSON.stringify(ISSUE_LIST_JSON)} : ${JSON.stringify(helpText)});
`,
  );
  if (process.platform === "win32") {
    // The probe runs `multica` through a shell on Windows, which resolves .cmd.
    writeFileSync(
      join(dir, "multica.cmd"),
      `@echo off\r\n"${process.execPath}" "%~dp0multica.js" %*\r\n`,
    );
  } else {
    writeFileSync(
      join(dir, "multica"),
      `#!/bin/sh\nexec "${process.execPath}" "$(dirname "$0")/multica.js" "$@"\n`,
      { mode: 0o755 },
    );
  }
  return dir;
}

/** Copy `env` with PATH replaced, handling Windows' case-insensitive `Path`. */
export function envWithPath(env, pathValue) {
  const next = { ...env };
  delete next.PATH;
  delete next.Path;
  next.PATH = pathValue;
  return next;
}