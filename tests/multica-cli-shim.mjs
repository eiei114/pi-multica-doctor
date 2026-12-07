import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { EXPECTED_HELP_TOKENS } from "../src/probes/cli_syntax.ts";

/**
 * Create a fake `multica` CLI in `dir` whose `--help` output contains every
 * expected token, so end-to-end runs of the doctor find the real cli_syntax
 * surface without installing Multica. Prepend `dir` to PATH for passing runs.
 */
export function createMulticaCliShim(dir) {
  mkdirSync(dir, { recursive: true });
  const helpText = `Usage: multica ${EXPECTED_HELP_TOKENS.join(" ")}\n`;
  writeFileSync(
    join(dir, "multica.js"),
    `process.stdout.write(${JSON.stringify(helpText)});\n`,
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