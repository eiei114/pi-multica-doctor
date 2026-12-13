import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  multicaDoctorCheck,
  getProbeResults,
} from "../src/multica_doctor_check.ts";
import {
  checkCliSyntax,
  CLI_HELP_ARGS,
  CLI_HELP_COMMAND,
  CLI_HELP_TIMEOUT_MS,
  EXPECTED_HELP_TOKENS,
  resolveCliCommand,
} from "../src/probes/cli_syntax.ts";
import { createMulticaCliShim } from "./multica-cli-shim.mjs";
import {
  LOCAL_ISSUE_IMPORT_HEADER,
  PROJECTS_HEADER,
} from "../src/probes/registry_tables.ts";

const HELP_TEXT =
  "Usage: multica issue status <id> <status>\n\nSet the status of an issue.\n";

const passingDeps = {
  runHelp: () => ({ status: 0, stdout: HELP_TEXT }),
};

const healthyAuthContext = {
  cwd: () => "/workspace",
  existsSync: () => false,
  getToken: () => "test-token",
};

const healthyRegistryTables = {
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
};

const healthyFeedbackJsonl = {
  cwd: () => "/workspace",
  discoverJsonlFiles: () => [],
  readText: () => "",
};

const healthyStuckRuns = {
  runMultica: () => JSON.stringify({ issues: [] }),
};

test("the probe contract is a fixed local --help invocation with exact tokens", () => {
  assert.equal(CLI_HELP_COMMAND, "multica");
  assert.deepEqual([...CLI_HELP_ARGS], ["issue", "status", "--help"]);
  assert.deepEqual([...EXPECTED_HELP_TOKENS], ["issue status", "<status>"]);
  assert.ok(Number.isFinite(CLI_HELP_TIMEOUT_MS) && CLI_HELP_TIMEOUT_MS > 0);
});

test("resolveCliCommand finds the CLI on PATH and reports a missing one", () => {
  const shimDir = createMulticaCliShim(
    join(mkdtempSync(join(tmpdir(), "cli-syntax-")), "shim"),
  );
  const found = resolveCliCommand({ PATH: shimDir });
  assert.ok(found, "the shim on PATH must resolve");
  assert.ok(found.startsWith(shimDir), `resolved inside PATH: ${found}`);

  const emptyDir = join(mkdtempSync(join(tmpdir(), "cli-syntax-")), "empty");
  assert.equal(resolveCliCommand({ PATH: emptyDir }), null);
  assert.equal(resolveCliCommand({ PATH: "" }), null);
});

test("the default runner reports a missing CLI instead of throwing", () => {
  const savedPath = process.env.PATH;
  const savedPathAlt = process.env.Path;
  process.env.PATH = "";
  delete process.env.Path;
  try {
    const result = checkCliSyntax();
    assert.equal(result.status, "fail");
    assert.match(result.detail ?? "", /multica CLI not found on PATH/);
    assert.match(result.hint ?? "", /PATH/);
  } finally {
    if (savedPath === undefined) delete process.env.PATH;
    else process.env.PATH = savedPath;
    if (savedPathAlt !== undefined) process.env.Path = savedPathAlt;
  }
});

test("cli_syntax passes when the help shows the expected surface", () => {
  const result = checkCliSyntax(passingDeps);

  assert.equal(result.check, "cli_syntax");
  assert.equal(result.status, "pass");
  assert.equal(
    result.detail,
    "multica issue status --help exited 0 and shows: issue status, <status>",
  );
  assert.equal(result.hint, undefined);
});

test("cli_syntax fails with a hint when the surface changed", () => {
  const result = checkCliSyntax({
    runHelp: () => ({
      status: 0,
      stdout: "Usage: multica issue set-state <id> <state>\n",
    }),
  });

  assert.equal(result.status, "fail");
  assert.match(result.detail ?? "", /missing expected token\(s\)/);
  for (const token of EXPECTED_HELP_TOKENS) {
    assert.ok(result.detail?.includes(token), `detail names ${token}`);
  }
  assert.match(result.hint ?? "", /skill documents and runbooks/);
});

test("cli_syntax fails when only the status argument disappeared", () => {
  const result = checkCliSyntax({
    runHelp: () => ({ status: 0, stdout: "Usage: multica issue status <id>\n" }),
  });

  assert.equal(result.status, "fail");
  assert.match(result.detail ?? "", /<status>/);
  assert.doesNotMatch(result.detail ?? "", /missing expected token\(s\): issue status/);
});

test("cli_syntax fails on a non-zero exit without echoing output", () => {
  const result = checkCliSyntax({
    runHelp: () => ({ status: 2, stdout: "SECRET-TOKEN-VALUE\n" }),
  });

  assert.equal(result.status, "fail");
  assert.match(result.detail ?? "", /exited with status 2/);
  assert.ok(result.hint);
  assert.doesNotMatch(JSON.stringify(result), /SECRET-TOKEN-VALUE/);
});

