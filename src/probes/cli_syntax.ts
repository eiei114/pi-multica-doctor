import { spawnSync } from "node:child_process";
import { statSync } from "node:fs";
import { delimiter, join } from "node:path";

import type { ProbeResult } from "../multica_doctor_check.ts";

/** The single local, read-only invocation this probe runs. No network calls. */
export const CLI_HELP_COMMAND = "multica";
export const CLI_HELP_ARGS = ["issue", "status", "--help"] as const;
export const CLI_HELP_TIMEOUT_MS = 5_000;

/**
 * Exact tokens the help output must contain: the `issue status` subcommand and
 * the status argument it documents. This is the contract skill documents and
 * runbooks rely on — not a fuzzy grep.
 */
export const EXPECTED_HELP_TOKENS = ["issue status", "<status>"] as const;

const HELP_INVOCATION = `${CLI_HELP_COMMAND} ${CLI_HELP_ARGS.join(" ")}`;

export interface CliHelpOutcome {
  /** Exit code, or null when the command never ran to completion. */
  status: number | null;
  stdout: string;
  /** Spawn error code (e.g. ENOENT, ETIMEDOUT) — never a message or env value. */
  errorCode?: string;
}

export interface CliSyntaxDeps {
  runHelp: () => CliHelpOutcome;
}

/** Windows resolves a bare command through PATHEXT; mirror its order for the lookup. */
const WINDOWS_EXECUTABLE_EXTENSIONS = [".com", ".exe", ".bat", ".cmd"] as const;

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/**
 * Resolve `multica` on PATH before spawning, so an installation that is not
 * there stays a clean "not found" result instead of a shell's exit code (a
 * shell reports a missing command as exit 1, not ENOENT, on Windows).
 * Returns null when PATH holds no such command.
 */
export function resolveCliCommand(
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  const pathValue = env.PATH ?? env.Path ?? "";
  const extensions =
    process.platform === "win32" ? WINDOWS_EXECUTABLE_EXTENSIONS : [""];
  for (const entry of pathValue.split(delimiter)) {
    const dir = entry.trim().replace(/^"(.*)"$/, "$1");
    if (!dir) continue;
    for (const extension of extensions) {
      const candidate = join(dir, `${CLI_HELP_COMMAND}${extension}`);
      if (isFile(candidate)) return candidate;
    }
  }
  return null;
}

const defaultDeps = (): CliSyntaxDeps => ({
  runHelp: () => {
    const command = resolveCliCommand();
    if (command === null) {
      return { status: null, stdout: "", errorCode: "ENOENT" };
    }
    const options = {
      timeout: CLI_HELP_TIMEOUT_MS,
      encoding: "utf8" as const,
      windowsHide: true,
    };
    // npm installs Windows shims as .cmd/.bat files, which Node only runs through
    // a shell. Command and arguments are fixed constants, never user input.
    const isShellScript =
      process.platform === "win32" && /\.(cmd|bat)$/i.test(command);
    const result = isShellScript
      ? spawnSync(`"${command}" ${CLI_HELP_ARGS.join(" ")}`, {
          ...options,
          shell: true,
        })
      : spawnSync(command, [...CLI_HELP_ARGS], options);
    return {
      status: result.status,
      stdout: result.stdout ?? "",
      errorCode: (result.error as NodeJS.ErrnoException | undefined)?.code,
    };
  },
});

const fail = (detail: string, hint: string): ProbeResult => ({
  check: "cli_syntax",
  status: "fail",
  detail,
  hint,
});

/**
 * Verify the installed Multica CLI still exposes the surface skill documents
 * assume, by running one local `multica issue status --help` with a timeout.
 *
 * Every failure stays a check-level result: a missing CLI, a spawn error, a
 * timeout, a non-zero exit, or a changed help surface is reported as `fail`
 * with a bounded detail and an actionable hint. Help output and environment
 * values are never printed.
 */
export function checkCliSyntax(
  deps: CliSyntaxDeps = defaultDeps(),
): ProbeResult {
  let outcome: CliHelpOutcome;
  try {
    outcome = deps.runHelp();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return fail(
      `cli_syntax probe error: ${message}`,
      `Ensure \`${HELP_INVOCATION}\` runs locally, then retry the check`,
    );
  }

  if (outcome.errorCode === "ENOENT") {
    return fail(
      `multica CLI not found on PATH; could not run ${HELP_INVOCATION}`,
      "Install the Multica CLI and ensure `multica` is on PATH, then re-run the doctor",
    );
  }
  if (outcome.errorCode === "ETIMEDOUT") {
    return fail(
      `${HELP_INVOCATION} timed out after ${CLI_HELP_TIMEOUT_MS}ms`,
      "Check that the Multica CLI responds locally, then re-run the doctor",
    );
  }
  if (outcome.errorCode) {
    return fail(
      `${HELP_INVOCATION} could not run (${outcome.errorCode})`,
      "Fix the local Multica CLI installation, then re-run the doctor",
    );
  }
  if (outcome.status !== 0) {
    return fail(
      `${HELP_INVOCATION} exited with status ${outcome.status ?? "null (did not complete)"}`,
      `Run \`${HELP_INVOCATION}\` locally to inspect the error and fix the Multica CLI installation`,
    );
  }

  const missing = EXPECTED_HELP_TOKENS.filter(
    (token) => !outcome.stdout.includes(token),
  );
  if (missing.length > 0) {
    return fail(
      `${HELP_INVOCATION} output is missing expected token(s): ${missing.join(", ")}`,
      "The installed Multica CLI no longer matches the assumed surface; update the CLI or the skill documents and runbooks that rely on it",
    );
  }

  return {
    check: "cli_syntax",
    status: "pass",
    detail: `${HELP_INVOCATION} exited 0 and shows: ${EXPECTED_HELP_TOKENS.join(", ")}`,
  };
}