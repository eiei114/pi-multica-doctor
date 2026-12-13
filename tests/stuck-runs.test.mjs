import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import test from "node:test";

import {
  getProbeResults,
  multicaDoctorCheck,
} from "../src/multica_doctor_check.ts";
import {
  checkStuckRuns,
  ISSUE_LIST_ARGS,
  ISSUE_LIST_COMMAND,
  ISSUE_LIST_TIMEOUT_MS,
  MAX_REPORTED_ISSUES,
  STUCK_AGE_MS,
} from "../src/probes/stuck_runs.ts";
import {
  LOCAL_ISSUE_IMPORT_HEADER,
  PROJECTS_HEADER,
} from "../src/probes/registry_tables.ts";
import { createMulticaCliShim } from "./multica-cli-shim.mjs";

const PASS_DETAIL = "No in_progress issue older than 24h without a linked PR";

const hoursAgo = (hours) =>
  new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();

const issue = (overrides = {}) => ({
  identifier: "DOT-1",
  status: "in_progress",
  updated_at: hoursAgo(48),
  ...overrides,
});

/** Injected deps: the probe sees one `multica issue list` envelope, never a CLI. */
const listDeps = (issues) => ({
  runMultica: () => JSON.stringify({ issues }),
});

const codedError = (message, code) =>
  Object.assign(new Error(message), { code });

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
  discoverJsonlFiles: () => [],
  readText: () => "",
};

const healthyDeps = {
  authContext: healthyAuthContext,
  cliSyntax: healthyCliSyntax,
  registryTables: healthyRegistryTables,
  feedbackJsonl: healthyFeedbackJsonl,
};

test("the probe contract is one bounded, read-only issue list query", () => {
  assert.equal(ISSUE_LIST_COMMAND, "multica");
  assert.deepEqual([...ISSUE_LIST_ARGS], [
    "issue",
    "list",
    "--status",
    "in_progress",
    "--limit",
    "100",
    "--output",
    "json",
  ]);
  assert.ok(
    Number.isFinite(ISSUE_LIST_TIMEOUT_MS) && ISSUE_LIST_TIMEOUT_MS > 0,
    "the query is bounded by a timeout",
  );
  assert.equal(STUCK_AGE_MS, 24 * 60 * 60 * 1000);
  assert.equal(MAX_REPORTED_ISSUES, 10);
});

test("the probe never runs a mutating multica subcommand", () => {
  assert.deepEqual([...ISSUE_LIST_ARGS].slice(0, 2), ["issue", "list"]);
  for (const arg of ISSUE_LIST_ARGS) {
    assert.doesNotMatch(
      arg,
      /^(status|update|comment|create|delete|close|cancel|set|link)$/,
      `${arg} would mutate Multica state`,
    );
  }
});

test("stuck_runs passes when nothing is stuck", () => {
  const result = checkStuckRuns(
    listDeps([
      issue({ identifier: "DOT-2", updated_at: hoursAgo(1) }),
      issue({
        identifier: "DOT-3",
        pull_request_url: "https://github.com/eiei114/pi-multica-doctor/pull/1",
      }),
      issue({ identifier: "DOT-4", pull_request: { html_url: "https://x/1" } }),
      issue({ identifier: "DOT-5", status: "done" }),
      issue({ identifier: "DOT-6", status: "ready" }),
    ]),
  );

  assert.equal(result.check, "stuck_runs");
  assert.equal(result.status, "pass");
  assert.equal(result.detail, PASS_DETAIL);
  assert.deepEqual(Object.keys(result).sort(), ["check", "detail", "status"]);
});

test("stuck_runs passes on an empty list and on a bare array envelope", () => {
  assert.equal(checkStuckRuns(listDeps([])).status, "pass");
  assert.equal(
    checkStuckRuns({ runMultica: () => "[]" }).detail,
    PASS_DETAIL,
  );
});

test("stuck_runs fails and names an old in_progress issue without a PR", () => {
  const result = checkStuckRuns(
    listDeps([issue({ identifier: "DOT-5212", updated_at: hoursAgo(25) })]),
  );

  assert.equal(result.status, "fail");
  assert.match(result.detail ?? "", /1 in_progress issue\(s\) older than 24h/);
  assert.match(result.detail ?? "", /DOT-5212/);
  assert.doesNotMatch(result.detail ?? "", /not implemented yet/);
  assert.match(result.hint ?? "", /DOT-5212/);
  assert.match(result.hint ?? "", /[Uu]pdate or cancel/);
});

test("stuck_runs passes for a fresh issue and fails just past 24h", () => {
  assert.equal(
    checkStuckRuns(listDeps([issue({ updated_at: hoursAgo(23) })])).status,
    "pass",
  );
  assert.equal(
    checkStuckRuns(listDeps([issue({ updated_at: hoursAgo(25) })])).status,
    "fail",
  );
});

