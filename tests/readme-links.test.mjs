import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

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

// A shipped README may only link files the tarball contains: anchors and external
// URLs are skipped, a directory link must match a packed entry prefix.
function unshippedReadmeLinks(readme, packedPaths) {
  const packed = new Set(packedPaths);
  const missing = [];
  for (const match of readme.matchAll(/\[[^\]]*\]\(([^)]+)\)/g)) {
    const target = match[1].split("#", 1)[0].trim();
    if (!target || /^(?:https?:|mailto:|npm:)/.test(target)) continue;
    const absolute = resolve(repoRoot, decodeURIComponent(target));
    const tarballPath = relative(repoRoot, absolute).split(sep).join("/");
    if (existsSync(absolute) && statSync(absolute).isDirectory()) {
      if (!packedPaths.some((entry) => entry.startsWith(`${tarballPath}/`))) {
        missing.push(target);
      }
      continue;
    }
    if (!packed.has(tarballPath)) missing.push(target);
  }
  return missing;
}

test("every relative README link resolves to a file the npm tarball ships", () => {
  // Dry-run pack (prepack builds dist/) and read the exact shipped file list.
  const packOutput = execFileSync(
    process.execPath,
    [npmCli, "pack", "--dry-run", "--json"],
    { cwd: repoRoot, timeout: 180_000, encoding: "utf8" },
  );
  const packed = packedEntryFromPackJson(packOutput, packageName, "tests/readme-links.test.mjs");
  const packedPaths = packed.files.map((file) => file.path);
  const readme = readFileSync(join(repoRoot, "README.md"), "utf8");
  const missing = unshippedReadmeLinks(readme, packedPaths);
  assert.deepEqual(
    missing,
    [],
    `README links ${missing.join(", ")} but the tarball omits it; add the target to package.json files or drop the link`,
  );
});

test("the link guard fails on a planted unshipped link and passes on shipped ones", () => {
  const packedPaths = ["README.md", "SECURITY.md", "src/probes/auth_context.ts"];
  assert.deepEqual(
    unshippedReadmeLinks("See [`SECURITY.md`](SECURITY.md).", packedPaths),
    [],
  );
  assert.deepEqual(
    unshippedReadmeLinks("[probes](src/probes/)", packedPaths),
    [],
    "a directory link matches a packed entry prefix",
  );
  assert.deepEqual(
    unshippedReadmeLinks(
      "[anchor](#security) [external](https://example.com/x.md) [mail](mailto:a@example.com)",
      packedPaths,
    ),
    [],
    "anchors and external URLs are skipped",
  );
  assert.deepEqual(
    unshippedReadmeLinks("See [`NOT_SHIPPED.md`](NOT_SHIPPED.md).", packedPaths),
    ["NOT_SHIPPED.md"],
    "a planted link to an unshipped file must be reported",
  );
  assert.deepEqual(
    unshippedReadmeLinks("[tests](tests/)", packedPaths),
    ["tests/"],
    "a planted directory link with no packed entry must be reported",
  );
});
