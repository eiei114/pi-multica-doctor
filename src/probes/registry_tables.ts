import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { ProbeResult } from "../multica_doctor_check.ts";

export const MANAGED_PROJECTS_RELATIVE = join(
  "4_Project",
  "Multica-Agent-Strategy",
  "Registry",
  "managed-projects.md",
);

/** Pinned header lines of the two tables the registry must keep. */
export const PROJECTS_HEADER =
  "| project_key | multica_project_id | project_name | repo/workspace | status | priority | lead | notes |";
export const LOCAL_ISSUE_IMPORT_HEADER =
  "| project_key | obsidian_project_path | local_issue_dir | local_issue_glob | local_issue_import_enabled |";

/** Maximum number of section/line entries kept in the failure detail. */
export const MAX_REPORTED_LOCATIONS = 5;

export interface RegistryTablesDeps {
  cwd: () => string;
  readText: (path: string, encoding: BufferEncoding) => string;
}

/**
 * Default discovery, mirroring `feedback_jsonl`: `OBSIDIAN_VAULT_ROOT` wins over
 * the working directory, and an injected `cwd` replaces both so a test never
 * touches the real vault.
 */
const defaultDeps = (): RegistryTablesDeps => ({
  cwd: () => process.env.OBSIDIAN_VAULT_ROOT ?? process.cwd(),
  readText: (path, encoding) => readFileSync(path, encoding),
});

const TABLES = [
  { section: "Projects", header: PROJECTS_HEADER },
  { section: "Local Issue Import mapping", header: LOCAL_ISSUE_IMPORT_HEADER },
] as const;

/** Split a Markdown table line into trimmed cells, honouring escaped pipes. */
function splitRow(line: string): string[] {
  let row = line.trim();
  if (row.startsWith("|")) row = row.slice(1);
  if (row.endsWith("|")) row = row.slice(0, -1);
  return row.split(/(?<!\\)\|/).map((cell) => cell.trim());
}

const sameCells = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((cell, index) => cell === b[index]);

/** True for a Markdown header delimiter row such as `|---|:--:|`. */
const isDelimiterRow = (cells: readonly string[]): boolean =>
  cells.length > 0 && cells.every((cell) => /^:?-+:?$/.test(cell));

interface TableProblem {
  section: string;
  message: string;
}

interface TableRow {
  line: number;
  cells: string[];
}

interface ParsedTable {
  problems: TableProblem[];
  /** False when the section, its table or its pinned header is missing, so its cells carry no meaning. */
  usable: boolean;
  /** Data rows below the header, including the delimiter row and rows with the wrong cell count. */
  rows: TableRow[];
  width: number;
}

/**
 * Parse and validate one `## <section>` table: the first table line must match
 * the pinned header, and every later table line must have the header's cell
 * count.
 */
function parseTable(
  lines: readonly string[],
  table: (typeof TABLES)[number],
): ParsedTable {
  const unusable = (problems: TableProblem[]): ParsedTable => ({
    problems,
    usable: false,
    rows: [],
    width: 0,
  });

  const heading = `## ${table.section}`;
  const start = lines.findIndex((line) => line.trim() === heading);
  if (start === -1) {
    return unusable([{ section: table.section, message: "section not found" }]);
  }

  const tableLines: TableRow[] = [];
  for (let i = start + 1; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (/^#{1,2} /.test(trimmed)) break;
    if (trimmed.startsWith("|")) {
      tableLines.push({ line: i + 1, cells: splitRow(trimmed) });
    }
  }
  if (tableLines.length === 0) {
    return unusable([
      { section: table.section, message: "no table found in section" },
    ]);
  }

  const expected = splitRow(table.header);
  const headerRow = tableLines[0];
  if (!sameCells(headerRow.cells, expected)) {
    return unusable([
      {
        section: table.section,
        message: `header at line ${headerRow.line} does not match the pinned columns`,
      },
    ]);
  }

  const rows = tableLines.slice(1);
  const problems: TableProblem[] = [];
  for (const row of rows) {
    if (row.cells.length !== expected.length) {
      problems.push({
        section: table.section,
        message: `line ${row.line} has ${row.cells.length} cell(s), expected ${expected.length}`,
      });
    }
  }
  return { problems, usable: true, rows, width: expected.length };
}

/**
 * Report every `Local Issue Import mapping` key that is not a `project_key` of
 * a syntactically valid `## Projects` row: the seeder keys on that column, so
 * an unknown key can never resolve a `multica_project_id`. One key is reported
 * once, and only the key is named — never the registry's other cells.
 */
function unknownMappingKeyProblems(
  projects: ParsedTable,
  mapping: ParsedTable,
): TableProblem[] {
  if (!projects.usable || !mapping.usable) return [];

  const knownKeys = new Set(
    projects.rows
      .filter(
        (row) =>
          row.cells.length === projects.width && !isDelimiterRow(row.cells),
      )
      .map((row) => row.cells[0]),
  );

  const problems: TableProblem[] = [];
  const reported = new Set<string>();
  for (const row of mapping.rows) {
    if (isDelimiterRow(row.cells)) continue;
    const key = row.cells[0];
    if (knownKeys.has(key) || reported.has(key)) continue;
    reported.add(key);
    problems.push({
      section: "Local Issue Import mapping",
      message: `line ${row.line}: project_key "${key}" is not in the Projects table`,
    });
  }
  return problems;
}

/**
 * Validate the Projects and Local Issue Import mapping tables in the vault's
 * managed-projects.md with the Node stdlib only. Read-only: the registry file
 * is never written, created or repaired, and Multica is never touched.
 *
 * Every failure stays a check-level result: a missing or unreadable registry
 * file, a missing section, a changed header, rows whose cell count differs from
 * the header, or a mapping key that is not a Projects `project_key` is reported
 * as `fail`. The detail names the section and line of each problem, bounded to
 * a short list plus "and N more".
 */
export function checkRegistryTables(
  deps: RegistryTablesDeps = defaultDeps(),
): ProbeResult {
  let content: string;
  try {
    content = deps.readText(
      join(deps.cwd(), MANAGED_PROJECTS_RELATIVE),
      "utf8",
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      check: "registry_tables",
      status: "fail",
      detail: `registry_tables probe error: failed to read ${MANAGED_PROJECTS_RELATIVE}: ${message}`,
      hint: `Ensure OBSIDIAN_VAULT_ROOT or cwd points at the vault containing ${MANAGED_PROJECTS_RELATIVE}`,
    };
  }

  const lines = content.split(/\r?\n/);
  const [projects, mapping] = TABLES.map((table) => parseTable(lines, table));
  const problems = [
    ...projects.problems,
    ...mapping.problems,
    ...unknownMappingKeyProblems(projects, mapping),
  ];

  if (problems.length === 0) {
    return {
      check: "registry_tables",
      status: "pass",
      detail:
        "Projects and Local Issue Import mapping tables match their pinned headers and row widths, and every mapping key exists in Projects",
    };
  }

  const reported = problems.slice(0, MAX_REPORTED_LOCATIONS);
  const entries = reported.map(
    (problem) => `${problem.section}: ${problem.message}`,
  );
  const hidden = problems.length - reported.length;
  if (hidden > 0) entries.push(`and ${hidden} more`);

  return {
    check: "registry_tables",
    status: "fail",
    detail: `${problems.length} registry table problem(s): ${entries.join("; ")}`,
    hint: `Fix ${MANAGED_PROJECTS_RELATIVE} so each table matches its pinned header, every row has the header's cell count, and every Local Issue Import mapping key exists in the Projects table`,
  };
}