test("empty pull_request values still count as unlinked", () => {
  for (const overrides of [
    { pull_request: null, pull_request_url: "" },
    { pull_request: {}, pull_request_url: "   " },
    { pull_request: [], pull_request_url: undefined },
    { pull_request: false },
  ]) {
    const result = checkStuckRuns(listDeps([issue({ identifier: "DOT-9", ...overrides })]));
    assert.equal(result.status, "fail", JSON.stringify(overrides));
    assert.match(result.detail ?? "", /DOT-9/);
  }
});

test("malformed entries are skipped instead of crashing the probe", () => {
  let result;
  assert.doesNotThrow(() => {
    result = checkStuckRuns({
      runMultica: () =>
        JSON.stringify({
          issues: [
            null,
            "not-an-issue",
            42,
            [],
            {},
            { identifier: "DOT-10" },
            { identifier: "DOT-11", status: "in_progress" },
            { identifier: "DOT-12", status: "in_progress", updated_at: "nope" },
            { identifier: "DOT-13", status: "in_progress", updated_at: null },
            { identifier: "", status: 7, updated_at: hoursAgo(48) },
          ],
        }),
    });
  });

  assert.equal(result.status, "pass");
  assert.equal(result.detail, PASS_DETAIL);
});

test("a stuck issue without an identifier is still reported", () => {
  const result = checkStuckRuns(
    listDeps([{ status: "in_progress", updated_at: hoursAgo(48) }]),
  );

  assert.equal(result.status, "fail");
  assert.match(result.detail ?? "", /unknown issue/);
});

test("the failure detail is bounded to ten identifiers plus a remainder", () => {
  const identifiers = Array.from(
    { length: MAX_REPORTED_ISSUES + 2 },
    (_, index) => `DOT-${100 + index}`,
  );
  const result = checkStuckRuns(
    listDeps(identifiers.map((identifier) => issue({ identifier }))),
  );

  assert.equal(result.status, "fail");
  assert.match(
    result.detail ?? "",
    new RegExp(`${MAX_REPORTED_ISSUES + 2} in_progress issue\\(s\\)`),
  );
  for (const identifier of identifiers.slice(0, MAX_REPORTED_ISSUES)) {
    assert.ok(result.detail?.includes(identifier), `detail names ${identifier}`);
  }
  assert.match(result.detail ?? "", /and 2 more/);
  for (const identifier of identifiers.slice(MAX_REPORTED_ISSUES)) {
    assert.ok(
      !result.detail?.includes(identifier),
      `detail hides ${identifier}`,
    );
    assert.ok(!result.hint?.includes(identifier), `hint hides ${identifier}`);
  }
});

test("stuck_runs fails on invalid JSON without echoing the output", () => {
  const result = checkStuckRuns({
    runMultica: () => "SECRET-TOKEN-VALUE is not json\n",
  });

  assert.equal(result.status, "fail");
  assert.match(result.detail ?? "", /output is not valid JSON/);
  assert.ok(result.hint);
  assert.doesNotMatch(JSON.stringify(result), /SECRET-TOKEN-VALUE/);
});

test("stuck_runs fails on an unexpected envelope", () => {
  const result = checkStuckRuns({
    runMultica: () => JSON.stringify({ issues: { DOT: 1 }, total: 1 }),
  });

  assert.equal(result.status, "fail");
  assert.match(result.detail ?? "", /unexpected JSON envelope/);
  assert.ok(result.hint);
});

test("stuck_runs fails, not throws, when the multica CLI is missing", () => {
  let result;
  assert.doesNotThrow(() => {
    result = checkStuckRuns({
      runMultica: () => {
        throw codedError("multica CLI not found on PATH", "ENOENT");
      },
    });
  });

  assert.equal(result.status, "fail");
  assert.match(result.detail ?? "", /multica CLI not found on PATH/);
  assert.match(result.hint ?? "", /Install the Multica CLI/);
});

test("stuck_runs fails, not throws, when the list query times out", () => {
  const result = checkStuckRuns({
    runMultica: () => {
      throw codedError("timed out", "ETIMEDOUT");
    },
  });

  assert.equal(result.status, "fail");
  assert.match(
    result.detail ?? "",
    new RegExp(`timed out after ${ISSUE_LIST_TIMEOUT_MS}ms`),
  );
  assert.ok(result.hint);
});

test("stuck_runs reports other spawn errors by code only", () => {
  const result = checkStuckRuns({
    runMultica: () => {
      throw codedError("spawn failed", "EACCES");
    },
  });

  assert.equal(result.status, "fail");
  assert.match(result.detail ?? "", /could not run \(EACCES\)/);
  assert.ok(result.hint);
});

