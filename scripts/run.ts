import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CHECKOUT_ENV_VAR, resolveCheckoutPath } from "../src/config/checkoutPath";
import { realHttpLayer, type HttpLayer } from "../src/links/httpLayer";
import { checkLinks } from "../src/links/linkChecker";
import type { LinkCheckOutcome, PackReadResult } from "../src/links/types";
import { readPackSources } from "../src/links/urlCollector";
import { dedupeSources } from "../src/links/urlDedupe";
import { callCheckDeadlines, type McpResult } from "../src/mcp/mcpClient";
import { parseToolOutput } from "../src/parser/outputParser";
import {
  freshnessStatus,
  renderReport,
  type FreshnessInput,
} from "../src/report/reportRenderer";
import { writeReport, type WriteReportResult } from "../src/report/reportWriter";

/**
 * Reports the run state to Crew. The real binding to the documented Crew SDK is made in
 * task 6.2. This module never starts, steers or stops a Crew session.
 */
export interface CrewReporter {
  running(runDate: string): void | Promise<void>;
  finished(runDate: string, reportFileName: string): void | Promise<void>;
  failed(runDate: string, message: string): void | Promise<void>;
  /** Records in the Crew job state that a run was skipped because one is in progress. */
  skipped(runDate: string, message: string): void | Promise<void>;
}

/** Guards against two runs at once (Requirement 3.4). */
export interface RunLock {
  /** Returns false when a run is already in progress. */
  tryAcquire(): boolean;
  release(): void;
}

/** Thrown by a dependency that attempted an action outside the Permissions_Block (Requirement 10.6). */
export class PermissionDeniedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PermissionDeniedError";
  }
}

export interface RunDeps {
  /** Value of the `clawbackHourPath` setting. */
  checkoutPath: string | undefined;
  /** Set when no path was resolved: the config file consulted and any problem with it. */
  checkoutConfig?: { configFile: string; problem?: string };
  /** Absolute path of the Report_Directory. The only place this module writes. */
  reportsDir: string;
  crew: CrewReporter;
  lock?: RunLock;
  now?: () => Date;
  isDirectory?: (p: string) => Promise<boolean>;
  callTool?: (checkoutPath: string, runDate: string) => Promise<McpResult>;
  readPack?: (checkoutPath: string) => Promise<PackReadResult>;
  http?: HttpLayer;
  write?: (reportsDir: string, runDate: string, content: string) => Promise<WriteReportResult>;
}

export type RunResult =
  | { outcome: "skipped"; runDate: string }
  | {
      outcome: "finished" | "failed";
      runDate: string;
      freshnessStatus: string;
      linksStatus: string;
      reportFileName?: string;
      /** Set when the Report could not be written. */
      writeError?: string;
    };

let inProgress = false;
/** Default in-process lock. */
export const processLock: RunLock = {
  tryAcquire() {
    if (inProgress) return false;
    inProgress = true;
    return true;
  },
  release() {
    inProgress = false;
  },
};

