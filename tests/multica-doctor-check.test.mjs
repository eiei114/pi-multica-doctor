import assert from "node:assert/strict";
import { join } from "node:path";
import test from "node:test";

import {
  CHECK_NAMES,
  getProbeResults,
  multicaDoctorCheck,
} from "../src/multica_doctor_check.ts";
import {
  checkAuthContext,
  DAEMON_TASK_CONTEXT_RELATIVE,
} from "../src/probes/auth_context.ts";
import {
  LOCAL_ISSUE_IMPORT_HEADER,
  PROJECTS_HEADER,
} from "../src/probes/registry_tables.ts";

const healthyAuthContext = {
  cwd: () => "/workspace",
  existsSync: () => false,
  getToken: () => "test-token",
};

const healthyCliSyntax = {
  runHelp: () => ({
    status: 0,
    stdout: "Usage: multica issue status <id> <status>\n",
  }),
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
  discoverJsonlFiles: () => [join("/workspace", "feedback-events", "2026-11.jsonl")],
  readText: () => '{"id":1}\n{"id":2}\n',
};

const healthyStuckRuns = {
  runMultica: () => JSON.stringify({ issues: [] }),
};

const healthyDeps = {
  authContext: healthyAuthContext,
  cliSyntax: healthyCliSyntax,
  registryTables: healthyRegistryTables,
  feedbackJsonl: healthyFeedbackJsonl,
  stuckRuns: healthyStuckRuns,
};

test("multicaDoctorCheck returns the expected JSON contract shape", () => {
  const result = multicaDoctorCheck(healthyDeps);

  assert.deepEqual(result.checks, [...CHECK_NAMES]);
  assert.equal(result.pass, true);
  assert.equal(result.fail_count, 0);
  assert.deepEqual(result.failures, []);
  assert.deepEqual(Object.keys(result), [
    "checks",
    "pass",
    "fail_count",
    "failures",
    "results",
  ]);
});

test("multicaDoctorCheck exposes one result per check in CHECK_NAMES order", () => {
  const result = multicaDoctorCheck(healthyDeps);

  assert.equal(result.results.length, CHECK_NAMES.length);
  assert.deepEqual(
    result.results.map(({ check }) => check),
    [...CHECK_NAMES],
  );
  for (const [index, probe] of result.results.entries()) {
    assert.equal(probe.check, CHECK_NAMES[index]);
    assert.ok(["pass", "fail"].includes(probe.status));
    assert.deepEqual(Object.keys(probe).sort(), ["check", "detail", "status"]);
  }
});

test("no probe reports itself as unimplemented", () => {
  const result = multicaDoctorCheck(healthyDeps);

  assert.deepEqual(
    result.results.map(({ check }) => check),
    [...CHECK_NAMES],
  );
  for (const probe of result.results) {
    assert.equal(probe.status, "pass");
    assert.doesNotMatch(probe.detail ?? "", /not implemented yet/);
    assert.doesNotMatch(probe.detail ?? "", /without checking/);
  }
});

test("real probes keep their own details in results", () => {
  const result = multicaDoctorCheck(healthyDeps);
  const auth = result.results.find(({ check }) => check === "auth_context");
  const cli = result.results.find(({ check }) => check === "cli_syntax");
  const registry = result.results.find(
    ({ check }) => check === "registry_tables",
  );
  const feedback = result.results.find(
    ({ check }) => check === "feedback_jsonl",
  );
  const stuck = result.results.find(({ check }) => check === "stuck_runs");

  assert.match(auth?.detail ?? "", /daemon_task_context\.json: absent/);
  assert.match(auth?.detail ?? "", /MULTICA_TOKEN: present/);
  assert.match(cli?.detail ?? "", /multica issue status --help exited 0 and shows/);
  assert.match(registry?.detail ?? "", /pinned headers and row widths/);
  assert.match(feedback?.detail ?? "", /valid JSON lines/);
  assert.equal(
    stuck?.detail,
    "No in_progress issue older than 24h without a linked PR",
  );
  assert.doesNotMatch(auth?.detail ?? "", /not implemented yet/);
  assert.doesNotMatch(cli?.detail ?? "", /not implemented yet/);
  assert.doesNotMatch(registry?.detail ?? "", /not implemented yet/);
  assert.doesNotMatch(feedback?.detail ?? "", /not implemented yet/);
  assert.doesNotMatch(stuck?.detail ?? "", /not implemented yet/);
});

