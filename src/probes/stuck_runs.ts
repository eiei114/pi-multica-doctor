import { spawnSync } from "node:child_process";

import type { ProbeResult } from "../multica_doctor_check.ts";
import { resolveCliCommand } from "./cli_syntax.ts";

/** The single read-only invocation this probe runs: a list query, never a write. */
export const ISSUE_LIST_COMMAND = "multica";
export const ISSUE_LIST_ARGS = [
  "issue",
  "list",
  "--status",
  "in_progress",
  "--limit",
  "100",
  "--output",
  "json",
] as const;
export const ISSUE_LIST_TIMEOUT_MS = 15_000;

/** An `in_progress` issue older than this without a linked PR is stuck. */
export const STUCK_AGE_MS = 24 * 60 * 60 * 1000;

/** Maximum number of issue identifiers kept in the failure detail and hint. */
export const MAX_REPORTED_ISSUES = 10;

/** Issue fields that carry a human-readable identifier, in preference order. */
const IDENTIFIER_FIELDS = ["identifier", "key", "id", "number"] as const;

/** Object envelopes that hold the issue array under one of these keys. */
const ENVELOPE_ARRAY_KEYS = ["issues", "items", "data", "results"] as const;

const ISSUE_LIST_INVOCATION = `${ISSUE_LIST_COMMAND} ${ISSUE_LIST_ARGS.join(" ")}`;

export interface StuckRunsDeps {
  /** Returns the stdout text of one `multica issue list` run, or throws. */
  runMultica: () => string;
}

/** Build an error whose `code` the probe classifies — never a message with env values. */
function cliError(message: string, code?: string): Error {
  const error = new Error(message) as Error & { code?: string };
  if (code !== undefined) error.code = code;
  return error;
}

const defaultDeps = (): StuckRunsDeps => ({
  runMultica: () => {
    const command = resolveCliCommand();
    if (command === null) {
      throw cliError("multica CLI not found on PATH", "ENOENT");
    }
    const options = {
      timeout: ISSUE_LIST_TIMEOUT_MS,
      encoding: "utf8" as const,
      windowsHide: true,
    };
    // npm installs Windows shims as .cmd/.bat files, which Node only runs through
    // a shell. Command and arguments are fixed constants, never user input.
    const isShellScript =
      process.platform === "win32" && /\.(cmd|bat)$/i.test(command);
    const result = isShellScript
      ? spawnSync(`"${command}" ${ISSUE_LIST_ARGS.join(" ")}`, {
          ...options,
          shell: true,
        })
      : spawnSync(command, [...ISSUE_LIST_ARGS], options);
    const errorCode = (result.error as NodeJS.ErrnoException | undefined)?.code;
    if (errorCode) {
      throw cliError(`${ISSUE_LIST_INVOCATION} could not run`, errorCode);
    }
    if (result.status !== 0) {
      throw cliError(
        `${ISSUE_LIST_INVOCATION} exited with status ${result.status ?? "null (did not complete)"}`,
      );
    }
    return result.stdout ?? "";
  },
});

const fail = (detail: string, hint: string): ProbeResult => ({
  check: "stuck_runs",
  status: "fail",
  detail,
  hint,
});

/** True when a `pull_request` / `pull_request_url` value links a pull request. */
function linksPullRequest(value: unknown): boolean {
  if (value === undefined || value === null) return false;
  if (typeof value === "string") return value.trim() !== "";
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value === "boolean") return value;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === "object") return Object.keys(value).length > 0;
  return false;
}

/** First present identifier field, rendered as a short string. */
function issueIdentifier(issue: Record<string, unknown>): string {
  for (const field of IDENTIFIER_FIELDS) {
    const value = issue[field];
    if (typeof value === "string" && value.trim() !== "") return value.trim();
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
  }
  return "unknown issue";
}

/** Milliseconds since `updated_at`, or null when the entry carries no usable timestamp. */
function ageMs(issue: Record<string, unknown>, now: number): number | null {
  const value = issue.updated_at;
  if (typeof value !== "string" && typeof value !== "number") return null;
  const updated = new Date(value).getTime();
  if (!Number.isFinite(updated)) return null;
  return now - updated;
}

