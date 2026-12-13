import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";

import {
  checkRegistryTables,
  LOCAL_ISSUE_IMPORT_HEADER,
  MANAGED_PROJECTS_RELATIVE,
  MAX_REPORTED_LOCATIONS,
  PROJECTS_HEADER,
} from "../src/probes/registry_tables.ts";

const PROJECT_ROW =
  "| pi-multica-doctor | prj_1 | Doctor | eiei114/pi-multica-doctor | active | high | ai | notes |";
const MAPPING_ROW =
  "| pi-multica-doctor | 4_Project/OSS/pi-multica-doctor | issues | *.md | true |";

const registryContent = ({
  projectsHeader = PROJECTS_HEADER,
  projectsRows = [PROJECT_ROW],
  mappingHeader = LOCAL_ISSUE_IMPORT_HEADER,
  mappingRows = [MAPPING_ROW],
} = {}) =>
  [
    "# Managed Projects",
    "",
    "## Projects",
    "",
    projectsHeader,
    "|---|---|---|---|---|---|---|---|",
    ...projectsRows,
    "",
    "## Local Issue Import mapping",
    "",
    mappingHeader,
    "|---|---|---|---|---|",
    ...mappingRows,
    "",
  ].join("\n");

const depsFor = (content) => ({
  cwd: () => "/workspace",
  readText: (path) => {
    assert.equal(path, join("/workspace", MANAGED_PROJECTS_RELATIVE));
    return content;
  },
});

const lineNumber = (content, needle) =>
  content.split("\n").indexOf(needle) + 1;

test("MANAGED_PROJECTS_RELATIVE points at the vault registry file", () => {
  assert.equal(
    MANAGED_PROJECTS_RELATIVE,
    join(
      "4_Project",
      "Multica-Agent-Strategy",
      "Registry",
      "managed-projects.md",
    ),
  );
});

test("the pinned headers have the documented column shapes", () => {
  const cells = (header) =>
    header.split("|").slice(1, -1).map((cell) => cell.trim());
  assert.deepEqual(cells(PROJECTS_HEADER), [
    "project_key",
    "multica_project_id",
    "project_name",
    "repo/workspace",
    "status",
    "priority",
    "lead",
    "notes",
  ]);
  assert.deepEqual(cells(LOCAL_ISSUE_IMPORT_HEADER), [
    "project_key",
    "obsidian_project_path",
    "local_issue_dir",
    "local_issue_glob",
    "local_issue_import_enabled",
  ]);
});

test("an injected cwd wins over OBSIDIAN_VAULT_ROOT so tests never read the real vault", () => {
  const previous = process.env.OBSIDIAN_VAULT_ROOT;
  process.env.OBSIDIAN_VAULT_ROOT = join(tmpdir(), "registry-never-read");
  try {
    const result = checkRegistryTables(depsFor(registryContent()));
    assert.equal(result.status, "pass");
  } finally {
    if (previous === undefined) delete process.env.OBSIDIAN_VAULT_ROOT;
    else process.env.OBSIDIAN_VAULT_ROOT = previous;
  }
});

test("registry_tables passes when both tables match their pinned shapes", () => {
  const result = checkRegistryTables(depsFor(registryContent()));

  assert.equal(result.check, "registry_tables");
  assert.equal(result.status, "pass");
  assert.equal(
    result.detail,
    "Projects and Local Issue Import mapping tables match their pinned headers and row widths, and every mapping key exists in Projects",
  );
  assert.equal(result.hint, undefined);
});

test("registry_tables fails on a renamed Projects column, naming section and line", () => {
  const renamed = PROJECTS_HEADER.replace("project_key", "project_slug");
  const content = registryContent({ projectsHeader: renamed });

  const result = checkRegistryTables(depsFor(content));

  assert.equal(result.status, "fail");
  assert.match(result.detail ?? "", /Projects: header at line/);
  assert.ok(
    (result.detail ?? "").includes(
      `header at line ${lineNumber(content, renamed)} does not match the pinned columns`,
    ),
  );
  assert.match(result.hint ?? "", /managed-projects\.md/);
});

test("registry_tables fails on a changed Local Issue Import mapping header", () => {
  const renamed = LOCAL_ISSUE_IMPORT_HEADER.replace(
    "local_issue_glob",
    "local_issue_pattern",
  );
  const content = registryContent({ mappingHeader: renamed });

  const result = checkRegistryTables(depsFor(content));

  assert.equal(result.status, "fail");
  assert.match(result.detail ?? "", /Local Issue Import mapping: header at line/);
  assert.ok(
    (result.detail ?? "").includes(`line ${lineNumber(content, renamed)}`),
  );
});

test("registry_tables fails on a short row, naming its line and expected width", () => {
  const shortRow = "| pi-multica-doctor | prj_1 | Doctor |";
  const content = registryContent({ projectsRows: [PROJECT_ROW, shortRow] });

  const result = checkRegistryTables(depsFor(content));

  assert.equal(result.status, "fail");
  assert.equal(
    result.detail,
    `1 registry table problem(s): Projects: line ${lineNumber(content, shortRow)} has 3 cell(s), expected 8`,
  );
});

