import assert from "node:assert/strict";
import test from "node:test";

const registerExtension = (await import("../extensions/index.ts")).default;

function registerCommand() {
  const commands = [];
  const sentMessages = [];

  registerExtension({
    registerCommand(name, spec) {
      commands.push({ name, ...spec });
    },
    registerTool() {},
    sendMessage(message) {
      sentMessages.push(message);
    },
  });

  const command = commands.find(({ name }) => name === "multica-doctor-check");
  assert.ok(command, "multica-doctor-check command is registered");
  return { handler: command.handler, sentMessages };
}

async function withCapturedStdout(run) {
  const originalWrite = process.stdout.write;
  const writes = [];
  process.stdout.write = (chunk) => {
    writes.push(String(chunk));
    return true;
  };
  try {
    await run(writes);
  } finally {
    process.stdout.write = originalWrite;
  }
  return writes.join("");
}

test("command with a UI sends the report as a custom message and writes nothing to stdout", async () => {
  const { handler, sentMessages } = registerCommand();
  const notifications = [];
  const ctx = {
    hasUI: true,
    ui: {
      notify(message, type) {
        notifications.push({ message, type });
      },
    },
  };

  const stdout = await withCapturedStdout(async (writes) => {
    await handler("", ctx);
    assert.deepEqual(writes, []);
  });
  assert.equal(stdout, "");

  assert.equal(sentMessages.length, 1);
  const message = sentMessages[0];
  assert.equal(message.customType, "multica-doctor-check");
  assert.equal(message.display, true);
  const report = JSON.parse(message.content);
  assert.deepEqual(Object.keys(report), [
    "checks",
    "pass",
    "fail_count",
    "failures",
    "results",
  ]);
  assert.deepEqual(message.details, report);
  assert.equal(message.content, JSON.stringify(report, null, 2));

  assert.equal(notifications.length, 1);
  assert.equal(
    notifications[0].message,
    report.pass
      ? "Multica workspace checks passed"
      : `${report.fail_count} Multica workspace check(s) failed`,
  );
  assert.equal(notifications[0].type, report.pass ? "info" : "warning");
});

test("headless command keeps printing the JSON report to stdout and sends no message", async () => {
  const { handler, sentMessages } = registerCommand();
  const ctx = {
    hasUI: false,
    ui: {
      notify() {
        assert.fail("notify must not be called without a UI");
      },
    },
  };

  const stdout = await withCapturedStdout(async () => {
    await handler("", ctx);
  });

  assert.equal(sentMessages.length, 0);
  assert.equal(stdout.endsWith("\n"), true);
  const report = JSON.parse(stdout);
  assert.deepEqual(Object.keys(report), [
    "checks",
    "pass",
    "fail_count",
    "failures",
    "results",
  ]);
  assert.equal(stdout, `${JSON.stringify(report, null, 2)}\n`);
});
