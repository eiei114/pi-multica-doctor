import assert from "node:assert/strict";
import { test } from "node:test";

import { packedEntryFromPackJson } from "./npm-pack-json.mjs";

const source = "tests/npm-pack-json.test.mjs";
const entry = { name: "pi-multica-doctor", filename: "pi-multica-doctor-0.1.10.tgz", files: [] };

test("npm <= 11 array shape: the single entry is returned", () => {
  assert.deepEqual(
    packedEntryFromPackJson(JSON.stringify([entry]), "pi-multica-doctor", source),
    entry,
  );
});

test("npm >= 12 object shape: the entry keyed by the package name is returned", () => {
  assert.deepEqual(
    packedEntryFromPackJson(
      JSON.stringify({ "pi-multica-doctor": entry }),
      "pi-multica-doctor",
      source,
    ),
    entry,
  );
});

test("an object keyed by a foreign package name fails loudly", () => {
  assert.throws(
    () =>
      packedEntryFromPackJson(
        JSON.stringify({ "some-other-package": entry }),
        "pi-multica-doctor",
        source,
      ),
    (error) =>
      error instanceof Error &&
      error.message.includes(source) &&
      error.message.includes('"pi-multica-doctor"') &&
      error.message.includes("some-other-package"),
  );
});

test("malformed JSON fails loudly, naming the file and the observed output", () => {
  assert.throws(
    () => packedEntryFromPackJson("not json at all", "pi-multica-doctor", source),
    (error) =>
      error instanceof Error &&
      error.message.includes(source) &&
      error.message.includes("invalid JSON") &&
      error.message.includes("not json at all"),
  );
});

test("an empty array or an array with more than one entry fails loudly", () => {
  assert.throws(
    () => packedEntryFromPackJson("[]", "pi-multica-doctor", source),
    (error) => error.message.includes(source) && error.message.includes("got 0"),
  );
  assert.throws(
    () => packedEntryFromPackJson(JSON.stringify([entry, entry]), "pi-multica-doctor", source),
    (error) => error.message.includes(source) && error.message.includes("got 2"),
  );
});

test("an object with more than one key fails loudly", () => {
  assert.throws(
    () =>
      packedEntryFromPackJson(
        JSON.stringify({ "pi-multica-doctor": entry, "extra-package": entry }),
        "pi-multica-doctor",
        source,
      ),
    (error) => error.message.includes(source) && error.message.includes("extra-package"),
  );
});

test("unexpected primitives fail loudly, naming the file and the observed shape", () => {
  for (const raw of ["null", "42", '"a string"', "true"]) {
    assert.throws(
      () => packedEntryFromPackJson(raw, "pi-multica-doctor", source),
      (error) =>
        error.message.includes(source) &&
        error.message.includes("unexpected npm pack --json shape") &&
        error.message.includes(raw),
    );
  }
});
