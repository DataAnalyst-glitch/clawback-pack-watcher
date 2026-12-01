import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { HISTORY_LIMIT, loadHistory, summariseReport } from "../src/board/reportHistory";
import { selectReportNames } from "../src/board/reportLocator";
import { parseReport } from "../src/board/reportParser";
import type { HistoryData, HistoryEntry } from "../src/board/types";
import {
  rawRequest,
  SAMPLE_NAME,
  SAMPLE_REPORT,
  signed,
  snapshotDirectory,
  startBoard,
  v1Header,
  type RunningBoard,
} from "./support/boardHarness";

const running: RunningBoard[] = [];
async function start(options: Parameters<typeof startBoard>[0] = {}): Promise<RunningBoard> {
  const board = await startBoard(options);
  running.push(board);
  return board;
}
afterEach(async () => {
  await Promise.all(running.splice(0).map((board) => board.close()));
});

const HISTORY_PATH = "/api/board/history";

function dated(date: string): string {
  return SAMPLE_REPORT.replace("2026-11-28", date);
}

async function history(board: RunningBoard): Promise<HistoryData> {
  const reply = await signed(board.port, "GET", HISTORY_PATH);
  expect(reply.status).toBe(200);
  expect(reply.headers["content-type"]).toBe("application/json; charset=utf-8");
  return JSON.parse(reply.body) as HistoryData;
}

function reportsOf(data: HistoryData): HistoryEntry[] {
  if (data.state !== "ok") throw new Error("expected ok");
  return data.reports;
}

describe("selectReportNames", () => {
  it("returns matching files newest first, with suffixes after the bare name, and honours the limit", () => {
    const entries = [
      "2026-11-21-pack-watch.md",
      "2026-11-28-pack-watch.md",
      "2026-11-28-pack-watch-2.md",
      "2026-11-28-pack-watch-10.md",
      "notes.md",
      "2026-11-30-pack-watch.md.bak",
    ].map((name) => ({ name, isFile: true }));
    entries.push({ name: "2026-12-01-pack-watch.md", isFile: false });
    expect(selectReportNames(entries, 12)).toEqual([
      "2026-11-28-pack-watch-10.md",
      "2026-11-28-pack-watch-2.md",
      "2026-11-28-pack-watch.md",
      "2026-11-21-pack-watch.md",
    ]);
    expect(selectReportNames(entries, 2)).toHaveLength(2);
    expect(selectReportNames([], 12)).toEqual([]);
  });
});

describe("summariseReport uses the existing parser", () => {
  it("copies the stale count and the link counts from the parse", () => {
    const parsed = parseReport(SAMPLE_REPORT);
    if (parsed.kind !== "ok" || parsed.freshness.status !== "ok" || !("rows" in parsed.freshness)) throw new Error("sample");
    if (parsed.links.status !== "ok" || !("rows" in parsed.links)) throw new Error("sample");
    const entry = summariseReport(SAMPLE_NAME, SAMPLE_REPORT);
    expect(entry).toEqual({
      fileName: SAMPLE_NAME,
      runDate: parsed.runDate,
      state: "ok",
      staleCount: parsed.freshness.staleCount,
      counts: {
        OK: parsed.links.counts.OK,
        REDIRECT: parsed.links.counts.REDIRECT,
        BROKEN: parsed.links.counts.BROKEN,
        UNREACHABLE: parsed.links.counts.UNREACHABLE,
      },
    });
    expect(entry.counts).toEqual({ OK: 3, REDIRECT: 1, BROKEN: 0, UNREACHABLE: 1 });
    expect(entry.staleCount).toBe(0);
  });

  it("marks a Report that does not parse as unreadable, with the date from its file name", () => {
    const entry = summariseReport("2026-10-05-pack-watch.md", "not a report");
    expect(entry).toMatchObject({ fileName: "2026-10-05-pack-watch.md", runDate: "2026-10-05", state: "unreadable", staleCount: null, counts: null });
    expect(typeof entry.note).toBe("string");
  });

  it("gives null for a section that did not complete", () => {
    const failed = SAMPLE_REPORT.replace(/Links_Status: ok/, "Links_Status: skipped: checkout path not configured");
    const parsed = parseReport(failed);
    const entry = summariseReport(SAMPLE_NAME, failed);
    if (parsed.kind === "ok") {
      expect(parsed.links.status).not.toBe("ok");
      expect(entry.counts).toBeNull();
    } else {
      expect(entry.state).toBe("unreadable");
    }
  });
});

