import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
// Run npm through the current Node binary so the test also works on Windows.
const npmCli = [
  process.env.npm_execpath,
  join(dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js"),
  join(dirname(process.execPath), "..", "lib", "node_modules", "npm", "bin", "npm-cli.js"),
].find((candidate) => candidate?.endsWith(".js") && existsSync(candidate));
assert.ok(npmCli, "npm-cli.js not found next to the Node binary");
const npmOptions = { timeout: 180_000, encoding: "utf8" };

const packageJson = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8"));
const tsconfigBuild = JSON.parse(
  readFileSync(join(repoRoot, "tsconfig.build.json"), "utf8"),
);
// `npm run build` emits into this directory; the test overrides the location so the repo's own
// git-ignored `dist/` is never written, and derives every path from these two files instead of
// hard-coding `dist/` so a change to `outDir` or `bin` cannot pass unnoticed.
const declaredOutDir = tsconfigBuild.compilerOptions.outDir;
assert.equal(
  typeof declaredOutDir,
  "string",
  "tsconfig.build.json must declare compilerOptions.outDir",
);
const binTargets = [...new Set(Object.values(packageJson.bin ?? {}))];
assert.ok(binTargets.length > 0, "package.json must declare at least one bin");
const outDirPrefix = `${declaredOutDir}/`;

const workDir = mkdtempSync(join(tmpdir(), "pi-multica-doctor-build-"));
after(() => {
  rmSync(workDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
});

test("npm run build emits the runnable bin that package.json bin points at", () => {
  // Every `bin` entry must live inside the directory the build emits into: this is the agreement
  // that keeps the installed bins working, and it is the trap the issue is about.
  for (const target of binTargets) {
    assert.ok(
      target.startsWith(outDirPrefix),
      `package.json bin "${target}" is not inside the build outDir "${declaredOutDir}"`,
    );
  }

  // A plain `npm run build` redirected into a temp outDir proves the script really emits the
  // compiled entry, without writing the git-ignored repo `dist/` and without going through
  // `npm pack`.
  const outDir = join(workDir, "dist");
  const buildArgs = [npmCli, "run", "build", "--", "--outDir", outDir];
  execFileSync(process.execPath, buildArgs, { ...npmOptions, cwd: repoRoot });
  // The same build run twice must be idempotent.
  execFileSync(process.execPath, buildArgs, { ...npmOptions, cwd: repoRoot });

  // Resolve the emitted path from `bin` itself: `dist/bin/multica-doctor-check.js` becomes
  // `<temp>/bin/multica-doctor-check.js`.
  const emitted = [];
  for (const target of binTargets) {
    const emittedPath = join(outDir, target.slice(outDirPrefix.length));
    assert.ok(
      existsSync(emittedPath),
      `npm run build did not emit "${target}" under the outDir`,
    );
    assert.doesNotMatch(readFileSync(emittedPath, "utf8"), /\.ts["']/);
    emitted.push(emittedPath);
  }
  assert.equal(
    new Set(emitted).size,
    1,
    "every bin entry should resolve to the same emitted entry",
  );
  const [binPath] = emitted;

  // The emitted entry runs under plain node (no TypeScript type stripping). An empty
  // feedback-events directory, a well-formed registry file, a token and a fake
  // `multica` CLI on PATH make every probe pass.
  const runDir = join(workDir, "run");
  mkdirSync(join(runDir, FEEDBACK_EVENTS_RELATIVE), { recursive: true });
  const registryPath = join(runDir, MANAGED_PROJECTS_RELATIVE);
  mkdirSync(dirname(registryPath), { recursive: true });
  writeFileSync(
    registryPath,
    [
      "## Projects",
      "",
      PROJECTS_HEADER,
      "|---|---|---|---|---|---|---|---|",
      "| build-output-smoke | prj_1 | Smoke | eiei114/pi-multica-doctor | active | high | ai | notes |",
      "",
      "## Local Issue Import mapping",
      "",
      LOCAL_ISSUE_IMPORT_HEADER,
      "|---|---|---|---|---|",
      "| build-output-smoke | 4_Project/OSS/pi-multica-doctor | issues | *.md | true |",
      "",
    ].join("\n"),
    "utf8",
  );
  const baseEnv = { ...process.env };
  delete baseEnv.OBSIDIAN_VAULT_ROOT;
  const shimDir = createMulticaCliShim(join(workDir, "shim"));
  const basePath = baseEnv.PATH ?? baseEnv.Path ?? "";
  const run = spawnSync(process.execPath, [binPath], {
    ...npmOptions,
    cwd: runDir,
    env: envWithPath(
      { ...baseEnv, MULTICA_TOKEN: "smoke-token" },
      `${shimDir}${delimiter}${basePath}`,
    ),
  });
  assert.equal(run.status, 0, run.stderr);
  assert.notEqual(run.stdout.trim(), "", "the built bin printed no report");
  const report = JSON.parse(run.stdout);
  assert.equal(report.pass, true);
  assert.equal(report.fail_count, 0);
});
