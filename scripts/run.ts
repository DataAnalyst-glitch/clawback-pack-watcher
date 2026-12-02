import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CHECKOUT_ENV_VAR, resolveCheckoutPath } from "../src/config/checkoutPath";
import { GatewayClient } from "../src/gateway/gatewayClient";
import { buildNotification } from "../src/gateway/notification";
import { realHttpLayer, type HttpLayer } from "../src/links/httpLayer";
import { checkLinks } from "../src/links/linkChecker";
import { PACK_FILE_NOT_ALLOWED, type LinkCheckOutcome, type PackReadResult } from "../src/links/types";
import { DEFAULT_PACK_FILE, isPackFileAllowed, readPackSources } from "../src/links/urlCollector";
import { dedupeSources } from "../src/links/urlDedupe";
import { callCheckDeadlines, type McpResult } from "../src/mcp/mcpClient";
import { parseToolOutput } from "../src/parser/outputParser";
import {
  freshnessStatus,
  renderReport,
  type FreshnessInput,
} from "../src/report/reportRenderer";
import { displayReportPath, reportDirectory, writeReport, type WriteReportResult } from "../src/report/reportWriter";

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
  /** Home directory the Report_Directory is under. Defaults to os.homedir(). Tests inject a temporary one. */
  homeDir?: string;
  crew: CrewReporter;
  lock?: RunLock;
  now?: () => Date;
  isDirectory?: (p: string) => Promise<boolean>;
  /** `packFile` setting, relative to the checkout. Defaults to packages/packs/in.json. */
  packFile?: string;
  /** `country` setting, the check_deadlines input. Defaults to IN. */
  country?: string;
  /** Sends the Run_Notification. Its failure never changes the run or the Report. */
  notify?: (text: string) => Promise<unknown>;
  callTool?: (checkoutPath: string, runDate: string, country: string) => Promise<McpResult>;
  readPack?: (checkoutPath: string, packFile: string) => Promise<PackReadResult>;
  http?: HttpLayer;
  write?: (reportsDir: string, runDate: string, content: string | ((fileName: string) => string)) => Promise<WriteReportResult>;
}

export type RunResult =
  | { outcome: "skipped"; runDate: string; alertLine: string }
  | {
      outcome: "finished" | "failed";
      runDate: string;
      freshnessStatus: string;
      linksStatus: string;
      reportFileName?: string;
      /** The single `[alert] ` stdout line for this run (Requirements 3.7 to 3.14). */
      alertLine: string;
      /** Set when the Report could not be written. */
      writeError?: string;
    };

export const ALERT_PREFIX = "[alert] ";
export const ALERT_NOT_WRITTEN = `${ALERT_PREFIX}run failed: report not written`;
export const ALERT_SKIPPED = `${ALERT_PREFIX}run skipped: a previous run is still in progress`;