/**
 * Pick the issue array out of the CLI's JSON envelope: either a top-level array,
 * or an object holding one under a conventional key. Returns null when the
 * envelope holds neither, so the probe can report it instead of guessing.
 */
function envelopeIssues(parsed: unknown): unknown[] | null {
  if (Array.isArray(parsed)) return parsed;
  if (typeof parsed !== "object" || parsed === null) return null;
  const envelope = parsed as Record<string, unknown>;
  for (const key of ENVELOPE_ARRAY_KEYS) {
    if (Array.isArray(envelope[key])) return envelope[key] as unknown[];
  }
  return null;
}

/**
 * Report `in_progress` issues that have been sitting for more than 24 hours with
 * no linked pull request, from one local read-only `multica issue list` run.
 *
 * Every failure stays a check-level result: a missing CLI, a spawn error, a
 * timeout, a non-zero exit, invalid JSON or an unexpected envelope is reported
 * as `fail` with a bounded detail and an actionable hint, never a pass.
 * Malformed issue entries are skipped rather than crashing the probe, the detail
 * and hint list at most `MAX_REPORTED_ISSUES` identifiers plus "and N more", and
 * neither ever carries issue bodies or environment values. The probe is
 * read-only: it never updates, comments on or re-statuses an issue.
 */
export function checkStuckRuns(
  deps: StuckRunsDeps = defaultDeps(),
): ProbeResult {
  let stdout: string;
  try {
    stdout = deps.runMultica();
  } catch (error) {
    const code =
      typeof error === "object" && error !== null
        ? (error as NodeJS.ErrnoException).code
        : undefined;
    const message = error instanceof Error ? error.message : String(error);
    if (code === "ENOENT") {
      return fail(
        `multica CLI not found on PATH; could not run ${ISSUE_LIST_INVOCATION}`,
        "Install the Multica CLI and ensure `multica` is on PATH, then re-run the doctor",
      );
    }
    if (code === "ETIMEDOUT") {
      return fail(
        `${ISSUE_LIST_INVOCATION} timed out after ${ISSUE_LIST_TIMEOUT_MS}ms`,
        "Check that the Multica CLI and its daemon respond locally, then re-run the doctor",
      );
    }
    if (code) {
      return fail(
        `${ISSUE_LIST_INVOCATION} could not run (${code})`,
        "Fix the local Multica CLI installation, then re-run the doctor",
      );
    }
    return fail(
      `stuck_runs probe error: ${message}`,
      `Run \`${ISSUE_LIST_INVOCATION}\` locally to inspect the error and fix the Multica CLI installation`,
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return fail(
      `${ISSUE_LIST_INVOCATION} output is not valid JSON`,
      `Run \`${ISSUE_LIST_INVOCATION}\` locally and check the Multica CLI still prints a JSON issue list`,
    );
  }

  const issues = envelopeIssues(parsed);
  if (issues === null) {
    return fail(
      `${ISSUE_LIST_INVOCATION} returned an unexpected JSON envelope`,
      "Expected a JSON array of issues, or an object holding one under issues/items/data/results; check the Multica CLI output shape",
    );
  }

  const now = Date.now();
  const stuck: string[] = [];
  for (const entry of issues) {
    // Skip malformed entries: the probe reports stuck runs, not CLI quirks.
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      continue;
    }
    const issue = entry as Record<string, unknown>;
    if (issue.status !== "in_progress") continue;
    if (linksPullRequest(issue.pull_request)) continue;
    if (linksPullRequest(issue.pull_request_url)) continue;
    const age = ageMs(issue, now);
    if (age === null || age <= STUCK_AGE_MS) continue;
    stuck.push(issueIdentifier(issue));
  }

  if (stuck.length === 0) {
    return {
      check: "stuck_runs",
      status: "pass",
      detail: "No in_progress issue older than 24h without a linked PR",
    };
  }

  const reported = stuck.slice(0, MAX_REPORTED_ISSUES);
  const entries = [...reported];
  const hidden = stuck.length - reported.length;
  if (hidden > 0) entries.push(`and ${hidden} more`);

  return fail(
    `${stuck.length} in_progress issue(s) older than 24h without a linked PR: ${entries.join("; ")}`,
    `Update or cancel the stuck in_progress issue(s), or link their pull request: ${reported.join(", ")}`,
  );
}
