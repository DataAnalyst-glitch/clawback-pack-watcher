import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { displayReportPath, reportDirectory, selectReportFilename, writeReport } from "./reportWriter";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "report-writer-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("selectReportFilename", () => {
  it("uses the bare name when nothing exists", () => {
    expect(selectReportFilename("2025-01-06", [])).toBe("2025-01-06-pack-watch.md");
  });
  it("uses -2 when the bare name exists", () => {
    expect(selectReportFilename("2025-01-06", ["2025-01-06-pack-watch.md"])).toBe(
      "2025-01-06-pack-watch-2.md",
    );
  });
  it("picks the lowest unused n at or above 2", () => {
    expect(
      selectReportFilename("2025-01-06", [
        "2025-01-06-pack-watch.md",
        "2025-01-06-pack-watch-2.md",
        "2025-01-06-pack-watch-4.md",
      ]),
    ).toBe("2025-01-06-pack-watch-3.md");
  });
});

describe("writeReport", () => {
  it("writes the first report of a day", async () => {
    const r = await writeReport(dir, "2025-01-06", "one");
    expect(r).toMatchObject({ ok: true, fileName: "2025-01-06-pack-watch.md" });
    expect(readFileSync(path.join(dir, "2025-01-06-pack-watch.md"), "utf8")).toBe("one");
  });

  it("writes -2 on a second run the same day and leaves the first unchanged", async () => {
    await writeReport(dir, "2025-01-06", "one");
    const r = await writeReport(dir, "2025-01-06", "two");
    expect(r).toMatchObject({ ok: true, fileName: "2025-01-06-pack-watch-2.md" });
    expect(readFileSync(path.join(dir, "2025-01-06-pack-watch.md"), "utf8")).toBe("one");
    expect(readFileSync(path.join(dir, "2025-01-06-pack-watch-2.md"), "utf8")).toBe("two");
  });

  it("fills the lowest gap in suffixes", async () => {
    writeFileSync(path.join(dir, "2025-01-06-pack-watch.md"), "a");
    writeFileSync(path.join(dir, "2025-01-06-pack-watch-2.md"), "b");
    writeFileSync(path.join(dir, "2025-01-06-pack-watch-4.md"), "d");
    const r = await writeReport(dir, "2025-01-06", "c");
    expect(r).toMatchObject({ ok: true, fileName: "2025-01-06-pack-watch-3.md" });
    expect(readdirSync(dir).sort()).toEqual([
      "2025-01-06-pack-watch-2.md",
      "2025-01-06-pack-watch-3.md",
      "2025-01-06-pack-watch-4.md",
      "2025-01-06-pack-watch.md",
    ]);
  });

  it("returns the error message when the write fails", async () => {
    // A regular file where the reports directory should be makes mkdir fail.
    const blocker = path.join(dir, "reports");
    writeFileSync(blocker, "not a directory");
    const r = await writeReport(blocker, "2025-01-06", "x");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.length).toBeGreaterThan(0);
  });

  it("rejects a Run_Date that is not YYYY-MM-DD, so no path escapes the directory", async () => {
    const r = await writeReport(dir, "../evil", "x");
    expect(r.ok).toBe(false);
    expect(readdirSync(dir)).toEqual([]);
  });
});

describe("reportDirectory (injected home)", () => {
  it("is <home>/.kiro/crew/pack-watcher/reports", () => {
    expect(reportDirectory(dir)).toBe(path.join(dir, ".kiro", "crew", "pack-watcher", "reports"));
    expect(displayReportPath("a.md")).toBe("~/.kiro/crew/pack-watcher/reports/a.md");
  });
  it("writeReport creates the missing parent folders recursively", async () => {
    const target = reportDirectory(dir);
    const r = await writeReport(target, "2025-01-06", "x");
    expect(r).toMatchObject({ ok: true, fileName: "2025-01-06-pack-watch.md" });
    expect(readdirSync(target)).toEqual(["2025-01-06-pack-watch.md"]);
  });
  it("passes the chosen file name to a content function", async () => {
    await writeReport(dir, "2025-01-06", "first");
    const r = await writeReport(dir, "2025-01-06", (n) => `name=${n}`);
    expect(r.ok).toBe(true);
    expect(readFileSync(path.join(dir, "2025-01-06-pack-watch-2.md"), "utf8")).toBe("name=2025-01-06-pack-watch-2.md");
  });
});
