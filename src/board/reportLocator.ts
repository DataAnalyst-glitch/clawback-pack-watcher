import { readdir, readFile, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { ReportEntry } from "./types";

const REPORT_NAME = /^(\d{4}-\d{2}-\d{2})-pack-watch(?:-(\d+))?\.md$/;

/** Largest Report the backend reads: 1 MiB. */
export const MAX_REPORT_BYTES = 1_048_576;

export interface ReportKey {
  runDate: string;
  /** The numeric suffix as digits without leading zeros, or null for the bare file name (the lowest). */
  suffix: string | null;
}

/** Returns the Run_Date and numeric suffix of a Report file name, or null when the name does not match. */
export function parseReportName(name: string): ReportKey | null {
  const match = REPORT_NAME.exec(name);
  if (match === null) return null;
  const suffix = match[2];
  return { runDate: match[1] as string, suffix: suffix === undefined ? null : normalizeDigits(suffix) };
}

/** Strips leading zeros from a digit string, so that any length of suffix compares exactly. */
function normalizeDigits(digits: string): string {
  const stripped = digits.replace(/^0+/, "");
  return stripped === "" ? "0" : stripped;
}

/** Compares two suffixes numerically. The bare file name (null) is lower than every numeric suffix. */
function compareSuffix(a: string | null, b: string | null): number {
  if (a === b) return 0;
  if (a === null) return -1;
  if (b === null) return 1;
  if (a.length !== b.length) return a.length < b.length ? -1 : 1;
  return a < b ? -1 : 1;
}

/** Compares two candidates: Run_Date first, numeric suffix second, the file name last (so ties never depend on order). */
function compareCandidates(a: { key: ReportKey; name: string }, b: { key: ReportKey; name: string }): number {
  if (a.key.runDate !== b.key.runDate) return a.key.runDate < b.key.runDate ? -1 : 1;
  const bySuffix = compareSuffix(a.key.suffix, b.key.suffix);
  if (bySuffix !== 0) return bySuffix;
  if (a.name === b.name) return 0;
  return a.name < b.name ? -1 : 1;
}

/**
 * Picks the Latest_Report from a directory listing. Entries that are not regular files or whose
 * names do not match are ignored. Only the listing is read, never a request value.
 */
export function selectLatestReport(entries: readonly ReportEntry[]): string | null {
  let best: { key: ReportKey; name: string } | null = null;
  for (const entry of entries) {
    if (!entry.isFile) continue;
    const key = parseReportName(entry.name);
    if (key === null) continue;
    const candidate = { key, name: entry.name };
    if (best === null || compareCandidates(candidate, best) > 0) best = candidate;
  }
  return best === null ? null : best.name;
}

/**
 * Picks up to `limit` Report names from a directory listing, newest first. The order is the reverse of the one
 * `selectLatestReport` uses, so the first name is always the Latest_Report.
 */
export function selectReportNames(entries: readonly ReportEntry[], limit: number): string[] {
  const candidates: { key: ReportKey; name: string }[] = [];
  for (const entry of entries) {
    if (!entry.isFile) continue;
    const key = parseReportName(entry.name);
    if (key !== null) candidates.push({ key, name: entry.name });
  }
  candidates.sort((a, b) => compareCandidates(b, a));
  return candidates.slice(0, Math.max(0, limit)).map((c) => c.name);
}

/** The Report_Directory for a home directory: `<home>/.kiro/crew/pack-watcher/reports`. */
export function reportDirectoryFor(home: string): string {
  return path.join(home, ".kiro", "crew", "pack-watcher", "reports");
}

/** The read operations the locator uses. Injectable so tests can force a failure. */
export interface FsReadOps {
  readdir: typeof readdir;
  stat: typeof stat;
  readFile: typeof readFile;
}

export type LocateResult =
  | { kind: "no-report" }
  | { kind: "list-error"; reportDirectory: string; message: string }
  | { kind: "too-large"; fileName: string }
  | { kind: "read-error"; fileName: string; message: string }
  | { kind: "found"; fileName: string; text: string };

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function errorCode(error: unknown): string | undefined {
  return typeof error === "object" && error !== null && "code" in error
    ? String((error as { code: unknown }).code)
    : undefined;
}

/**
 * Lists the Report_Directory, selects the Latest_Report and reads it. Read operations only: it
 * never creates the directory. The home directory can be injected for tests.
 */
export async function locateLatestReport(
  home: string = os.homedir(),
  ops: FsReadOps = { readdir, stat, readFile },
): Promise<LocateResult> {
  const reportDirectory = reportDirectoryFor(home);
  let entries: ReportEntry[];
  try {
    const dirents = await ops.readdir(reportDirectory, { withFileTypes: true });
    entries = dirents.map((d) => ({ name: d.name, isFile: d.isFile() }));
  } catch (error) {
    const code = errorCode(error);
    if (code === "ENOENT" || code === "ENOTDIR") return { kind: "no-report" };
    return { kind: "list-error", reportDirectory, message: errorMessage(error) };
  }
  const fileName = selectLatestReport(entries);
  if (fileName === null) return { kind: "no-report" };
  const filePath = path.join(reportDirectory, fileName);
  try {
    const info = await ops.stat(filePath);
    if (info.size > MAX_REPORT_BYTES) return { kind: "too-large", fileName };
    const text = await ops.readFile(filePath, "utf8");
    return { kind: "found", fileName, text };
  } catch (error) {
    return { kind: "read-error", fileName, message: errorMessage(error) };
  }
}
