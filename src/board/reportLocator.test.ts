import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  locateLatestReport,
  MAX_REPORT_BYTES,
  parseReportName,
  reportDirectoryFor,
  selectLatestReport,
} from "./reportLocator";

let home: string;
beforeEach(async () => {
  home = await mkdtemp(path.join(os.tmpdir(), "board-locator-"));
});
afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

async function seed(files: Record<string, string>): Promise<string> {
  const dir = reportDirectoryFor(home);
  await mkdir(dir, { recursive: true });
  for (const [name, text] of Object.entries(files)) await writeFile(path.join(dir, name), text);
  return dir;
}

describe("parseReportName", () => {
  it("reads the Run_Date and suffix", () => {
    expect(parseReportName("2026-11-28-pack-watch.md")).toEqual({ runDate: "2026-11-28", suffix: null });
    expect(parseReportName("2026-11-28-pack-watch-12.md")).toEqual({ runDate: "2026-11-28", suffix: "12" });
  });
  it("rejects other names", () => {
    for (const name of [".gitkeep", "2026-11-28-pack-watch.txt", "x2026-11-28-pack-watch.md", "2026-11-28-pack-watch-.md"]) {
      expect(parseReportName(name)).toBeNull();
    }
  });
});

describe("selectLatestReport", () => {
  it("orders suffix -2 before -10 and the bare name lowest", () => {
    const entries = ["2026-11-28-pack-watch.md", "2026-11-28-pack-watch-10.md", "2026-11-28-pack-watch-2.md"].map(
      (name) => ({ name, isFile: true }),
    );
    expect(selectLatestReport(entries)).toBe("2026-11-28-pack-watch-10.md");
  });
  it("prefers the newer Run_Date over a higher suffix", () => {
    const entries = ["2026-11-27-pack-watch-9.md", "2026-11-28-pack-watch.md"].map((name) => ({ name, isFile: true }));
    expect(selectLatestReport(entries)).toBe("2026-11-28-pack-watch.md");
  });
  it("ignores non-files and non-matching names", () => {
    expect(
      selectLatestReport([
        { name: "2026-12-01-pack-watch.md", isFile: false },
        { name: ".gitkeep", isFile: true },
      ]),
    ).toBeNull();
  });
});

describe("locateLatestReport", () => {
  it("returns no-report for a missing directory and does not create it", async () => {
    expect(await locateLatestReport(home)).toEqual({ kind: "no-report" });
    expect(existsSync(reportDirectoryFor(home))).toBe(false);
    expect(await readdir(home)).toEqual([]);
  });

  it("returns no-report when only .gitkeep and a folder named like a Report exist", async () => {
    const dir = await seed({ ".gitkeep": "" });
    await mkdir(path.join(dir, "2026-12-01-pack-watch.md"));
    expect(await locateLatestReport(home)).toEqual({ kind: "no-report" });
  });

  it("reads the newest Report", async () => {
    await seed({
      "2026-11-28-pack-watch.md": "old",
      "2026-11-28-pack-watch-2.md": "two",
      "2026-11-28-pack-watch-10.md": "ten",
      ".gitkeep": "",
    });
    expect(await locateLatestReport(home)).toEqual({
      kind: "found",
      fileName: "2026-11-28-pack-watch-10.md",
      text: "ten",
    });
  });

  it("reports a listing failure with the path and the OS message", async () => {
    const failing = {
      readdir: (async () => {
        throw Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" });
      }) as unknown as typeof readdir,
      stat,
      readFile,
    };
    const result = await locateLatestReport(home, failing);
    expect(result).toEqual({
      kind: "list-error",
      reportDirectory: reportDirectoryFor(home),
      message: "EACCES: permission denied",
    });
  });

  it("does not read a file larger than 1 MiB", async () => {
    await seed({ "2026-11-28-pack-watch.md": "x".repeat(MAX_REPORT_BYTES + 1) });
    let reads = 0;
    const counting = {
      readdir,
      stat,
      readFile: ((...args: Parameters<typeof readFile>) => {
        reads += 1;
        return readFile(...args);
      }) as typeof readFile,
    };
    expect(await locateLatestReport(home, counting)).toEqual({
      kind: "too-large",
      fileName: "2026-11-28-pack-watch.md",
    });
    expect(reads).toBe(0);
  });

  it("reports an unreadable file with the OS message", async () => {
    await seed({ "2026-11-28-pack-watch.md": "x" });
    const failing = {
      readdir,
      stat,
      readFile: (async () => {
        throw new Error("EIO: i/o error");
      }) as unknown as typeof readFile,
    };
    expect(await locateLatestReport(home, failing)).toEqual({
      kind: "read-error",
      fileName: "2026-11-28-pack-watch.md",
      message: "EIO: i/o error",
    });
  });
});