test("cli_syntax fails, not throws, when the multica CLI is missing", () => {
  let result;
  assert.doesNotThrow(() => {
    result = checkCliSyntax({
      runHelp: () => ({ status: null, stdout: "", errorCode: "ENOENT" }),
    });
  });

  assert.equal(result.status, "fail");
  assert.match(result.detail ?? "", /multica CLI not found on PATH/);
  assert.match(result.hint ?? "", /Install the Multica CLI/);
});

test("cli_syntax fails, not throws, when the help command times out", () => {
  let result;
  assert.doesNotThrow(() => {
    result = checkCliSyntax({
      runHelp: () => ({ status: null, stdout: "", errorCode: "ETIMEDOUT" }),
    });
  });

  assert.equal(result.status, "fail");
  assert.match(
    result.detail ?? "",
    new RegExp(`timed out after ${CLI_HELP_TIMEOUT_MS}ms`),
  );
  assert.ok(result.hint);
});

test("cli_syntax reports other spawn errors by code only", () => {
  const result = checkCliSyntax({
    runHelp: () => ({ status: null, stdout: "", errorCode: "EACCES" }),
  });

  assert.equal(result.status, "fail");
  assert.match(result.detail ?? "", /could not run \(EACCES\)/);
  assert.ok(result.hint);
});

test("cli_syntax fails when the command never ran to completion", () => {
  const result = checkCliSyntax({
    runHelp: () => ({ status: null, stdout: "" }),
  });

  assert.equal(result.status, "fail");
  assert.match(result.detail ?? "", /did not complete/);
  assert.ok(result.hint);
});

test("cli_syntax turns a throwing runner into a check failure", () => {
  let result;
  assert.doesNotThrow(() => {
    result = checkCliSyntax({
      runHelp: () => {
        throw new Error("spawn unavailable");
      },
    });
  });

  assert.equal(result.status, "fail");
  assert.match(result.detail ?? "", /cli_syntax probe error: spawn unavailable/);
  assert.ok(result.hint);
});

test("multicaDoctorCheck runs the cli_syntax probe exactly once per run", () => {
  let calls = 0;
  const result = multicaDoctorCheck({
    authContext: healthyAuthContext,
    feedbackJsonl: healthyFeedbackJsonl,
    registryTables: healthyRegistryTables,
    stuckRuns: healthyStuckRuns,
    cliSyntax: {
      runHelp: () => {
        calls += 1;
        return { status: 0, stdout: HELP_TEXT };
      },
    },
  });

  assert.equal(calls, 1);
  assert.equal(result.pass, true);
  const cli = result.results.find(({ check }) => check === "cli_syntax");
  assert.equal(cli?.status, "pass");
  assert.match(cli?.detail ?? "", /exited 0 and shows/);
});

test("a cli_syntax failure lands in failures with detail and hint", () => {
  const result = multicaDoctorCheck({
    authContext: healthyAuthContext,
    feedbackJsonl: healthyFeedbackJsonl,
    registryTables: healthyRegistryTables,
    stuckRuns: healthyStuckRuns,
    cliSyntax: {
      runHelp: () => ({ status: null, stdout: "", errorCode: "ENOENT" }),
    },
  });

  assert.equal(result.pass, false);
  assert.equal(result.fail_count, 1);
  assert.equal(result.failures[0].check, "cli_syntax");
  assert.match(result.failures[0].detail, /multica CLI not found on PATH/);
  assert.match(result.failures[0].hint, /PATH/);
});

test("probeOverrides still wins for cli_syntax without running the probe", () => {
  let calls = 0;
  const results = getProbeResults({
    authContext: healthyAuthContext,
    feedbackJsonl: healthyFeedbackJsonl,
    registryTables: healthyRegistryTables,
    stuckRuns: healthyStuckRuns,
    cliSyntax: {
      runHelp: () => {
        calls += 1;
        return { status: 0, stdout: HELP_TEXT };
      },
    },
    probeOverrides: {
      cli_syntax: () => ({
        check: "cli_syntax",
        status: "fail",
        detail: "overridden",
        hint: "override hint",
      }),
    },
  });

  assert.equal(calls, 0);
  const cli = results.find(({ check }) => check === "cli_syntax");
  assert.equal(cli?.status, "fail");
  assert.equal(cli?.detail, "overridden");
});

test("a throwing cli_syntax runner inside multicaDoctorCheck never escapes", () => {
  let result;
  assert.doesNotThrow(() => {
    result = multicaDoctorCheck({
      authContext: healthyAuthContext,
      feedbackJsonl: healthyFeedbackJsonl,
      registryTables: healthyRegistryTables,
      stuckRuns: healthyStuckRuns,
      cliSyntax: {
        runHelp: () => {
          throw new Error("runner exploded");
        },
      },
    });
  });

  assert.equal(result.pass, false);
  assert.equal(result.failures[0].check, "cli_syntax");
  assert.deepEqual(
    result.results.map(({ check, status }) => [check, status]),
    [
      ["auth_context", "pass"],
      ["cli_syntax", "fail"],
      ["registry_tables", "pass"],
      ["feedback_jsonl", "pass"],
      ["stuck_runs", "pass"],
    ],
  );
});