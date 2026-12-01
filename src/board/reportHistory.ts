import { readdir, readFile, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { MAX_REPORT_BYTES, parseReportName, reportDirectoryFor, selectReportNames, type FsReadOps } from "./reportLocator";
import { parseReport } from "./reportParser";
import type { HistoryData, HistoryEntry, ReportEntry } from "./types";

/** Most Reports the run history lists. */
export const HISTORY_LIMIT = 12;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function errorCode(error: unknown): string | undefined {
  return typeof error === "object" && error !== null && "code" in error ? String((error as { code: unknown }).code) : undefined;
}

/** The entry for a Report that could not be summarised. Its date comes from the file name. */
function unreadable(fileName: string, note: string): HistoryEntry {
  return { fileName, runDate: parseReportName(fileName)?.runDate ?? "unknown", state: "unreadable", staleCount: null, counts: null, note };
}

/** Summarises the text of one Report with the existing parser. Nothing is recomputed. */
export function summariseReport(fileName: string, text: string): HistoryEntry {
  const parsed = parseReport(text);
  if (parsed.kind === "parse-failure") return unreadable(fileName, parsed.reason);
  const { freshness, links } = parsed;
  const staleCount = freshness.status === "ok" && "rows" in freshness ? freshness.staleCount : null;
  const counts =
    links.status === "ok" && "rows" in links
      ? { OK: links.counts.OK, REDIRECT: links.counts.REDIRECT, BROKEN: links.counts.BROKEN, UNREACHABLE: links.counts.UNREACHABLE }
      : null;
  return { fileName, runDate: parsed.runDate, state: "ok", staleCount, counts };
}

/**
 * Lists every Report in the Report_Directory, newest first, up to HISTORY_LIMIT. Read operations only.
 * File names come from the directory listing, never from a request. A missing directory gives an empty list.
 */
export async function loadHistory(
  home: string = os.homedir(),
  ops: FsReadOps = { readdir, stat, readFile },
  limit: number = HISTORY_LIMIT,
): Promise<HistoryData> {
  const reportDirectory = reportDirectoryFor(home);
  let entries: ReportEntry[];
  try {
    const dirents = await ops.readdir(reportDirectory, { withFileTypes: true });
    entries = dirents.map((d) => ({ name: d.name, isFile: d.isFile() }));
  } catch (error) {
    const code = errorCode(error);
    if (code === "ENOENT" || code === "ENOTDIR") return { state: "ok", reports: [] };
    return { state: "error", message: errorMessage(error) };
  }
  const reports: HistoryEntry[] = [];
  for (const fileName of selectReportNames(entries, limit)) {
    const filePath = path.join(reportDirectory, fileName);
    try {
      const info = await ops.stat(filePath);
      if (info.size > MAX_REPORT_BYTES) {
        reports.push(unreadable(fileName, "report file too large"));
        continue;
      }
      reports.push(summariseReport(fileName, await ops.readFile(filePath, "utf8")));
    } catch (error) {
      reports.push(unreadable(fileName, errorMessage(error)));
    }
  }
  return { state: "ok", reports };
}