test("registry_tables fails on a long mapping row, naming its line", () => {
  const longRow = `${MAPPING_ROW} extra |`;
  const content = registryContent({ mappingRows: [longRow] });

  const result = checkRegistryTables(depsFor(content));

  assert.equal(result.status, "fail");
  assert.equal(
    result.detail,
    `1 registry table problem(s): Local Issue Import mapping: line ${lineNumber(content, longRow)} has 6 cell(s), expected 5`,
  );
});

test("registry_tables fails when a section is missing", () => {
  const content = registryContent().replace(
    "## Local Issue Import mapping",
    "## Something else",
  );

  const result = checkRegistryTables(depsFor(content));

  assert.equal(result.status, "fail");
  assert.match(
    result.detail ?? "",
    /Local Issue Import mapping: section not found/,
  );
});

test("registry_tables fails on a mapping key that is not in the Projects table", () => {
  const unknownRow =
    "| pi-not-registered | 4_Project/OSS/pi-not-registered | issues | *.md | true |";
  const content = registryContent({ mappingRows: [MAPPING_ROW, unknownRow] });

  const result = checkRegistryTables(depsFor(content));

  assert.equal(result.status, "fail");
  assert.equal(
    result.detail,
    `1 registry table problem(s): Local Issue Import mapping: line ${lineNumber(content, unknownRow)}: project_key "pi-not-registered" is not in the Projects table`,
  );
  assert.match(result.hint ?? "", /managed-projects\.md/);
  // Only the key is named: the mapping row's other cells stay out of the report.
  assert.ok(
    !(result.detail ?? "").includes("4_Project/OSS/pi-not-registered"),
  );
});

test("registry_tables reports one unknown mapping key once", () => {
  const unknownRow = "| pi-duplicate | 4_Project/OSS/pi-duplicate | issues | *.md | true |";
  const content = registryContent({ mappingRows: [unknownRow, unknownRow] });

  const result = checkRegistryTables(depsFor(content));

  assert.equal(result.status, "fail");
  assert.equal(
    result.detail,
    `1 registry table problem(s): Local Issue Import mapping: line ${lineNumber(content, unknownRow)}: project_key "pi-duplicate" is not in the Projects table`,
  );
});

test("registry_tables passes on an empty notes cell and empty optional mapping columns", () => {
  const content = registryContent({
    projectsRows: [PROJECT_ROW.replace("| notes |", "|  |")],
    mappingRows: [
      MAPPING_ROW.replace(
        "| 4_Project/OSS/pi-multica-doctor | issues | *.md | true |",
        "|  |  |  |  |",
      ),
    ],
  });

  const result = checkRegistryTables(depsFor(content));

  assert.equal(result.status, "pass");
});

test("registry_tables reports unknown mapping keys after the row-width problems", () => {
  const shortRow = "| pi-multica-doctor | prj_1 | Doctor |";
  const unknownRow = "| pi-unknown | 4_Project/OSS/pi-unknown | issues | *.md | true |";
  const content = registryContent({
    projectsRows: [PROJECT_ROW, shortRow],
    mappingRows: [unknownRow],
  });

  const result = checkRegistryTables(depsFor(content));

  assert.equal(result.status, "fail");
  assert.equal(
    result.detail,
    `2 registry table problem(s): Projects: line ${lineNumber(content, shortRow)} has 3 cell(s), expected 8; Local Issue Import mapping: line ${lineNumber(content, unknownRow)}: project_key "pi-unknown" is not in the Projects table`,
  );
});

test("registry_tables counts escaped pipes as part of a cell, not a separator", () => {
  const rowWithEscapedPipe = PROJECT_ROW.replace("notes", "a \\| b");
  const result = checkRegistryTables(
    depsFor(registryContent({ projectsRows: [rowWithEscapedPipe] })),
  );

  assert.equal(result.status, "pass");
});

test("registry_tables failure detail is bounded when many rows are broken", () => {
  const brokenRow = "| only | three | cells |";
  const rows = Array.from(
    { length: MAX_REPORTED_LOCATIONS + 3 },
    () => brokenRow,
  );
  const result = checkRegistryTables(
    // No mapping rows, so the broken Projects rows are the only problems.
    depsFor(registryContent({ projectsRows: rows, mappingRows: [] })),
  );

  assert.equal(result.status, "fail");
  assert.match(
    result.detail ?? "",
    new RegExp(`^${rows.length} registry table problem\\(s\\): `),
  );
  assert.match(result.detail ?? "", /and 3 more/);
  const entries = (result.detail ?? "")
    .split("; ")
    .filter((part) => /Projects: line \d+/.test(part));
  assert.equal(entries.length, MAX_REPORTED_LOCATIONS);
});

