import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeHttpLayer } from "../src/links/httpLayer";
import type { PackReadResult } from "../src/links/types";
import type { McpResult } from "../src/mcp/mcpClient";
import {
  PermissionDeniedError,
  localRunDate,
  runOnce,
  type CrewReporter,
  type RunDeps,
  type RunLock,
} from "./run";

const TOOL_OK =
  "check_deadlines: IN as of 2026-03-02\n" +
  "meta in: asOf 2026-01-01, 60 days old, fresh\n" +
  "step s1: asOf 2025-10-01, 152 days old, STALE\n" +
  "Summary: 1 of 2 sources older than 90 days.\n";

const PACK_OK: PackReadResult = {
  kind: "ok",
  sources: [
    { id: "steps[0].source", url: "https://example.org/a" },
    { id: "contacts[0].source", status: "needs-official-url" },
  ],
};

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "pw-run-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function crewSpy() {
  const calls: string[] = [];
  const crew: CrewReporter = {
    running: () => void calls.push("running"),
    finished: (_d, f) => void calls.push(`finished:${f}`),
    failed: (_d, m) => void calls.push(`failed:${m}`),
    skipped: (_d, m) => void calls.push(`skipped:${m}`),
  };
  return { crew, calls };
}

function deps(overrides: Partial<RunDeps> = {}) {
  const spy = crewSpy();
  const http = fakeHttpLayer();
  const callTool = vi.fn(async (): Promise<McpResult> => ({ kind: "ok", text: TOOL_OK }));
  const base: RunDeps = {
    checkoutPath: "C:\\clawback-hour",
    reportsDir: dir,
    crew: spy.crew,
    now: () => new Date(2026, 2, 2, 9, 0, 0),
    isDirectory: async () => true,
    callTool,
    readPack: async () => PACK_OK,
    http,
    ...overrides,
  };
  return { base, spy, http, callTool };
}

async function onlyReport(): Promise<string> {
  const files = await readdir(dir);
  expect(files).toHaveLength(1);
  return readFile(path.join(dir, files[0]!), "utf8");
}

