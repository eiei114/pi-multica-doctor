import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { FEEDBACK_EVENTS_RELATIVE } from "../src/probes/feedback_jsonl.ts";
import {
  LOCAL_ISSUE_IMPORT_HEADER,
  MANAGED_PROJECTS_RELATIVE,
  PROJECTS_HEADER,
} from "../src/probes/registry_tables.ts";
import { createMulticaCliShim, envWithPath } from "./multica-cli-shim.mjs";
import { packedEntryFromPackJson } from "./npm-pack-json.mjs";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const packageName = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8")).name;
// Run npm through the current Node binary so the test also works on Windows.
const npmCli = [
  process.env.npm_execpath,
  join(dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js"),
  join(dirname(process.execPath), "..", "lib", "node_modules", "npm", "bin", "npm-cli.js"),
].find((candidate) => candidate?.endsWith(".js") && existsSync(candidate));
assert.ok(npmCli, "npm-cli.js not found next to the Node binary");
const npmOptions = { timeout: 180_000, encoding: "utf8" };

const workDir = mkdtempSync(join(tmpdir(), "pi-multica-doctor-pack-"));
after(() => {
  rmSync(workDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
});

test("npm pack ships a JS bin that runs from an installed tarball", () => {
  // Pack the repo (prepack builds dist/) into a temp dir.
  const packDir = join(workDir, "pack");
  mkdirSync(packDir);
  const packOutput = execFileSync(
    process.execPath,
    [npmCli, "pack", "--json", "--pack-destination", packDir],
    { ...npmOptions, cwd: repoRoot },
  );
  const packed = packedEntryFromPackJson(packOutput, packageName, "tests/pack-install.test.mjs");
  const tarball = join(packDir, packed.filename);

  // Install the tarball into a throwaway project, fully offline.
  const projectDir = join(workDir, "project");
  mkdirSync(projectDir);
  writeFileSync(
    join(projectDir, "package.json"),
    JSON.stringify({ name: "pack-install-smoke", version: "1.0.0", private: true }),
  );
  execFileSync(
    process.execPath,
    [npmCli, "install", tarball, "--offline", "--no-audit", "--no-fund", "--legacy-peer-deps"],
    { ...npmOptions, cwd: projectDir },
  );

  const installedRoot = join(projectDir, "node_modules", "pi-multica-doctor");
  const installedPackage = JSON.parse(
    readFileSync(join(installedRoot, "package.json"), "utf8"),
  );
  const binRelative = installedPackage.bin["multica-doctor-check"];
  assert.equal(installedPackage.bin["pi-multica-doctor"], binRelative);
  assert.match(binRelative, /^dist\/.*\.js$/);
  const binPath = join(installedRoot, binRelative);
  assert.doesNotMatch(readFileSync(binPath, "utf8"), /\.ts["']/);

  // An empty feedback-events directory, a well-formed registry file, a token
  // and a fake `multica` CLI on PATH make every probe pass.
  mkdirSync(join(projectDir, FEEDBACK_EVENTS_RELATIVE), { recursive: true });
  const registryPath = join(projectDir, MANAGED_PROJECTS_RELATIVE);
  mkdirSync(dirname(registryPath), { recursive: true });
  writeFileSync(
    registryPath,
    [
      "## Projects",
      "",
      PROJECTS_HEADER,
      "|---|---|---|---|---|---|---|---|",
      "| pack-install-smoke | prj_1 | Smoke | eiei114/pi-multica-doctor | active | high | ai | notes |",
      "",
      "## Local Issue Import mapping",
      "",
      LOCAL_ISSUE_IMPORT_HEADER,
      "|---|---|---|---|---|",
      "| pack-install-smoke | 4_Project/OSS/pi-multica-doctor | issues | *.md | true |",
      "",
    ].join("\n"),
    "utf8",
  );
  const baseEnv = { ...process.env };
  delete baseEnv.OBSIDIAN_VAULT_ROOT;
  const shimDir = createMulticaCliShim(join(workDir, "shim"));
  const basePath = baseEnv.PATH ?? baseEnv.Path ?? "";
  const passingEnv = envWithPath(
    { ...baseEnv, MULTICA_TOKEN: "smoke-token" },
    `${shimDir}${delimiter}${basePath}`,
  );

  const passing = spawnSync(process.execPath, [binPath], {
    ...npmOptions,
    cwd: projectDir,
    env: passingEnv,
  });
  assert.equal(passing.status, 0, passing.stderr);
  assert.notEqual(
    passing.stdout.trim(),
    "",
    "the installed bin printed no report (entry-point guard skipped the run)",
  );
  const passReport = JSON.parse(passing.stdout);
  assert.equal(passReport.pass, true);
  assert.equal(passReport.fail_count, 0);
  assert.deepEqual(passReport.failures, []);
  assert.equal(passReport.results.length, passReport.checks.length);

  // Without MULTICA_TOKEN the auth_context probe fails: exit 1, pass false.
  const failingEnv = envWithPath(baseEnv, `${shimDir}${delimiter}${basePath}`);
  delete failingEnv.MULTICA_TOKEN;
  const failing = spawnSync(process.execPath, [binPath], {
    ...npmOptions,
    cwd: projectDir,
    env: failingEnv,
  });
  assert.equal(failing.status, 1, failing.stderr);
  assert.notEqual(failing.stdout.trim(), "", "the installed bin printed no report");
  const failReport = JSON.parse(failing.stdout);
  assert.equal(failReport.pass, false);
  assert.ok(failReport.fail_count >= 1);
  assert.ok(failReport.failures.some(({ check }) => check === "auth_context"));

  // Without a `multica` CLI on PATH, cli_syntax is a reported failure, not a
  // silent pass. PATH keeps only the Node binary directory, which has no multica.
  const noCli = spawnSync(process.execPath, [binPath], {
    ...npmOptions,
    cwd: projectDir,
    env: envWithPath(
      { ...baseEnv, MULTICA_TOKEN: "smoke-token" },
      dirname(process.execPath),
    ),
  });
  assert.equal(noCli.status, 1, noCli.stderr);
  const noCliReport = JSON.parse(noCli.stdout);
  assert.equal(noCliReport.pass, false);
  const cliFailure = noCliReport.failures.find(({ check }) => check === "cli_syntax");
  assert.ok(cliFailure, "cli_syntax must fail when the multica CLI is missing");
  assert.match(cliFailure.detail, /multica CLI not found on PATH/);
  assert.match(cliFailure.hint, /PATH/);

  // npm exposes bins as symlinks in `node_modules/.bin`, and macOS resolves temp dirs through
  // `/private/var`: a symlinked invocation path must still run the bin and print the report.
  const linkedBin = join(workDir, "linked-bin.js");
  try {
    symlinkSync(binPath, linkedBin);
  } catch (error) {
    if (error?.code !== "EPERM" && error?.code !== "EACCES") throw error;
    return; // symlinks unavailable for this account: nothing to prove here.
  }
  const viaLink = spawnSync(process.execPath, [linkedBin], {
    ...npmOptions,
    cwd: projectDir,
    env: passingEnv,
  });
  assert.equal(viaLink.status, 0, viaLink.stderr);
  assert.notEqual(viaLink.stdout.trim(), "", "the symlinked bin printed no report");
  assert.equal(JSON.parse(viaLink.stdout).pass, true);
});