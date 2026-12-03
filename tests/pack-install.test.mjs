import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { FEEDBACK_EVENTS_RELATIVE } from "../src/probes/feedback_jsonl.ts";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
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
  const [packed] = JSON.parse(packOutput);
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

  // An empty feedback-events directory and a token make every probe pass.
  mkdirSync(join(projectDir, FEEDBACK_EVENTS_RELATIVE), { recursive: true });
  const baseEnv = { ...process.env };
  delete baseEnv.OBSIDIAN_VAULT_ROOT;

  const passing = spawnSync(process.execPath, [binPath], {
    ...npmOptions,
    cwd: projectDir,
    env: { ...baseEnv, MULTICA_TOKEN: "smoke-token" },
  });
  assert.equal(passing.status, 0, passing.stderr);
  const passReport = JSON.parse(passing.stdout);
  assert.equal(passReport.pass, true);
  assert.equal(passReport.fail_count, 0);
  assert.deepEqual(passReport.failures, []);
  assert.equal(passReport.results.length, passReport.checks.length);

  // Without MULTICA_TOKEN the auth_context probe fails: exit 1, pass false.
  const failingEnv = { ...baseEnv };
  delete failingEnv.MULTICA_TOKEN;
  const failing = spawnSync(process.execPath, [binPath], {
    ...npmOptions,
    cwd: projectDir,
    env: failingEnv,
  });
  assert.equal(failing.status, 1, failing.stderr);
  const failReport = JSON.parse(failing.stdout);
  assert.equal(failReport.pass, false);
  assert.ok(failReport.fail_count >= 1);
  assert.ok(failReport.failures.some(({ check }) => check === "auth_context"));
});