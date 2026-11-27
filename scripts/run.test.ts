import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reportDirectory } from "../src/report/reportWriter";
import { fakeHttpLayer } from "../src/links/httpLayer";
import type { PackReadResult } from "../src/links/types";
import type { McpResult } from "../src/mcp/mcpClient";
import { GatewayClient } from "../src/gateway/gatewayClient";
import {
  ALERT_SKIPPED,
  PermissionDeniedError,
  quietGatewayLog,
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
    homeDir: dir,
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

/** Reports under the injected temporary home. [] when the folder was never created. */
async function listReports(): Promise<string[]> {
  try {
    return await readdir(reportDirectory(dir));
  } catch {
    return [];
  }
}

async function onlyReport(): Promise<string> {
  const files = await listReports();
  expect(files).toHaveLength(1);
  return readFile(path.join(reportDirectory(dir), files[0]!), "utf8");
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
    expect(callTool).toHaveBeenCalledWith("C:\\clawback-hour", "2026-03-02", "IN");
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
    expect((await listReports()).sort()).toEqual([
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
    expect(result).toMatchObject({ outcome: "skipped", runDate: "2026-03-02" });
    expect(spy.calls).toHaveLength(1);
    expect(spy.calls[0]).toMatch(/^skipped:/);
    expect(callTool).not.toHaveBeenCalled();
    expect(lock.release).not.toHaveBeenCalled();
    expect(await listReports()).toEqual([]);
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

describe("settings and notification (task 7.3)", () => {
  const TOOL_ALL_FRESH =
    "check_deadlines: IN as of 2026-03-02\n" +
    "meta in: asOf 2026-01-01, 60 days old, fresh\n" +
    "Summary: 0 of 1 sources older than 90 days.\n";

  it("sends one notification when a source is STALE, after the report is written", async () => {
    const sent: string[] = [];
    const { base } = deps({
      notify: async (t) => {
        // The report already exists when the notification is sent.
        expect(await listReports()).toHaveLength(1);
        sent.push(t);
      },
    });
    await runOnce(base);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatch(/^Pack Watcher 2026-03-02: 1 STALE, 0 BROKEN, 0 UNREACHABLE, 0 REDIRECT\. Report: ~\/\.kiro\/crew\/pack-watcher\/reports\/2026-03-02-pack-watch\.md$/);
    expect(sent[0]).not.toContain("http");
  });

  it("sends no notification when everything is fine", async () => {
    const notify = vi.fn(async () => true);
    const { base } = deps({
      notify,
      callTool: async () => ({ kind: "ok", text: TOOL_ALL_FRESH }),
    });
    const result = await runOnce(base);
    expect(result.outcome).toBe("finished");
    expect(notify).not.toHaveBeenCalled();
  });

  it("sends a notification with a failed suffix when a section failed", async () => {
    const sent: string[] = [];
    const { base } = deps({
      callTool: async () => ({ kind: "ok", text: TOOL_ALL_FRESH }),
      readPack: async () => ({ kind: "failed", status: "failed: pack file not found", detail: "C:\\secret\\path" }),
      notify: async (t) => void sent.push(t),
    });
    await runOnce(base);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain("Failed: Links failed: pack file not found.");
    expect(sent[0]).not.toContain("secret");
  });

  it("a rejecting or throwing notify changes neither the run nor the report", async () => {
    for (const notify of [
      async () => {
        throw new Error("gateway down");
      },
      () => {
        throw new Error("sync boom");
      },
    ]) {
      const { base, spy } = deps({ notify });
      const result = await runOnce(base);
      expect(result.outcome).toBe("finished");
      expect(spy.calls[1]).toMatch(/^finished:/);
    }
    expect(await listReports()).toHaveLength(2);
  });

  it("sends no notification when the report could not be written", async () => {
    const notify = vi.fn(async () => true);
    const { base } = deps({ notify, write: async () => ({ ok: false, error: "disk" }) });
    await runOnce(base);
    expect(notify).not.toHaveBeenCalled();
  });

  it("passes country to check_deadlines and packFile to the pack reader", async () => {
    const readPack = vi.fn(async (): Promise<PackReadResult> => PACK_OK);
    const { base, callTool } = deps({ country: "US", packFile: "data/us.json", readPack });
    await runOnce(base);
    expect(callTool).toHaveBeenCalledWith("C:\\clawback-hour", "2026-03-02", "US");
    expect(readPack).toHaveBeenCalledWith("C:\\clawback-hour", "data/us.json");
  });

  it("defaults: packages/packs/in.json and IN", async () => {
    const readPack = vi.fn(async (): Promise<PackReadResult> => PACK_OK);
    const { base, callTool } = deps({ readPack });
    await runOnce(base);
    expect(callTool).toHaveBeenCalledWith("C:\\clawback-hour", "2026-03-02", "IN");
    expect(readPack).toHaveBeenCalledWith("C:\\clawback-hour", "packages/packs/in.json");
  });

  it.each(["C:\\x\\in.json", "\\\\srv\\share\\in.json", "/etc/in.json", "..\\in.json", "a/../../in.json"])(
    "rejects packFile %s: Links fail with the value, Freshness is still written, nothing is read or fetched",
    async (value) => {
      const readPack = vi.fn(async (): Promise<PackReadResult> => PACK_OK);
      const { base, http, callTool } = deps({ packFile: value, readPack });
      const result = await runOnce(base);
      expect(result).toMatchObject({
        outcome: "failed",
        freshnessStatus: "ok",
        linksStatus: "failed: pack file path not allowed",
      });
      expect(readPack).not.toHaveBeenCalled();
      expect(http.requested).toEqual([]);
      expect(callTool).toHaveBeenCalledTimes(1);
      const text = await onlyReport();
      expect(text).toContain("Links_Status: failed: pack file path not allowed");
      expect(text).toContain("| step | s1 |");
    },
  );

  it("the checkout-not-configured report names all three sources", async () => {
    const { base } = deps({
      checkoutPath: undefined,
      checkoutConfig: { configFile: "C:\\home\\.kiro\\crew\\pack-watcher.json" },
    });
    await runOnce(base);
    const text = await onlyReport();
    expect(text).toContain("CLAWBACK_HOUR_PATH");
    expect(text).toContain("Crew app config key clawbackHourPath");
    expect(text).toContain("pack-watcher.json");
  });
});

describe("alert line", () => {
  const oneLine = (l: string) => expect(l).not.toMatch(/[\r\n]/);

  it("needs attention: reuses the notification text with counts and report name", async () => {
    const result = await runOnce(deps().base);
    expect(result.alertLine).toBe(
      "[alert] Pack Watcher 2026-03-02: 1 STALE, 0 BROKEN, 0 UNREACHABLE, 0 REDIRECT. Report: ~/.kiro/crew/pack-watcher/reports/2026-03-02-pack-watch.md",
    );
    oneLine(result.alertLine);
    expect(result.alertLine).not.toContain("http");
  });

  it("all clear when nothing needs attention", async () => {
    const ok = "check_deadlines: IN as of 2026-03-02\nmeta in: asOf 2026-01-01, 60 days old, fresh\nSummary: 0 of 1 sources older than 90 days.\n";
    const { base } = deps({ callTool: async () => ({ kind: "ok", text: ok }) });
    const result = await runOnce(base);
    expect(result.alertLine).toBe("[alert] all clear: 2026-03-02-pack-watch.md");
  });

  it("report not written: says so instead of a name", async () => {
    const { base } = deps({ write: async () => ({ ok: false, error: "disk full" }) });
    const result = await runOnce(base);
    expect(result.alertLine).toBe("[alert] run failed: report not written");
  });

  it("the line is produced even when notify fails", async () => {
    const { base } = deps({ notify: async () => { throw new Error("down"); } });
    const result = await runOnce(base);
    expect(result.alertLine.startsWith("[alert] ")).toBe(true);
  });

  it("no secret: the gateway path is skipped quietly", async () => {
    const lines: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((l: string) => void lines.push(l));
    try {
      const gw = new GatewayClient({
        env: { KIROCREW_HOME: dir },
        readFile: async () => { throw new Error("ENOENT"); },
        http: async () => { throw new Error("must not be called"); },
        log: quietGatewayLog,
      });
      expect(await gw.getAppConfig()).toBe("unavailable");
      expect(await gw.sendNotification("x")).toBe(false);
    } finally {
      spy.mockRestore();
    }
    expect(lines).toEqual([]);
  });
});

describe("Report_Directory under an injected home (task 7.5)", () => {
  it("creates the folder under the home, shows its path in the Report and the alert line", async () => {
    expect(await listReports()).toEqual([]);
    const result = await runOnce(deps().base);
    const shown = "~/.kiro/crew/pack-watcher/reports/2026-03-02-pack-watch.md";
    expect(await readdir(reportDirectory(dir))).toEqual(["2026-03-02-pack-watch.md"]);
    expect(reportDirectory(dir).startsWith(dir)).toBe(true);
    expect(await onlyReport()).toContain(`Report: ${shown}`);
    expect(result.alertLine).toContain(shown);
  });

  it("second and third runs give -2 and -3 and leave earlier files unchanged", async () => {
    await runOnce(deps().base);
    const first = path.join(reportDirectory(dir), "2026-03-02-pack-watch.md");
    const before = await readFile(first, "utf8");
    await runOnce(deps().base);
    const second = path.join(reportDirectory(dir), "2026-03-02-pack-watch-2.md");
    const secondBefore = await readFile(second, "utf8");
    await runOnce(deps().base);
    expect((await listReports()).sort()).toEqual([
      "2026-03-02-pack-watch-2.md",
      "2026-03-02-pack-watch-3.md",
      "2026-03-02-pack-watch.md",
    ]);
    expect(await readFile(first, "utf8")).toBe(before);
    expect(await readFile(second, "utf8")).toBe(secondBefore);
  });

  it("writes nothing to the cwd or the repository reports/ folder", async () => {
    const repoReports = path.resolve(process.cwd(), "reports");
    const snapshot = async (d: string) => {
      try {
        return (await readdir(d)).sort();
      } catch {
        return [];
      }
    };
    const cwdBefore = await snapshot(process.cwd());
    const repoBefore = await snapshot(repoReports);
    await runOnce(deps().base);
    expect(await snapshot(process.cwd())).toEqual(cwdBefore);
    expect(await snapshot(repoReports)).toEqual(repoBefore);
  });

  it("a skipped run prints the skip alert line once and writes no Report", async () => {
    const lock: RunLock = { tryAcquire: () => false, release: vi.fn() };
    const result = await runOnce(deps({ lock }).base);
    expect(result.alertLine).toBe("[alert] run skipped: a previous run is still in progress");
    expect(result.alertLine).toBe(ALERT_SKIPPED);
    expect(result.alertLine.split("\n")).toHaveLength(1);
    expect(await listReports()).toEqual([]);
  });
});