test("multicaDoctorCheck lists all five probes", () => {
  const result = multicaDoctorCheck(healthyDeps);

  assert.equal(result.checks.length, 5);
  assert.deepEqual(result.checks, [
    "auth_context",
    "cli_syntax",
    "registry_tables",
    "feedback_jsonl",
    "stuck_runs",
  ]);
});

test("every check is a real probe in getProbeResults", () => {
  const results = getProbeResults(healthyDeps);

  assert.equal(results.length, 5);
  for (const probe of results) {
    assert.ok(CHECK_NAMES.includes(probe.check));
    assert.equal(probe.status, "pass");
    assert.ok((probe.detail ?? "").length > 0, `${probe.check} reports a detail`);
    assert.doesNotMatch(probe.detail ?? "", /not implemented yet/);
  }
});

test("feedback_jsonl is a real probe in getProbeResults", () => {
  const results = getProbeResults(healthyDeps);
  const feedback = results.find((probe) => probe.check === "feedback_jsonl");

  assert.ok(feedback);
  assert.equal(feedback.status, "pass");
  assert.match(feedback.detail ?? "", /valid JSON lines/);
});

test("multicaDoctorCheck never throws", () => {
  assert.doesNotThrow(() => multicaDoctorCheck(healthyDeps));
});

test("a throwing probe fails only its check and does not stop later probes", () => {
  const message = "feedback file access denied";
  const options = {
    ...healthyDeps,
    probeOverrides: {
      feedback_jsonl: () => {
        throw new Error(message);
      },
    },
  };

  const probes = getProbeResults(options);
  assert.deepEqual(probes.map(({ check }) => check), [...CHECK_NAMES]);
  assert.deepEqual(
    probes.filter(({ check }) => check !== "feedback_jsonl").map(({ status }) => status),
    ["pass", "pass", "pass", "pass"],
  );
  assert.equal(probes.find(({ check }) => check === "feedback_jsonl")?.status, "fail");

  const result = multicaDoctorCheck(options);
  assert.deepEqual(result.checks, [...CHECK_NAMES]);
  assert.equal(result.pass, false);
  assert.equal(result.fail_count, 1);
  assert.equal(result.failures[0]?.check, "feedback_jsonl");
  assert.equal(
    result.failures[0]?.detail,
    `feedback_jsonl probe error: ${message}`,
  );
  assert.doesNotMatch(result.failures[0]?.hint ?? "", new RegExp(message));
  // The message stays once in `failures` and once in `results`, never duplicated.
  assert.equal(JSON.stringify(result).split(message).length - 1, 2);
  assert.deepEqual(
    result.results.map(({ check, status }) => ({ check, status })),
    [
      { check: "auth_context", status: "pass" },
      { check: "cli_syntax", status: "pass" },
      { check: "registry_tables", status: "pass" },
      { check: "feedback_jsonl", status: "fail" },
      { check: "stuck_runs", status: "pass" },
    ],
  );
});

test("auth_context passes when daemon marker is absent and token is present", () => {
  const result = checkAuthContext(healthyAuthContext);

  assert.equal(result.status, "pass");
  assert.match(result.detail ?? "", /daemon_task_context\.json: absent/);
  assert.match(result.detail ?? "", /MULTICA_TOKEN: present/);
});

test("auth_context fails when stale daemon marker exists", () => {
  const result = checkAuthContext({
    cwd: () => "/workspace",
    existsSync: (path) =>
      path === join("/workspace", DAEMON_TASK_CONTEXT_RELATIVE),
    getToken: () => "test-token",
  });

  assert.equal(result.status, "fail");
  assert.match(result.detail ?? "", /daemon_task_context\.json: present/);
  assert.equal(result.hint, "Rename/remove stale context file");
});

test("auth_context fails when MULTICA_TOKEN is absent", () => {
  const result = checkAuthContext({
    cwd: () => "/workspace",
    existsSync: () => false,
    getToken: () => undefined,
  });

  assert.equal(result.status, "fail");
  assert.match(result.detail ?? "", /MULTICA_TOKEN: absent/);
  assert.equal(result.hint, "Set MULTICA_TOKEN environment variable");
});

test("auth_context reports both failures when marker and token are unhealthy", () => {
  const result = checkAuthContext({
    cwd: () => "/workspace",
    existsSync: () => true,
    getToken: () => "",
  });

  assert.equal(result.status, "fail");
  assert.match(result.detail ?? "", /daemon_task_context\.json: present/);
  assert.match(result.detail ?? "", /MULTICA_TOKEN: absent/);
  assert.equal(
    result.hint,
    "Rename/remove stale context file; Set MULTICA_TOKEN environment variable",
  );
});

