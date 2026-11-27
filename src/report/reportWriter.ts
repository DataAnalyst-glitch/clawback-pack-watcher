import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

/** Report_Directory as shown to people (alert line, notification, Report text). */
export const REPORT_DIR_DISPLAY = "~/.kiro/crew/pack-watcher/reports/";

/**
 * Absolute Report_Directory: `<home>/.kiro/crew/pack-watcher/reports`.
 * `home` is injectable so tests never touch the real home directory.
 * It is never derived from the cwd or the app folder (Req 8.11).
 */
export function reportDirectory(home: string = os.homedir()): string {
  return path.join(home, ".kiro", "crew", "pack-watcher", "reports");
}

/** `~/.kiro/crew/pack-watcher/reports/<file name>` for display. */
export function displayReportPath(fileName: string): string {
  return `${REPORT_DIR_DISPLAY}${fileName}`;
}

const RUN_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Pure filename selector (Req 8.2, 8.7).
 * Returns `<runDate>-pack-watch.md` if absent from `existing`, otherwise
 * `<runDate>-pack-watch-<n>.md` with the lowest n >= 2 not in `existing`.
 */
export function selectReportFilename(
  runDate: string,
  existing: Iterable<string>,
): string {
  const taken = new Set(existing);
  const base = `${runDate}-pack-watch`;
  const first = `${base}.md`;
  if (!taken.has(first)) return first;
  let n = 2;
  while (taken.has(`${base}-${n}.md`)) n++;
  return `${base}-${n}.md`;
}

export type WriteReportResult =
  | { ok: true; fileName: string; filePath: string }
  | { ok: false; error: string };

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/**
 * Write a Report into `reportsDir` (Req 8.1, 8.7, 8.8, 10.1).
 * The file is created with the exclusive-create flag ("wx"), so an existing
 * Report is never overwritten, edited or deleted. If another file takes the
 * chosen name between selection and creation (EEXIST), the next name is tried.
 * Write errors are returned, not thrown, so the caller can report the failed
 * state to Crew with the message (Req 9.8).
 */
export async function writeReport(
  reportsDir: string,
  runDate: string,
  content: string | ((fileName: string) => string),
): Promise<WriteReportResult> {
  if (!RUN_DATE_RE.test(runDate)) {
    return { ok: false, error: `invalid Run_Date: ${runDate}` };
  }
  try {
    await fs.mkdir(reportsDir, { recursive: true });
    const existing = new Set(await fs.readdir(reportsDir));
    for (;;) {
      const fileName = selectReportFilename(runDate, existing);
      const filePath = path.join(reportsDir, fileName);
      try {
        await fs.writeFile(filePath, typeof content === "function" ? content(fileName) : content, { encoding: "utf8", flag: "wx" });
        return { ok: true, fileName, filePath };
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "EEXIST") {
          existing.add(fileName);
          continue;
        }
        throw e;
      }
    }
  } catch (e) {
    return { ok: false, error: messageOf(e) };
  }
}