describe("GET /api/board/history", () => {
  it("lists every report newest first with date, file name, stale count and link counts", async () => {
    const board = await start({
      files: {
        "2026-11-14-pack-watch.md": dated("2026-11-14"),
        [SAMPLE_NAME]: SAMPLE_REPORT,
        "2026-11-21-pack-watch.md": dated("2026-11-21"),
        "2026-11-28-pack-watch-2.md": SAMPLE_REPORT,
        ".gitkeep": "",
        "notes.txt": "x",
      },
    });
    const reports = reportsOf(await history(board));
    expect(reports.map((r) => r.fileName)).toEqual([
      "2026-11-28-pack-watch-2.md",
      SAMPLE_NAME,
      "2026-11-21-pack-watch.md",
      "2026-11-14-pack-watch.md",
    ]);
    expect(reports[2]).toEqual({
      fileName: "2026-11-21-pack-watch.md",
      runDate: "2026-11-21",
      state: "ok",
      staleCount: 0,
      counts: { OK: 3, REDIRECT: 1, BROKEN: 0, UNREACHABLE: 1 },
    });
  });

  it("lists at most 12 reports, the newest 12", async () => {
    const files: Record<string, string> = {};
    for (let day = 1; day <= 15; day++) {
      const date = `2026-10-${String(day).padStart(2, "0")}`;
      files[`${date}-pack-watch.md`] = dated(date);
    }
    const board = await start({ files });
    const reports = reportsOf(await history(board));
    expect(HISTORY_LIMIT).toBe(12);
    expect(reports).toHaveLength(12);
    expect(reports[0]!.runDate).toBe("2026-10-15");
    expect(reports[11]!.runDate).toBe("2026-10-04");
  });

  it("answers an empty list when the folder is missing or holds no report", async () => {
    expect(await history(await start({ files: null }))).toEqual({ state: "ok", reports: [] });
    expect(await history(await start({ files: { ".gitkeep": "" } }))).toEqual({ state: "ok", reports: [] });
  });

  it("keeps an unparseable report in the list as unreadable", async () => {
    const board = await start({ files: { [SAMPLE_NAME]: SAMPLE_REPORT, "2026-11-30-pack-watch.md": "garbage" } });
    const reports = reportsOf(await history(board));
    expect(reports.map((r) => r.state)).toEqual(["unreadable", "ok"]);
    expect(reports[0]!.runDate).toBe("2026-11-30");
  });

  it("is signed, GET and HEAD only, and writes nothing", async () => {
    const board = await start();
    const before = await snapshotDirectory(board.reportDirectory);
    expect((await rawRequest(board.port, { target: HISTORY_PATH })).status).toBe(401);
    expect((await rawRequest(board.port, { target: HISTORY_PATH, headers: v1Header("board-test-secret-not-a-crew-secret", "GET", HISTORY_PATH) })).status).toBe(401);
    const post = await signed(board.port, "POST", HISTORY_PATH);
    expect(post.status).toBe(405);
    expect(post.headers.allow).toBe("GET, HEAD");
    expect((await signed(board.port, "HEAD", HISTORY_PATH)).status).toBe(200);
    expect((await signed(board.port, "GET", `${HISTORY_PATH}/`)).status).toBe(404);
    expect((await signed(board.port, "GET", `${HISTORY_PATH}?file=x`)).status).toBe(200);
    expect(await snapshotDirectory(board.reportDirectory)).toEqual(before);
  });

  it("does not change the other routes", async () => {
    const board = await start();
    expect(JSON.parse((await signed(board.port, "GET", "/api/board")).body)).toMatchObject({ state: "ok", fileName: SAMPLE_NAME });
    expect((await signed(board.port, "GET", "/api/board/report")).status).toBe(200);
  });
});

describe("loadHistory", () => {
  let tmp: string | undefined;
  afterEach(async () => {
    if (tmp !== undefined) await rm(tmp, { recursive: true, force: true });
    tmp = undefined;
  });

  it("answers an error with the OS message when the folder cannot be listed", async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), "hist-"));
    const failing = {
      readdir: (async () => {
        throw Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" });
      }) as never,
      stat: (async () => {
        throw new Error("unused");
      }) as never,
      readFile: (async () => {
        throw new Error("unused");
      }) as never,
    };
    expect(await loadHistory(tmp, failing)).toEqual({ state: "error", message: "EACCES: permission denied" });
  });

  it("marks one unreadable file and still lists the rest", async () => {
    const dirents = [
      { name: "2026-11-28-pack-watch.md", isFile: () => true },
      { name: "2026-11-21-pack-watch.md", isFile: () => true },
    ];
    const ops = {
      readdir: (async () => dirents) as never,
      stat: (async () => ({ size: 10 })) as never,
      readFile: (async (p: string) => {
        if (String(p).includes("2026-11-28")) throw new Error("EIO");
        return SAMPLE_REPORT;
      }) as never,
    };
    const data = await loadHistory("/home", ops);
    const reports = reportsOf(data);
    expect(reports[0]).toMatchObject({ fileName: "2026-11-28-pack-watch.md", state: "unreadable", note: "EIO" });
    expect(reports[1]).toMatchObject({ state: "ok", staleCount: 0 });
  });
});
