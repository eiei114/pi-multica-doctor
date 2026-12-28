import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

// Windows checkouts can carry CRLF; the edits below are written with LF.
async function readWorkflow(name) {
  const text = await readFile(new URL(`../.github/workflows/${name}`, import.meta.url), "utf8");
  return text.replaceAll("\r\n", "\n");
}

const releaseWorkflow = await readWorkflow("auto-release.yml");
const publishWorkflow = await readWorkflow("publish.yml");

function triggersOf(workflow) {
  const beforePermissions = workflow.split(/\r?\npermissions:/)[0];
  const onBlock = beforePermissions.match(/^on:\r?\n((?:  .*\r?\n?)*)/m)?.[1];
  assert.ok(onBlock, "workflow must declare an on: block");
  return {
    beforePermissions,
    onBlock,
    keys: [...onBlock.matchAll(/^  ([A-Za-z_][A-Za-z0-9_]*):/gm)].map((match) => match[1]),
  };
}

function assertReleaseBoundary(release, publish) {
  const releaseTriggers = triggersOf(release);
  const publishTriggers = triggersOf(publish);

  assert.deepEqual(
    releaseTriggers.keys,
    ["workflow_dispatch"],
    "release must be manually triggered only",
  );
  assert.match(
    release,
    /if: github\.ref == 'refs\/heads\/main' && inputs\.release_authorized == true/,
    "release must require main and explicit owner authorization",
  );
  assert.match(
    release,
    /release_authorized:[\s\S]*?required: true[\s\S]*?type: boolean[\s\S]*?default: false/,
    "release authorization must be an explicit boolean input defaulting to false",
  );

  assert.deepEqual(
    publishTriggers.keys,
    ["push", "release", "workflow_dispatch"],
    "publishing must remain tag/release/manual-dispatch and publish.yml-only push gated",
  );
  assert.doesNotMatch(
    publishTriggers.beforePermissions,
    /^\s+pull_request:/m,
    "pull requests must not trigger publishing",
  );
  assert.match(
    publishTriggers.onBlock,
    /release:\r?\n\s+types: \[published\]/,
    "published GitHub releases remain an explicit authorized publish path",
  );
  assert.match(
    publishTriggers.onBlock,
    /workflow_dispatch:/,
    "explicit manual publishing remains available",
  );

  const pushBlock = publishTriggers.onBlock.match(/^  push:\r?\n((?:    .*\r?\n?)*)/m)?.[1];
  assert.ok(pushBlock, "publish must keep its narrow push trigger");
  assert.match(
    pushBlock,
    /^\s+tags:\r?\n\s+- ['"]?v\*\.\*\.\*['"]?\s*$/m,
    "publishing must remain version-tag gated",
  );
  const branchesBlock = pushBlock.match(/^\s+branches:\r?\n((?:\s+- .*\r?\n?)+)/m)?.[1];
  assert.ok(branchesBlock, "publish push trigger must stay on main");
  assert.deepEqual(
    branchesBlock.trim().split(/\r?\n/).map((line) => line.replace(/^\s*-\s*/, "").trim()),
    ["main"],
    "publish push trigger must stay on main",
  );
  const pathsBlock = pushBlock.match(/^\s+paths:\r?\n((?:\s+- .*\r?\n?)+)/m)?.[1];
  assert.ok(pathsBlock, "publish push trigger must be path-restricted");
  assert.deepEqual(
    pathsBlock
      .trim()
      .split(/\r?\n/)
      .map((line) => line.replace(/^\s*-\s*/, "").trim().replace(/^['"]|['"]$/g, "")),
    [".github/workflows/publish.yml"],
    "ordinary main pushes and package edits must not publish",
  );
  assert.match(publish, /npm publish/);
}

test("merging code cannot directly or indirectly trigger npm publish or release", () => {
  assert.doesNotThrow(() => assertReleaseBoundary(releaseWorkflow, publishWorkflow));
  assert.throws(() => assertReleaseBoundary(
    releaseWorkflow.replace(
      "  workflow_dispatch:",
      "  push:\n    branches: [main]\n  workflow_dispatch:",
    ),
    publishWorkflow,
  ));
  assert.throws(() => assertReleaseBoundary(
    releaseWorkflow.replace("inputs.release_authorized == true", "true"),
    publishWorkflow,
  ));
  assert.throws(() => assertReleaseBoundary(
    releaseWorkflow.replace("default: false", "default: true"),
    publishWorkflow,
  ));
  assert.throws(() => assertReleaseBoundary(
    releaseWorkflow,
    publishWorkflow.replace(
      "      - .github/workflows/publish.yml",
      "      - package.json",
    ),
  ));
  assert.throws(() => assertReleaseBoundary(
    releaseWorkflow,
    publishWorkflow.replace(
      "  release:\n    types: [published]",
      "  pull_request:\n  release:\n    types: [published]",
    ),
  ));
});

test("manual release rejects malformed SemVer without leading zeros", () => {
  const pattern = releaseWorkflow.match(/grep -Eq '([^']+)'/)?.[1];
  assert.ok(pattern, "manual release must validate stable SemVer");
  const stableSemver = new RegExp(pattern);
  for (const version of ["0.0.0", "1.4.2", "10.20.300"]) {
    assert.match(version, stableSemver);
  }
  for (const version of ["01.4.2", "1.04.2", "1.4.02", "1.4", "1.4.2-beta"]) {
    assert.doesNotMatch(version, stableSemver);
  }
});