test("stuck_runs fails on a non-zero exit with an actionable hint", () => {
  const result = checkStuckRuns({
    runMultica: () => {
      throw new Error(
        "multica issue list --status in_progress --limit 100 --output json exited with status 2",
      );
    },
  });

  assert.equal(result.status, "fail");
  assert.match(result.detail ?? "", /exited with status 2/);
  assert.match(result.hint ?? "", /Run `multica issue list/);
});

test("stuck_runs turns a throwing runner into a check failure", () => {
  let result;
  assert.doesNotThrow(() => {
    result = checkStuckRuns({
      runMultica: () => {
        throw "string failure";
      },
    });
  });

  assert.equal(result.status, "fail");
  assert.match(result.detail ?? "", /stuck_runs probe error: string failure/);
  assert.ok(result.hint);
});

test("the default runner reports a missing CLI instead of throwing", () => {
  const savedPath = process.env.PATH;
  const savedPathAlt = process.env.Path;
  process.env.PATH = "";
  delete process.env.Path;
  try {
    const result = checkStuckRuns();
    assert.equal(result.status, "fail");
    assert.match(result.detail ?? "", /multica CLI not found on PATH/);
    assert.match(result.hint ?? "", /PATH/);
  } finally {
    if (savedPath === undefined) delete process.env.PATH;
    else process.env.PATH = savedPath;
    if (savedPathAlt !== undefined) process.env.Path = savedPathAlt;
  }
});

test("the default runner reads the issue list from the CLI on PATH", () => {
  const shimDir = createMulticaCliShim(
    join(mkdtempSync(join(tmpdir(), "stuck-runs-")), "shim"),
  );
  const savedPath = process.env.PATH;
  const savedPathAlt = process.env.Path;
  const basePath = savedPath ?? savedPathAlt ?? "";
  process.env.PATH = `${shimDir}${delimiter}${basePath}`;
  // NOTE: do not `delete process.env.Path` here — on Windows PATH and Path are
  // the same case-insensitive key, so deleting Path would clear PATH too.
  try {
    const result = checkStuckRuns();
    assert.equal(result.status, "pass");
    assert.equal(result.detail, PASS_DETAIL);
  } finally {
    if (savedPath === undefined) delete process.env.PATH;
    else process.env.PATH = savedPath;
    if (savedPathAlt !== undefined) process.env.Path = savedPathAlt;
  }
});

test("multicaDoctorCheck runs the stuck_runs probe exactly once per run", () => {
  let calls = 0;
  const result = multicaDoctorCheck({
    ...healthyDeps,
    stuckRuns: {
      runMultica: () => {
        calls += 1;
        return JSON.stringify({ issues: [] });
      },
    },
  });

  assert.equal(calls, 1);
  assert.equal(result.pass, true);
  const stuck = result.results.find(({ check }) => check === "stuck_runs");
  assert.equal(stuck?.status, "pass");
  assert.equal(stuck?.detail, PASS_DETAIL);
});

test("a stuck run lands in failures with detail and hint", () => {
  const result = multicaDoctorCheck({
    ...healthyDeps,
    stuckRuns: listDeps([issue({ identifier: "DOT-5212" })]),
  });

  assert.equal(result.pass, false);
  assert.equal(result.fail_count, 1);
  assert.equal(result.failures[0].check, "stuck_runs");
  assert.match(result.failures[0].detail, /DOT-5212/);
  assert.match(result.failures[0].hint, /[Uu]pdate or cancel/);
});

test("probeOverrides still wins for stuck_runs without running the probe", () => {
  let calls = 0;
  const results = getProbeResults({
    ...healthyDeps,
    stuckRuns: {
      runMultica: () => {
        calls += 1;
        return JSON.stringify({ issues: [] });
      },
    },
    probeOverrides: {
      stuck_runs: () => ({
        check: "stuck_runs",
        status: "fail",
        detail: "overridden",
        hint: "override hint",
      }),
    },
  });

  assert.equal(calls, 0);
  const stuck = results.find(({ check }) => check === "stuck_runs");
  assert.equal(stuck?.status, "fail");
  assert.equal(stuck?.detail, "overridden");
});

test("a throwing stuck_runs runner inside multicaDoctorCheck never escapes", () => {
  let result;
  assert.doesNotThrow(() => {
    result = multicaDoctorCheck({
      ...healthyDeps,
      stuckRuns: {
        runMultica: () => {
          throw new Error("runner exploded");
        },
      },
    });
  });

  assert.equal(result.pass, false);
  assert.equal(result.failures[0].check, "stuck_runs");
  assert.deepEqual(
    result.results.map(({ check, status }) => [check, status]),
    [
      ["auth_context", "pass"],
      ["cli_syntax", "pass"],
      ["registry_tables", "pass"],
      ["feedback_jsonl", "pass"],
      ["stuck_runs", "fail"],
    ],
  );
});