test("registry_tables failure detail is bounded when many mapping keys are unknown", () => {
  const mappingRows = Array.from(
    { length: MAX_REPORTED_LOCATIONS + 3 },
    (_, index) => `| pi-unknown-${index} | 4_Project/OSS/pi-unknown-${index} | issues | *.md | true |`,
  );
  const result = checkRegistryTables(
    depsFor(registryContent({ mappingRows })),
  );

  assert.equal(result.status, "fail");
  assert.match(
    result.detail ?? "",
    new RegExp(`^${mappingRows.length} registry table problem\\(s\\): `),
  );
  assert.match(result.detail ?? "", /and 3 more/);
  const entries = (result.detail ?? "")
    .split("; ")
    .filter((part) => /is not in the Projects table/.test(part));
  assert.equal(entries.length, MAX_REPORTED_LOCATIONS);
});

test("registry_tables degrades a missing registry file to a fail naming the relative path", () => {
  const emptyVault = mkdtempSync(join(tmpdir(), "registry-missing-"));
  try {
    let result;
    assert.doesNotThrow(() => {
      result = checkRegistryTables({
        cwd: () => emptyVault,
        readText: (path, encoding) => readFileSync(path, encoding),
      });
    });
    assert.equal(result.status, "fail");
    assert.match(
      result.detail ?? "",
      /registry_tables probe error: failed to read/,
    );
    assert.ok((result.detail ?? "").includes(MANAGED_PROJECTS_RELATIVE));
    assert.ok((result.detail ?? "").includes("ENOENT"));
    assert.ok((result.hint ?? "").includes(MANAGED_PROJECTS_RELATIVE));
  } finally {
    rmSync(emptyVault, { recursive: true, force: true });
  }
});

test("registry_tables degrades an unreadable registry file to a check failure", () => {
  let result;
  assert.doesNotThrow(() => {
    result = checkRegistryTables({
      cwd: () => "/workspace",
      readText: () => {
        throw new Error("EACCES");
      },
    });
  });
  assert.equal(result.status, "fail");
  assert.match(result.detail ?? "", /failed to read/);
  assert.ok((result.detail ?? "").includes(MANAGED_PROJECTS_RELATIVE));
  assert.match(result.detail ?? "", /EACCES/);
});

test("checkRegistryTables never throws when deps throw", () => {
  assert.doesNotThrow(() =>
    checkRegistryTables({
      cwd: () => {
        throw new Error("boom");
      },
      readText: () => {
        throw new Error("boom");
      },
    }),
  );
});

test("registry_tables discovers vault roots with the default dependencies", async (t) => {
  const fixture = mkdtempSync(join(tmpdir(), "registry-vaults-"));
  t.after(() => rmSync(fixture, { recursive: true, force: true }));

  const cwd = join(fixture, "cwd vault");
  const explicitRoot = join(fixture, "explicit vault");
  for (const [root, content] of [
    [cwd, registryContent({ projectsRows: ["| broken |"] })],
    [explicitRoot, registryContent()],
  ]) {
    const registryPath = join(root, MANAGED_PROJECTS_RELATIVE);
    mkdirSync(dirname(registryPath), { recursive: true });
    writeFileSync(registryPath, content, "utf8");
  }

  // Use a child so neither cwd nor the vault-root setting changes for other tests.
  const probeUrl = new URL("../src/probes/registry_tables.ts", import.meta.url);
  const runProbe = (env) => JSON.parse(execFileSync(process.execPath, [
    "--input-type=module",
    "--eval",
    `import { checkRegistryTables } from ${JSON.stringify(probeUrl.href)};
     console.log(JSON.stringify(checkRegistryTables()));`,
  ], { cwd, env, encoding: "utf8" }));

  await t.test("OBSIDIAN_VAULT_ROOT takes precedence over cwd", () => {
    const result = runProbe({ OBSIDIAN_VAULT_ROOT: explicitRoot });
    assert.equal(result.check, "registry_tables");
    assert.equal(result.status, "pass");
  });

  await t.test("cwd is used when OBSIDIAN_VAULT_ROOT is absent", () => {
    const result = runProbe({});
    assert.equal(result.check, "registry_tables");
    assert.equal(result.status, "fail");
    assert.match(result.detail ?? "", /Projects: line \d+ has 1 cell\(s\), expected 8/);
  });
});

test("a registry_tables run leaves the registry file byte-identical", () => {
  const fixture = mkdtempSync(join(tmpdir(), "registry-readonly-"));
  try {
    const registryPath = join(fixture, MANAGED_PROJECTS_RELATIVE);
    mkdirSync(dirname(registryPath), { recursive: true });
    const broken = registryContent({ projectsRows: ["| broken |"] });

    const probeUrl = new URL("../src/probes/registry_tables.ts", import.meta.url);
    const runProbe = () => JSON.parse(execFileSync(process.execPath, [
      "--input-type=module",
      "--eval",
      `import { checkRegistryTables } from ${JSON.stringify(probeUrl.href)};
       console.log(JSON.stringify(checkRegistryTables()));`,
    ], { cwd: fixture, env: {}, encoding: "utf8" }));

    for (const content of [registryContent(), broken]) {
      writeFileSync(registryPath, content, "utf8");
      const before = readFileSync(registryPath);
      const result = runProbe();
      assert.equal(result.check, "registry_tables");
      assert.deepEqual(readFileSync(registryPath), before);
    }
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
});