/** Gateway log sink that stays quiet when no app secret exists (the API path is optional). */
export function quietGatewayLog(line: string): void {
  if (line.startsWith("[gateway] app secret not found")) return;
  console.log(line);
}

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
  country: string,
): Promise<FreshnessInput> {
  let result: McpResult;
  try {
    result = await callTool(checkoutPath, runDate, country);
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
  packFile: string,
): Promise<LinkCheckOutcome> {
  try {
    if (!isPackFileAllowed(packFile, checkoutPath)) {
      return emptyLinks(PACK_FILE_NOT_ALLOWED, packFile);
    }
    const pack = await readPack(checkoutPath, packFile);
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
 * the Report_Directory under the home directory, and running/finished/failed state to Crew.
 * Writes only through `write` into the Report_Directory. Never writes to the Checkout_Path.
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
    return { outcome: "skipped", runDate, alertLine: ALERT_SKIPPED };
  }

  try {
    await safely(() => deps.crew.running(runDate));

    const isDirectory = deps.isDirectory ?? defaultIsDirectory;
    const callTool =
      deps.callTool ??
      ((checkoutPath: string, date: string, country: string) =>
        callCheckDeadlines({ checkoutPath, runDate: date, country }));
    const readPack =
      deps.readPack ??
      ((checkoutPath: string, packFile: string) => readPackSources(checkoutPath, undefined, packFile));
    const packFile = deps.packFile ?? DEFAULT_PACK_FILE;
    const country = deps.country ?? "IN";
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
          : `Set ${CHECKOUT_ENV_VAR}, or the Crew app config key clawbackHourPath, or create ${cfg.configFile}${cfg.problem === undefined ? "" : ` (${cfg.problem})`}`,
      );
    } else if (!(await isDirectory(checkoutPath))) {
      freshness = { kind: "checkout-not-found", path: checkoutPath };
      links = emptyLinks("failed: checkout path not found", checkoutPath);
    } else {
      // Independent: neither result depends on the other (Requirements 9.12, 9.13).
      [freshness, links] = await Promise.all([
        runFreshness(checkoutPath, runDate, callTool, country),
        runLinks(checkoutPath, readPack, http, packFile),
      ]);
    }

    const freshnessStatusText = freshnessStatus(freshness);
    const generatedAt = now().toISOString();
    const content = (fileName: string): string =>
      renderReport({ runDate, generatedAt, freshness, links, reportPath: displayReportPath(fileName) });

    let written: WriteReportResult;
    try {
      written = await write(reportDirectory(deps.homeDir ?? os.homedir()), runDate, content);
    } catch (e) {
      written = { ok: false, error: errorMessage(e) };
    }

    let alertLine = ALERT_NOT_WRITTEN;
    const base = { runDate, freshnessStatus: freshnessStatusText, linksStatus: links.status };

    if (!written.ok) {
      await safely(() => deps.crew.failed(runDate, `Report could not be written: ${written.error}`));
      return { outcome: "failed", ...base, alertLine: ALERT_NOT_WRITTEN, writeError: written.error };
    }

    {
      const text = buildNotification({
        runDate,
        reportFileName: written.fileName,
        rows: freshness.kind === "parsed" ? freshness.rows : [],
        freshnessStatus: freshnessStatusText,
        links,
      });
      alertLine = text === undefined ? `${ALERT_PREFIX}all clear: ${written.fileName}` : `${ALERT_PREFIX}${text}`;
      if (text !== undefined && deps.notify !== undefined) {
        const send = deps.notify;
        await safely(async () => {
          await send(text);
        });
      }
    }

    if (isFailed(freshnessStatusText) || isFailed(links.status)) {
      await safely(() =>
        deps.crew.failed(
          runDate,
          `Freshness_Status: ${freshnessStatusText}; Links_Status: ${links.status}. Report: ${written.fileName}`,
        ),
      );
      return { outcome: "failed", ...base, alertLine, reportFileName: written.fileName };
    }

    await safely(() => deps.crew.finished(runDate, written.fileName));
    return { outcome: "finished", ...base, alertLine, reportFileName: written.fileName };
  } finally {
    lock.release();
  }
}

/** Console reporter. The Crew SDK documents no run-state call (task 6.2), so run state is the Report file plus this session output. */
const consoleReporter: CrewReporter = {
  running: (d) => void console.log(`[crew] running ${d}`),
  finished: (d, f) => void console.log(`[crew] finished ${d} ${f}`),
  failed: (d, m) => void console.error(`[crew] failed ${d}: ${m}`),
  skipped: (d, m) => void console.log(`[crew] skipped ${d}: ${m}`),
};

const here = fileURLToPath(import.meta.url);
if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === here) {
  const gateway = new GatewayClient({ log: quietGatewayLog });
  const crewConfig = await gateway.getAppConfig();
  const appConfig = crewConfig === "unavailable" ? {} : crewConfig;
  const resolved = await resolveCheckoutPath(
    appConfig.clawbackHourPath === undefined ? {} : { crewConfigPath: appConfig.clawbackHourPath },
  );
  let result: RunResult | undefined;
  try {
  result = await runOnce({
    checkoutPath: resolved.configured ? resolved.path : undefined,
    ...(resolved.configured
      ? {}
      : {
          checkoutConfig: {
            configFile: resolved.configFile,
            ...(resolved.problem === undefined ? {} : { problem: resolved.problem }),
          },
        }),
    ...(appConfig.packFile === undefined || appConfig.packFile.trim() === "" ? {} : { packFile: appConfig.packFile }),
    ...(appConfig.country === undefined || appConfig.country.trim() === "" ? {} : { country: appConfig.country.trim() }),
    notify: (text) => gateway.sendNotification(text),
    crew: consoleReporter,
  });
  } catch {
    result = undefined;
  }
  // Always exactly one alert line, even when the run or the report write failed.
  console.log(result === undefined ? ALERT_NOT_WRITTEN : result.alertLine);
  process.exitCode = result !== undefined && (result.outcome === "finished" || result.outcome === "skipped") ? 0 : 1;
}