/** The host's local calendar date as YYYY-MM-DD (Run_Date). */
export function localRunDate(date: Date): string {
  const y = String(date.getFullYear()).padStart(4, "0");
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

async function defaultIsDirectory(p: string): Promise<boolean> {
  try {
    return (await fs.stat(p)).isDirectory();
  } catch {
    return false;
  }
}

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** Reporter calls must never change the run or its Report. */
async function safely(call: () => void | Promise<void>): Promise<void> {
  try {
    await call();
  } catch {
    /* a Crew reporting error does not change the Report */
  }
}

function emptyLinks(
  status: LinkCheckOutcome["status"],
  detail?: string,
  noOfficialPageIds: string[] = [],
): LinkCheckOutcome {
  return {
    status,
    ...(detail === undefined ? {} : { detail }),
    rows: [],
    noOfficialPageIds,
    counts: { OK: 0, REDIRECT: 0, BROKEN: 0, UNREACHABLE: 0, NOT_FETCHED: 0 },
  };
}

/** Freshness check. Never throws. Calls check_deadlines once (Requirement 5.1). */
async function runFreshness(
  checkoutPath: string,
  runDate: string,
  callTool: NonNullable<RunDeps["callTool"]>,
): Promise<FreshnessInput> {
  let result: McpResult;
  try {
    result = await callTool(checkoutPath, runDate);
  } catch (e) {
    if (e instanceof PermissionDeniedError) return { kind: "permission-denied", message: e.message };
    return { kind: "tool-unavailable" };
  }
  switch (result.kind) {
    case "tool-unavailable":
      return { kind: "tool-unavailable" };
    case "tool-error": {
      const parsed = parseToolOutput(result.text);
      if (parsed.kind === "pack-invalid") return parsed;
      return { kind: "tool-error", message: result.text };
    }
    case "ok":
      if (result.text.trim() === "") return { kind: "empty-output" };
      return parseToolOutput(result.text);
  }
}

/** Link check. Never throws. Copies PackReadResult status and detail into the outcome. */
async function runLinks(
  checkoutPath: string,
  readPack: NonNullable<RunDeps["readPack"]>,
  http: HttpLayer,
): Promise<LinkCheckOutcome> {
  try {
    const pack = await readPack(checkoutPath);
    if (pack.kind === "failed") {
      return emptyLinks(pack.status, pack.detail);
    }
    const { uniqueUrls, noOfficialPageIds } = dedupeSources(pack.sources);
    return await checkLinks(uniqueUrls, noOfficialPageIds, http);
  } catch (e) {
    if (e instanceof PermissionDeniedError) return emptyLinks("failed: permission denied", e.message);
    return emptyLinks("failed: link check error", errorMessage(e));
  }
}

function isFailed(status: string): boolean {
  return status.startsWith("failed:");
}

/**
 * Performs one run: freshness check and link check independently, one Report in
 * `reportsDir`, and running/finished/failed state to Crew.
 * Writes only through `write` into `reportsDir`. Never writes to the Checkout_Path.
 */
export async function runOnce(deps: RunDeps): Promise<RunResult> {
  const now = deps.now ?? (() => new Date());
  const startedAt = now();
  const runDate = localRunDate(startedAt);
  const lock = deps.lock ?? processLock;

  if (!lock.tryAcquire()) {
    await safely(() =>
      deps.crew.skipped(runDate, "Skipped: a previous run is still in progress."),
    );
    return { outcome: "skipped", runDate };
  }

  try {
    await safely(() => deps.crew.running(runDate));

    const isDirectory = deps.isDirectory ?? defaultIsDirectory;
    const callTool =
      deps.callTool ??
      ((checkoutPath: string, date: string) => callCheckDeadlines({ checkoutPath, runDate: date }));
    const readPack = deps.readPack ?? ((checkoutPath: string) => readPackSources(checkoutPath));
    const http = deps.http ?? realHttpLayer();
    const write = deps.write ?? writeReport;

    let freshness: FreshnessInput;
    let links: LinkCheckOutcome;
    const checkoutPath = deps.checkoutPath;

    if (checkoutPath === undefined || checkoutPath.trim() === "") {
      const cfg = deps.checkoutConfig;
      freshness = {
        kind: "checkout-not-configured",
        ...(cfg === undefined ? {} : { configFile: cfg.configFile }),
        ...(cfg?.problem === undefined ? {} : { problem: cfg.problem }),
      };
      links = emptyLinks(
        "failed: checkout path not configured",
        cfg === undefined
          ? undefined
          : `Set ${CHECKOUT_ENV_VAR} or create ${cfg.configFile}${cfg.problem === undefined ? "" : ` (${cfg.problem})`}`,
      );
    } else if (!(await isDirectory(checkoutPath))) {
      freshness = { kind: "checkout-not-found", path: checkoutPath };
      links = emptyLinks("failed: checkout path not found", checkoutPath);
    } else {
      // Independent: neither result depends on the other (Requirements 9.12, 9.13).
      [freshness, links] = await Promise.all([
        runFreshness(checkoutPath, runDate, callTool),
        runLinks(checkoutPath, readPack, http),
      ]);
    }

    const freshnessStatusText = freshnessStatus(freshness);
    const content = renderReport({
      runDate,
      generatedAt: now().toISOString(),
      freshness,
      links,
    });

    let written: WriteReportResult;
    try {
      written = await write(deps.reportsDir, runDate, content);
    } catch (e) {
      written = { ok: false, error: errorMessage(e) };
    }

    const base = { runDate, freshnessStatus: freshnessStatusText, linksStatus: links.status };

    if (!written.ok) {
      await safely(() => deps.crew.failed(runDate, `Report could not be written: ${written.error}`));
      return { outcome: "failed", ...base, writeError: written.error };
    }

    if (isFailed(freshnessStatusText) || isFailed(links.status)) {
      await safely(() =>
        deps.crew.failed(
          runDate,
          `Freshness_Status: ${freshnessStatusText}; Links_Status: ${links.status}. Report: ${written.fileName}`,
        ),
      );
      return { outcome: "failed", ...base, reportFileName: written.fileName };
    }

    await safely(() => deps.crew.finished(runDate, written.fileName));
    return { outcome: "finished", ...base, reportFileName: written.fileName };
  } finally {
    lock.release();
  }
}

/** Placeholder reporter for command-line use. Task 6.2 binds the real Crew SDK call. */
const consoleReporter: CrewReporter = {
  running: (d) => void console.log(`[crew] running ${d}`),
  finished: (d, f) => void console.log(`[crew] finished ${d} ${f}`),
  failed: (d, m) => void console.error(`[crew] failed ${d}: ${m}`),
  skipped: (d, m) => void console.log(`[crew] skipped ${d}: ${m}`),
};

const here = fileURLToPath(import.meta.url);
if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === here) {
  const resolved = await resolveCheckoutPath();
  const result = await runOnce({
    checkoutPath: resolved.configured ? resolved.path : undefined,
    ...(resolved.configured
      ? {}
      : {
          checkoutConfig: {
            configFile: resolved.configFile,
            ...(resolved.problem === undefined ? {} : { problem: resolved.problem }),
          },
        }),
    reportsDir: path.resolve(path.dirname(here), "..", "reports"),
    crew: consoleReporter,
  });
  process.exitCode = result.outcome === "finished" || result.outcome === "skipped" ? 0 : 1;
}