describe("runOnce", () => {
  it("uses the host local date as Run_Date", () => {
    expect(localRunDate(new Date(2026, 0, 5, 23, 59))).toBe("2026-01-05");
  });

  it("success: calls the tool once with the Run_Date, writes the report, reports finished", async () => {
    const { base, spy, callTool, http } = deps();
    const result = await runOnce(base);
    expect(result.outcome).toBe("finished");
    expect(callTool).toHaveBeenCalledTimes(1);
    expect(callTool).toHaveBeenCalledWith("C:\\clawback-hour", "2026-03-02");
    expect(http.requested).toEqual(["https://example.org/a"]);
    expect(spy.calls).toEqual(["running", "finished:2026-03-02-pack-watch.md"]);
    const text = await onlyReport();
    expect(text).toContain("# Pack Watcher report: 2026-03-02");
    expect(text).toContain("Freshness_Status: ok");
    expect(text).toContain("Links_Status: ok");
  });

  it("a second run on the same day does not overwrite the first report", async () => {
    await runOnce(deps().base);
    await runOnce(deps().base);
    expect((await readdir(dir)).sort()).toEqual([
      "2026-03-02-pack-watch-2.md",
      "2026-03-02-pack-watch.md",
    ]);
  });

  it.each([
    ["unset", undefined],
    ["empty", "   "],
  ])("checkout path %s: both sections fail, nothing is called", async (_n, value) => {
    const { base, spy, callTool, http } = deps({ checkoutPath: value });
    const result = await runOnce(base);
    expect(result).toMatchObject({
      outcome: "failed",
      freshnessStatus: "failed: checkout path not configured",
      linksStatus: "failed: checkout path not configured",
    });
    expect(callTool).not.toHaveBeenCalled();
    expect(http.requested).toEqual([]);
    expect(spy.calls[0]).toBe("running");
    expect(spy.calls[1]).toMatch(/^failed:/);
    expect(await onlyReport()).toContain("clawbackHourPath");
  });

  it("checkout path not a directory: both sections fail and the path is shown", async () => {
    const { base, spy, callTool } = deps({
      checkoutPath: "C:\\nope",
      isDirectory: async () => false,
    });
    const result = await runOnce(base);
    expect(result).toMatchObject({
      outcome: "failed",
      freshnessStatus: "failed: checkout path not found",
      linksStatus: "failed: checkout path not found",
    });
    expect(callTool).not.toHaveBeenCalled();
    expect(spy.calls[1]).toMatch(/^failed:/);
    expect(await onlyReport()).toContain("C:\\nope");
  });

  it.each<[string, McpResult | Error, string]>([
    ["tool unavailable", { kind: "tool-unavailable", detail: "x" }, "failed: tool unavailable"],
    ["thrown start error", new Error("spawn failed"), "failed: tool unavailable"],
    [
      "pack invalid",
      { kind: "tool-error", text: "check_deadlines: E-PACK-INVALID bad", timedOut: false },
      "failed: pack invalid",
    ],
    ["other tool error", { kind: "tool-error", text: "boom", timedOut: false }, "failed: tool error"],
    ["timeout", { kind: "tool-error", text: "timeout", timedOut: true }, "failed: tool error"],
    ["empty output", { kind: "ok", text: "" }, "failed: empty output"],
    ["malformed output", { kind: "ok", text: "garbage\n" }, "failed: malformed output"],
    [
      "no sources",
      { kind: "ok", text: "check_deadlines: IN as of 2026-03-02\nSummary: 0 of 0 sources older than 90 days.\n" },
      "failed: no sources found",
    ],
  ])("freshness failure (%s) still runs and writes the link check", async (_n, toolResult, status) => {
    const { base, spy, http } = deps({
      callTool: async () => {
        if (toolResult instanceof Error) throw toolResult;
        return toolResult;
      },
    });
    const result = await runOnce(base);
    expect(result).toMatchObject({ outcome: "failed", freshnessStatus: status, linksStatus: "ok" });
    expect(http.requested).toEqual(["https://example.org/a"]);
    expect(spy.calls[1]).toMatch(/^failed:/);
    const text = await onlyReport();
    expect(text).toContain(`Freshness_Status: ${status}`);
    expect(text).toContain("https://example.org/a");
  });

  it.each<[string, PackReadResult, string]>([
    ["not found", { kind: "failed", status: "failed: pack file not found", detail: "expected at p" }, "failed: pack file not found"],
    ["unreadable", { kind: "failed", status: "failed: pack file unreadable", detail: "EIO" }, "failed: pack file unreadable"],
    ["invalid JSON", { kind: "failed", status: "failed: pack file invalid JSON", detail: "Unexpected token" }, "failed: pack file invalid JSON"],
    ["no sources", { kind: "failed", status: "failed: no sources found", detail: "none" }, "failed: no sources found"],
    ["sandbox", { kind: "failed", status: "failed: pack file not readable by the sandbox", detail: "EACCES p" }, "failed: pack file not readable by the sandbox"],
  ])("links failure (%s) copies status and detail and keeps Freshness", async (_n, pack, status) => {
    const { base, http, spy } = deps({ readPack: async () => pack });
    const result = await runOnce(base);
    expect(result).toMatchObject({ outcome: "failed", freshnessStatus: "ok", linksStatus: status });
    expect(http.requested).toEqual([]);
    expect(spy.calls[1]).toMatch(/^failed:/);
    const text = await onlyReport();
    expect(text).toContain(`Links_Status: ${status}`);
    expect(text).toContain(pack.kind === "failed" ? pack.detail : "");
    expect(text).toContain("| step | s1 |");
  });

  it("sandbox denial: no URL list sentence is written", async () => {
    const { base } = deps({
      readPack: async () => ({
        kind: "failed",
        status: "failed: pack file not readable by the sandbox",
        detail: "EACCES",
      }),
    });
    await runOnce(base);
    expect(await onlyReport()).toContain("No URL list was used because the Pack_File could not be read.");
  });

  it("permission denied in the tool call: Freshness section fails, links still run", async () => {
    const { base, http } = deps({
      callTool: async () => {
        throw new PermissionDeniedError("mcp tool other_tool not permitted");
      },
    });
    const result = await runOnce(base);
    expect(result).toMatchObject({
      outcome: "failed",
      freshnessStatus: "failed: permission denied",
      linksStatus: "ok",
    });
    expect(http.requested).toHaveLength(1);
    expect(await onlyReport()).toContain("mcp tool other_tool not permitted");
  });

  it("permission denied in the link check: Links section fails, Freshness still written", async () => {
    const { base, spy } = deps({
      readPack: async () => {
        throw new PermissionDeniedError("write outside reports/");
      },
    });
    const result = await runOnce(base);
    expect(result).toMatchObject({
      outcome: "failed",
      freshnessStatus: "ok",
      linksStatus: "failed: permission denied",
    });
    expect(spy.calls[1]).toMatch(/^failed:/);
    const text = await onlyReport();
    expect(text).toContain("write outside reports/");
    expect(text).toContain("step");
  });

  it("an unexpected link check error does not stop the freshness section", async () => {
    const { base } = deps({
      readPack: async () => {
        throw new Error("kaboom");
      },
    });
    const result = await runOnce(base);
    expect(result).toMatchObject({ freshnessStatus: "ok", linksStatus: "failed: link check error" });
    expect(await onlyReport()).toContain("kaboom");
  });

  it("write error: reports failed to Crew with the error message", async () => {
    const { base, spy } = deps({
      write: async () => ({ ok: false, error: "EACCES: denied" }),
    });
    const result = await runOnce(base);
    expect(result).toMatchObject({ outcome: "failed", writeError: "EACCES: denied" });
    expect(spy.calls).toHaveLength(2);
    expect(spy.calls[1]).toContain("EACCES: denied");
  });

  it("a throwing writer is treated as a write error", async () => {
    const { base, spy } = deps({
      write: async () => {
        throw new Error("disk gone");
      },
    });
    const result = await runOnce(base);
    expect(result).toMatchObject({ outcome: "failed", writeError: "disk gone" });
    expect(spy.calls[1]).toContain("disk gone");
  });

  it("skips a new run while one is in progress and records the skip", async () => {
    const lock: RunLock = { tryAcquire: () => false, release: vi.fn() };
    const { base, spy, callTool } = deps({ lock });
    const result = await runOnce(base);
    expect(result).toEqual({ outcome: "skipped", runDate: "2026-03-02" });
    expect(spy.calls).toHaveLength(1);
    expect(spy.calls[0]).toMatch(/^skipped:/);
    expect(callTool).not.toHaveBeenCalled();
    expect(lock.release).not.toHaveBeenCalled();
    expect(await readdir(dir)).toEqual([]);
  });

  it("the default lock skips an overlapping run and releases after the first", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const first = runOnce(
      deps({
        callTool: async () => {
          await gate;
          return { kind: "ok", text: TOOL_OK };
        },
      }).base,
    );
    await new Promise((r) => setTimeout(r, 10));
    const second = await runOnce(deps().base);
    expect(second.outcome).toBe("skipped");
    release();
    expect((await first).outcome).toBe("finished");
    expect((await runOnce(deps().base)).outcome).toBe("finished");
  });

  it("a failing Crew reporter does not change the run", async () => {
    const crew: CrewReporter = {
      running: () => {
        throw new Error("crew down");
      },
      finished: () => {
        throw new Error("crew down");
      },
      failed: () => {
        throw new Error("crew down");
      },
      skipped: () => {
        throw new Error("crew down");
      },
    };
    const result = await runOnce(deps({ crew }).base);
    expect(result.outcome).toBe("finished");
  });
});
