// npm <= 11 prints `npm pack --json` as an array with a single packed entry;
// npm >= 12 prints an object keyed by package name. Normalise both shapes to
// the single packed entry, and fail with a message naming the calling file
// and the observed shape instead of a bare TypeError.
export function packedEntryFromPackJson(packOutput, packageName, source) {
  let parsed;
  try {
    parsed = JSON.parse(packOutput);
  } catch (error) {
    throw new Error(
      `${source}: npm pack --json returned invalid JSON (${error.message}): ${String(packOutput).slice(0, 200)}`,
    );
  }
  if (Array.isArray(parsed)) {
    if (parsed.length !== 1) {
      throw new Error(
        `${source}: expected npm pack --json array with exactly one entry, got ${parsed.length}`,
      );
    }
    return parsed[0];
  }
  if (parsed !== null && typeof parsed === "object") {
    const keys = Object.keys(parsed);
    if (keys.length !== 1 || keys[0] !== packageName) {
      throw new Error(
        `${source}: expected npm pack --json object keyed by "${packageName}", got keys ${JSON.stringify(keys)}`,
      );
    }
    return parsed[packageName];
  }
  throw new Error(
    `${source}: unexpected npm pack --json shape (${parsed === null ? "null" : typeof parsed}): ${String(packOutput).slice(0, 200)}`,
  );
}
