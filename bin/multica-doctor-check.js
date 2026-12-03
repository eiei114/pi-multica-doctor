#!/usr/bin/env node

/**
 * pi-multica-doctor CLI entry point
 *
 * Calls multicaDoctorCheck() and prints formatted JSON to stdout.
 */

import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import {
  multicaDoctorCheck,
  runDoctorCheckSafely,
} from "../src/multica_doctor_check.ts";

export function runCli(
  buildResult = multicaDoctorCheck,
  stdout = process.stdout,
  setExitCode = (code) => {
    process.exitCode = code;
  },
) {
  const result = runDoctorCheckSafely(buildResult);
  stdout.write(JSON.stringify(result, null, 2) + "\n");
  if (!result.pass) setExitCode(1);
  return result;
}

/**
 * True when this module is the process entry point.
 * `process.argv[1]` keeps the path Node was given, while `import.meta.url` is the resolved real
 * path: the two disagree when the script is reached through a symlink (the npm `node_modules/.bin`
 * shim, or macOS `/var` -> `/private/var`) unless the given path is resolved first. Comparing the
 * unresolved paths silently skipped the run there, printing no report and exiting 0.
 */
function isDirectInvocation(argv1 = process.argv[1]) {
  if (!argv1) return false;
  let entry = argv1;
  try {
    entry = realpathSync(argv1);
  } catch {
    // Keep the given path when it cannot be resolved.
  }
  return import.meta.url === pathToFileURL(entry).href;
}

if (isDirectInvocation()) {
  runCli();
}