test("auth_context surfaces probe runtime errors as check failures", () => {
  const result = checkAuthContext({
    cwd: () => {
      throw new Error("permission denied");
    },
    existsSync: () => false,
    getToken: () => "test-token",
  });

  assert.equal(result.status, "fail");
  assert.match(result.detail ?? "", /auth_context probe error: permission denied/);
  assert.match(result.hint ?? "", /retry/i);
});

test("multicaDoctorCheck includes auth_context failure in failures array", () => {
  const result = multicaDoctorCheck({
    authContext: {
      cwd: () => "/workspace",
      existsSync: () => true,
      getToken: () => undefined,
    },
    cliSyntax: healthyCliSyntax,
    registryTables: healthyRegistryTables,
    feedbackJsonl: healthyFeedbackJsonl,
    stuckRuns: healthyStuckRuns,
  });

  assert.equal(result.pass, false);
  assert.equal(result.fail_count, 1);
  assert.equal(result.failures[0]?.check, "auth_context");
});

test("multicaDoctorCheck includes feedback_jsonl failure in failures array", () => {
  const result = multicaDoctorCheck({
    authContext: healthyAuthContext,
    cliSyntax: healthyCliSyntax,
    registryTables: healthyRegistryTables,
    feedbackJsonl: {
      cwd: () => "/workspace",
      discoverJsonlFiles: () => [join("/workspace", "feedback-events", "2026-11.jsonl")],
      readText: () => '{"ok":true}\nbroken-line\n',
    },
    stuckRuns: healthyStuckRuns,
  });

  assert.equal(result.pass, false);
  assert.equal(result.fail_count, 1);
  assert.equal(result.failures[0]?.check, "feedback_jsonl");
  assert.match(result.failures[0]?.detail ?? "", /2026-11\.jsonl:2/);
});

test("multicaDoctorCheck still returns the full contract when a directory is missing", () => {
  const result = multicaDoctorCheck({
    authContext: healthyAuthContext,
    cliSyntax: healthyCliSyntax,
    registryTables: healthyRegistryTables,
    feedbackJsonl: {
      cwd: () => "/workspace",
      discoverJsonlFiles: () => {
        throw new Error("directory missing");
      },
      readText: () => "",
    },
    stuckRuns: healthyStuckRuns,
  });

  assert.deepEqual(result.checks, [...CHECK_NAMES]);
  assert.equal(result.pass, false);
  assert.equal(result.fail_count, 1);
  assert.equal(result.failures[0]?.check, "feedback_jsonl");
  assert.match(result.failures[0]?.detail ?? "", /directory missing/);
});

test("multicaDoctorCheck includes registry_tables failure in failures array", () => {
  const result = multicaDoctorCheck({
    ...healthyDeps,
    registryTables: {
      cwd: () => "/workspace",
      readText: () => "## Projects\n\n| wrong | header |\n",
    },
  });

  assert.equal(result.pass, false);
  assert.equal(result.fail_count, 1);
  assert.equal(result.failures[0]?.check, "registry_tables");
  assert.match(result.failures[0]?.detail ?? "", /Projects: header at line 3/);
});

test("probeOverrides still wins for registry_tables without reading the registry", () => {
  const results = getProbeResults({
    ...healthyDeps,
    registryTables: {
      cwd: () => "/workspace",
      readText: () => {
        assert.fail("readText must not run when the probe is overridden");
      },
    },
    probeOverrides: {
      registry_tables: () => ({
        check: "registry_tables",
        status: "fail",
        detail: "overridden",
        hint: "override hint",
      }),
    },
  });

  const registry = results.find(({ check }) => check === "registry_tables");
  assert.equal(registry?.status, "fail");
  assert.equal(registry?.detail, "overridden");
});

test("a throwing registry_tables probe stays inside runProbe", () => {
  const result = multicaDoctorCheck({
    ...healthyDeps,
    registryTables: {
      cwd: () => "/workspace",
      readText: () => {
        throw "string failure";
      },
    },
  });

  assert.equal(result.pass, false);
  assert.equal(result.fail_count, 1);
  assert.equal(result.failures[0]?.check, "registry_tables");
  assert.match(result.failures[0]?.detail ?? "", /string failure/);
});
