import assert from "node:assert/strict";
import test from "node:test";

import { runCli } from "../bin/multica-doctor-check.js";
import { multicaDoctorCheck } from "../src/multica_doctor_check.ts";
import {
  LOCAL_ISSUE_IMPORT_HEADER,
  PROJECTS_HEADER,
} from "../src/probes/registry_tables.ts";

test("CLI prints a JSON failure contract and exits non-zero if result building throws", () => {
  const output = [];
  let exitCode = 0;

  assert.doesNotThrow(() =>
    runCli(
      () => {
        throw new Error("result builder unavailable");
      },
      { write: (chunk) => output.push(chunk) },
      (code) => {
        exitCode = code;
      },
    ),
  );

  const stdout = output.join("");
  const result = JSON.parse(stdout);
  assert.equal(stdout.endsWith("\n"), true);
  assert.deepEqual(Object.keys(result), [
    "checks",
    "pass",
    "fail_count",
    "failures",
    "results",
  ]);
  assert.deepEqual(result.results, []);
  assert.equal(result.pass, false);
  assert.equal(result.fail_count, 1);
  assert.equal(result.failures[0].check, "multica_doctor_check");
  assert.equal(
    result.failures[0].detail,
    "multica_doctor_check error: result builder unavailable",
  );
  assert.equal(exitCode, 1);
});

test("CLI JSON output reports which probes ran", () => {
  const output = [];
  let exitCode = 0;
  const report = multicaDoctorCheck({
    authContext: {
      cwd: () => "/workspace",
      existsSync: () => false,
      getToken: () => "test-token",
    },
    cliSyntax: {
      runHelp: () => ({
        status: 0,
        stdout: "Usage: multica issue status <id> <status>\n",
      }),
    },
    registryTables: {
      cwd: () => "/workspace",
      readText: () =>
        [
          "## Projects",
          "",
          PROJECTS_HEADER,
          "|---|---|---|---|---|---|---|---|",
          "| pi-multica-doctor | prj_1 | Doctor | eiei114/pi-multica-doctor | active | high | ai | notes |",
          "",
          "## Local Issue Import mapping",
          "",
          LOCAL_ISSUE_IMPORT_HEADER,
          "|---|---|---|---|---|",
          "| pi-multica-doctor | 4_Project/OSS/pi-multica-doctor | issues | *.md | true |",
          "",
        ].join("\n"),
    },
    feedbackJsonl: {
      cwd: () => "/workspace",
      discoverJsonlFiles: () => [],
      readText: () => "",
    },
    stuckRuns: {
      runMultica: () => JSON.stringify({ issues: [] }),
    },
  });

  runCli(
    () => report,
    { write: (chunk) => output.push(chunk) },
    (code) => {
      exitCode = code;
    },
  );

  const parsed = JSON.parse(output.join(""));
  assert.deepEqual(Object.keys(parsed), [
    "checks",
    "pass",
    "fail_count",
    "failures",
    "results",
  ]);
  assert.equal(parsed.pass, true);
  assert.deepEqual(
    parsed.results.map(({ check, status }) => [check, status]),
    [
      ["auth_context", "pass"],
      ["cli_syntax", "pass"],
      ["registry_tables", "pass"],
      ["feedback_jsonl", "pass"],
      ["stuck_runs", "pass"],
    ],
  );
  assert.equal(
    parsed.results.find(({ check }) => check === "cli_syntax").detail,
    "multica issue status --help exited 0 and shows: issue status, <status>",
  );
  assert.equal(exitCode, 0);
});
