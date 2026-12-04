import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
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

const workDir = mkdtempSync(join(tmpdir(), "pi-multica-doctor-build-"));
after(() => {
  rmSync(workDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
});

test("npm run build emits a runnable dist bin without packing", () => {
  // A plain `npm run build` redirected into a temp outDir proves the script really emits the
  // compiled entry that `bin.multica-doctor-check` points at, without writing the git-ignored
  // repo `dist/` and without going through `npm pack`.
  const outDir = join(workDir, "dist");
  const buildArgs = [npmCli, "run", "build", "--", "--outDir", outDir];
  execFileSync(process.execPath, buildArgs, { ...npmOptions, cwd: repoRoot });
  // The same build run twice must be idempotent.
  execFileSync(process.execPath, buildArgs, { ...npmOptions, cwd: repoRoot });

  const binPath = join(outDir, "bin", "multica-doctor-check.js");
  assert.ok(existsSync(binPath), "npm run build did not emit bin/multica-doctor-check.js");
  assert.doesNotMatch(readFileSync(binPath, "utf8"), /\.ts["']/);

  // The emitted entry runs under plain node (no TypeScript type stripping). An empty
  // feedback-events directory and a token make every probe pass.
  const runDir = join(workDir, "run");
  mkdirSync(join(runDir, FEEDBACK_EVENTS_RELATIVE), { recursive: true });
  const baseEnv = { ...process.env };
  delete baseEnv.OBSIDIAN_VAULT_ROOT;
  const run = spawnSync(process.execPath, [binPath], {
    ...npmOptions,
    cwd: runDir,
    env: { ...baseEnv, MULTICA_TOKEN: "smoke-token" },
  });
  assert.equal(run.status, 0, run.stderr);
  assert.notEqual(run.stdout.trim(), "", "the built bin printed no report");
  const report = JSON.parse(run.stdout);
  assert.equal(report.pass, true);
  assert.equal(report.fail_count, 0);
});
