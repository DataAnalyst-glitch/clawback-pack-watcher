import { createRequire as __pwCreateRequire } from "node:module"; const require = __pwCreateRequire(import.meta.url);

// scripts/run.ts
import { promises as fs4 } from "node:fs";
import os4 from "node:os";
import path5 from "node:path";
import { fileURLToPath } from "node:url";

// src/config/checkoutPath.ts
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
var CHECKOUT_ENV_VAR = "CLAWBACK_HOUR_PATH";
function checkoutConfigFile(homeDir) {
  return path.join(homeDir, ".kiro", "crew", "pack-watcher.json");
}
async function resolveCheckoutPath(deps = {}) {
  const env = deps.env ?? process.env;
  const fromEnv = env[CHECKOUT_ENV_VAR];
  if (fromEnv !== void 0 && fromEnv !== "") {
    return { configured: true, path: fromEnv, source: "env" };
  }
  if (deps.crewConfigPath !== void 0 && deps.crewConfigPath.trim() !== "") {
    return { configured: true, path: deps.crewConfigPath, source: "crew-config" };
  }
  const configFile = checkoutConfigFile(deps.homeDir ?? os.homedir());
  const read = deps.readFile ?? ((f) => fs.readFile(f, "utf8"));
  let text;
  try {
    text = await read(configFile);
  } catch (e) {
    if (e?.code === "ENOENT") return { configured: false, configFile };
    return {
      configured: false,
      configFile,
      problem: `the file could not be read: ${e instanceof Error ? e.message : String(e)}`
    };
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (e) {
    return {
      configured: false,
      configFile,
      problem: `the file is not valid JSON: ${e instanceof Error ? e.message : String(e)}`
    };
  }
  const value = typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? parsed.clawbackHourPath : void 0;
  if (typeof value !== "string") {
    return { configured: false, configFile, problem: 'the value of "clawbackHourPath" is missing or not a string' };
  }
  if (value.trim() === "") {
    return { configured: false, configFile, problem: 'the value of "clawbackHourPath" is empty' };
  }
  return { configured: true, path: value, source: "file" };
}

// src/gateway/gatewayClient.ts
import { promises as fs2 } from "node:fs";
import os2 from "node:os";
import path2 from "node:path";
var APP_NAME = "clawback-pack-watcher";
var DEFAULT_GATEWAY_PORT = "5476";
var GATEWAY_TIMEOUT_MS = 5e3;
var realGatewayHttp = async (request) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), request.timeoutMs);
  try {
    const init = {
      method: request.method,
      headers: request.headers,
      signal: controller.signal
    };
    if (request.body !== void 0) init.body = request.body;
    const res = await fetch(request.url, init);
    return { status: res.status, text: await res.text() };
  } finally {
    clearTimeout(timer);
  }
};
function describeError(e) {
  return e instanceof Error ? e.message : String(e);
}
var GatewayClient = class {
  http;
  env;
  homeDir;
  readFile;
  log;
  token;
  constructor(deps = {}) {
    this.http = deps.http ?? realGatewayHttp;
    this.env = deps.env ?? process.env;
    this.homeDir = deps.homeDir ?? os2.homedir();
    this.readFile = deps.readFile ?? ((f) => fs2.readFile(f, "utf8"));
    this.log = deps.log ?? ((line) => console.log(line));
  }
  /** Gateway port: KIROCREW_PORT when it is a valid port number, else 5476. */
  get port() {
    const p = this.env.KIROCREW_PORT?.trim();
    return p !== void 0 && /^\d{1,5}$/.test(p) ? p : DEFAULT_GATEWAY_PORT;
  }
  get baseUrl() {
    return `http://localhost:${this.port}`;
  }
  async readSecret() {
    const fromEnv = this.env.KIROCREW_PROXY_SECRET?.trim();
    if (fromEnv && this.env.KIROCREW_APP_NAME === APP_NAME) return fromEnv;
    const crewHome = this.env.KIROCREW_HOME || path2.join(this.homeDir, ".kiro", "crew");
    try {
      return (await this.readFile(path2.join(crewHome, "apps", APP_NAME, ".app_secret"))).trim();
    } catch {
      return "";
    }
  }
  /** Exchanges the app secret for a token once. Returns undefined (with a console line) on any problem. */
  async ensureToken() {
    if (this.token !== void 0) return this.token;
    const secret = await this.readSecret();
    if (secret === "") {
      this.log("[gateway] app secret not found; Crew app config and notifications are unavailable");
      return void 0;
    }
    try {
      const res = await this.http({
        method: "POST",
        url: `${this.baseUrl}/api/apps/${encodeURIComponent(APP_NAME)}/token`,
        headers: { "X-App-Secret": secret, "Content-Type": "application/json" },
        timeoutMs: GATEWAY_TIMEOUT_MS
      });
      if (res.status < 200 || res.status >= 300) {
        this.log(`[gateway] token exchange failed: HTTP ${res.status}`);
        return void 0;
      }
      const data = JSON.parse(res.text);
      const token = typeof data === "object" && data !== null ? data.token : void 0;
      if (typeof token !== "string" || token === "") {
        this.log("[gateway] token exchange returned no token");
        return void 0;
      }
      this.token = token;
      return token;
    } catch (e) {
      this.log(`[gateway] token exchange failed: ${describeError(e)}`);
      return void 0;
    }
  }
  async authed(method, route, body) {
    const token = await this.ensureToken();
    if (token === void 0) return void 0;
    const headers = { Cookie: `mc_token_${this.port}=${token}` };
    const request = { method, url: `${this.baseUrl}${route}`, headers, timeoutMs: GATEWAY_TIMEOUT_MS };
    if (body !== void 0) {
      headers["Content-Type"] = "application/json";
      request.body = JSON.stringify(body);
    }
    try {
      const res = await this.http(request);
      if (res.status < 200 || res.status >= 300) {
        this.log(`[gateway] ${method} ${route} failed: HTTP ${res.status}`);
        return void 0;
      }
      return res;
    } catch (e) {
      this.log(`[gateway] ${method} ${route} failed: ${describeError(e)}`);
      return void 0;
    }
  }
  /**
   * Reads the Crew app config. Accepts the object itself or `{config: {...}}`; any other
   * shape and any non-string value is ignored. Returns "unavailable" on any error.
   */
  async getAppConfig() {
    const res = await this.authed("GET", `/api/apps/${encodeURIComponent(APP_NAME)}/config`);
    if (res === void 0) return "unavailable";
    let data;
    try {
      data = JSON.parse(res.text);
    } catch {
      this.log("[gateway] app config is not valid JSON");
      return "unavailable";
    }
    const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
    if (!isObject(data)) {
      this.log("[gateway] app config has an unexpected shape");
      return "unavailable";
    }
    const source = isObject(data.config) ? data.config : data;
    const out = {};
    for (const key of ["clawbackHourPath", "packFile", "country"]) {
      const v = source[key];
      if (typeof v === "string") out[key] = v;
    }
    return out;
  }
  /** Sends one notification. Returns false (with a console line) on any problem. */
  async sendNotification(text) {
    const res = await this.authed("POST", "/api/send-message", { text });
    return res !== void 0;
  }
};

// src/report/reportWriter.ts
import { promises as fs3 } from "node:fs";
import os3 from "node:os";
import path3 from "node:path";
var REPORT_DIR_DISPLAY = "~/.kiro/crew/pack-watcher/reports/";
function reportDirectory(home = os3.homedir()) {
  return path3.join(home, ".kiro", "crew", "pack-watcher", "reports");
}
function displayReportPath(fileName) {
  return `${REPORT_DIR_DISPLAY}${fileName}`;
}
var RUN_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
function selectReportFilename(runDate, existing) {
  const taken = new Set(existing);
  const base = `${runDate}-pack-watch`;
  const first = `${base}.md`;
  if (!taken.has(first)) return first;
  let n = 2;
  while (taken.has(`${base}-${n}.md`)) n++;
  return `${base}-${n}.md`;
}
function messageOf(e) {
  return e instanceof Error ? e.message : String(e);
}
async function writeReport(reportsDir, runDate, content) {
  if (!RUN_DATE_RE.test(runDate)) {
    return { ok: false, error: `invalid Run_Date: ${runDate}` };
  }
  try {
    await fs3.mkdir(reportsDir, { recursive: true });
    const existing = new Set(await fs3.readdir(reportsDir));
    for (; ; ) {
      const fileName = selectReportFilename(runDate, existing);
      const filePath = path3.join(reportsDir, fileName);
      try {
        await fs3.writeFile(filePath, typeof content === "function" ? content(fileName) : content, { encoding: "utf8", flag: "wx" });
        return { ok: true, fileName, filePath };
      } catch (e) {
        if (e.code === "EEXIST") {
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

// src/gateway/notification.ts
var NOTIFICATION_MAX_LENGTH = 499;
function buildNotification(input) {
  const stale = input.rows.filter((r) => r.status === "STALE").length;
  const { BROKEN, UNREACHABLE, REDIRECT } = input.links.counts;
  const freshnessFailed = input.freshnessStatus.startsWith("failed:");
  const linksFailed = input.links.status.startsWith("failed:");
  if (stale === 0 && BROKEN === 0 && UNREACHABLE === 0 && REDIRECT === 0 && !freshnessFailed && !linksFailed) {
    return void 0;
  }
  let text = `Pack Watcher ${input.runDate}: ${stale} STALE, ${BROKEN} BROKEN, ${UNREACHABLE} UNREACHABLE, ${REDIRECT} REDIRECT. Report: ${displayReportPath(input.reportFileName)}`;
  if (freshnessFailed) text += ` Failed: Freshness ${input.freshnessStatus}.`;
  if (linksFailed) text += ` Failed: Links ${input.links.status}.`;
  const oneLine = text.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/gu, " ");
  return oneLine.length > NOTIFICATION_MAX_LENGTH ? oneLine.slice(0, NOTIFICATION_MAX_LENGTH) : oneLine;
}

// src/links/httpLayer.ts
var LINK_REQUEST_TIMEOUT_MS = 15e3;
var LINK_CONCURRENCY_LIMIT = 4;
var LINK_USER_AGENT = "Pack Watcher/1.0 (read-only weekly check of official links; GET only; no cookies)";
function realHttpLayer() {
  return {
    async get(url, opts) {
      const controller = new AbortController();
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, opts.timeoutMs);
      let response;
      try {
        response = await fetch(url, {
          method: "GET",
          redirect: "manual",
          headers: { "User-Agent": LINK_USER_AGENT },
          signal: controller.signal
        });
        const location = response.headers.get("location");
        const outcome = {
          kind: "status",
          statusCode: response.status
        };
        if (location !== null) outcome.locationHeaderValues = [location];
        return outcome;
      } catch {
        return { kind: timedOut ? "timeout" : "network-error" };
      } finally {
        clearTimeout(timer);
        if (response?.body) {
          await response.body.cancel().catch(() => void 0);
        }
      }
    }
  };
}

// src/links/linkClassifier.ts
function classifyOutcome(outcome) {
  if (outcome.kind === "timeout" || outcome.kind === "network-error") {
    return { httpStatus: "none", result: "UNREACHABLE" };
  }
  const code = outcome.statusCode;
  if (code === void 0 || !Number.isInteger(code)) {
    throw new Error(`HTTP outcome of kind "status" has no integer status code: ${String(code)}`);
  }
  if (code >= 200 && code <= 299) return { httpStatus: code, result: "OK" };
  if (code >= 300 && code <= 399) return { httpStatus: code, result: "REDIRECT" };
  return { httpStatus: code, result: "BROKEN" };
}
function notFetchedClassification() {
  return { httpStatus: "none", result: "NOT FETCHED" };
}

// src/links/locationDisplay.ts
var LOCATION_DISPLAY_LIMIT = 200;
var NO_LOCATION_HEADER = "(no Location header)";
var EMPTY_LOCATION_HEADER = "(empty Location header)";
var CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/gu;
function locationDisplay(result, locationHeaderValues) {
  if (result !== "REDIRECT") return "-";
  const first = locationHeaderValues?.[0];
  if (first === void 0) return NO_LOCATION_HEADER;
  if (first.trim() === "") return EMPTY_LOCATION_HEADER;
  const codePoints = Array.from(first);
  const total = codePoints.length;
  const shown = total > LOCATION_DISPLAY_LIMIT ? `${codePoints.slice(0, LOCATION_DISPLAY_LIMIT).join("")} ... (truncated, ${total} characters)` : first;
  const escaped = shown.replace(/`/g, "'").replace(CONTROL_CHARACTERS, "?").replace(/\|/g, "\\|");
  return `\`${escaped}\``;
}

// src/links/linkChecker.ts
async function checkLinks(uniqueUrls, noOfficialPageIds, http, options = {}) {
  const timeoutMs = options.timeoutMs ?? LINK_REQUEST_TIMEOUT_MS;
  const concurrency = options.concurrency ?? LINK_CONCURRENCY_LIMIT;
  const rows = new Array(uniqueUrls.length);
  let next = 0;
  const worker = async () => {
    while (next < uniqueUrls.length) {
      const index = next;
      next += 1;
      const unique = uniqueUrls[index];
      if (unique === void 0) continue;
      rows[index] = await checkOne(unique, http, timeoutMs);
    }
  };
  const workerCount = Math.max(1, Math.min(concurrency, uniqueUrls.length));
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return {
    status: "ok",
    rows,
    noOfficialPageIds: [...noOfficialPageIds],
    counts: countResults(rows)
  };
}
async function checkOne(unique, http, timeoutMs) {
  const base = { url: unique.url, usedBy: [...unique.usedBy] };
  if (!unique.fetchable) {
    const { httpStatus, result } = notFetchedClassification();
    return { ...base, httpStatus, result, locationDisplay: locationDisplay(result) };
  }
  try {
    const outcome = await withTimeout(http.get(unique.url, { timeoutMs }), timeoutMs);
    const { httpStatus, result } = classifyOutcome(outcome);
    return {
      ...base,
      httpStatus,
      result,
      locationDisplay: locationDisplay(result, outcome.locationHeaderValues)
    };
  } catch {
    return { ...base, httpStatus: "none", result: "UNREACHABLE", locationDisplay: "-" };
  }
}
function withTimeout(promise, ms) {
  let timer;
  const expired = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no response within ${ms} ms`)), ms);
  });
  return Promise.race([promise, expired]).finally(() => clearTimeout(timer));
}
function countResults(rows) {
  const counts = {
    OK: 0,
    REDIRECT: 0,
    BROKEN: 0,
    UNREACHABLE: 0,
    NOT_FETCHED: 0
  };
  for (const row of rows) {
    if (row.result === "NOT FETCHED") counts.NOT_FETCHED += 1;
    else counts[row.result] += 1;
  }
  return counts;
}

// src/links/types.ts
var PACK_FILE_NOT_ALLOWED = "failed: pack file path not allowed";

// src/links/urlCollector.ts
import { readFile } from "node:fs/promises";
import path4 from "node:path";
var PACK_FILE_SEGMENTS = ["packages", "packs", "in.json"];
var DEFAULT_PACK_FILE = PACK_FILE_SEGMENTS.join("/");
function isPackFileAllowed(packFile, checkoutPath) {
  if (packFile.trim() === "" || packFile.includes("\0")) return false;
  if (/^[A-Za-z]:/.test(packFile) || /^[\\/]/.test(packFile)) return false;
  const segments = packFile.split(/[\\/]+/);
  if (segments.includes("..")) return false;
  const root = path4.resolve(checkoutPath);
  const resolved = path4.resolve(root, ...segments);
  const rel = path4.relative(root, resolved);
  return rel !== "" && !rel.startsWith("..") && !path4.isAbsolute(rel);
}
function packFilePath(checkoutPath, packFile = DEFAULT_PACK_FILE) {
  return path4.join(checkoutPath, ...packFile.split(/[\\/]+/).filter((s) => s !== ""));
}
var readUtf8 = (filePath) => readFile(filePath, { encoding: "utf8", flag: "r" });
function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function collectPackSources(pack) {
  const sources = [];
  const visit = (node, id) => {
    if (Array.isArray(node)) {
      node.forEach((item, index) => visit(item, `${id}[${index}]`));
      return;
    }
    if (!isPlainObject(node)) {
      return;
    }
    if (typeof node.url === "string") {
      sources.push({ id, url: node.url });
      return;
    }
    if (node.status === "needs-official-url") {
      sources.push({ id, status: "needs-official-url" });
      return;
    }
    for (const [key, value] of Object.entries(node)) {
      visit(value, id === "" ? key : `${id}.${key}`);
    }
  };
  visit(pack, "");
  return sources;
}
async function readPackSources(checkoutPath, readText = readUtf8, packFile = DEFAULT_PACK_FILE) {
  const filePath = packFilePath(checkoutPath, packFile);
  let text;
  try {
    text = await readText(filePath);
  } catch (error) {
    const err = error;
    const message = err.message ?? String(error);
    if (err.code === "ENOENT") {
      return { kind: "failed", status: "failed: pack file not found", detail: `expected at ${filePath}` };
    }
    if (err.code === "EACCES" || err.code === "EPERM") {
      return {
        kind: "failed",
        status: "failed: pack file not readable by the sandbox",
        detail: `${filePath}: ${message}`
      };
    }
    return { kind: "failed", status: "failed: pack file unreadable", detail: `${filePath}: ${message}` };
  }
  let pack;
  try {
    pack = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { kind: "failed", status: "failed: pack file invalid JSON", detail: `${filePath}: ${message}` };
  }
  const sources = collectPackSources(pack);
  if (sources.length === 0) {
    return {
      kind: "failed",
      status: "failed: no sources found",
      detail: `no url or needs-official-url source in ${filePath}`
    };
  }
  return { kind: "ok", sources };
}

// src/links/urlDedupe.ts
function isFetchableUrl(url) {
  if (/[\s\u0000-\u001f\u007f]/.test(url)) {
    return false;
  }
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return false;
  }
  return parsed.hostname !== "";
}
function dedupeSources(sources) {
  const byUrl = /* @__PURE__ */ new Map();
  const noOfficialPageIds = [];
  for (const source of sources) {
    if (typeof source.url === "string") {
      const existing = byUrl.get(source.url);
      if (existing) {
        existing.usedBy.push(source.id);
      } else {
        byUrl.set(source.url, {
          url: source.url,
          usedBy: [source.id],
          fetchable: isFetchableUrl(source.url)
        });
      }
    } else if (source.status === "needs-official-url") {
      noOfficialPageIds.push(source.id);
    }
  }
  return { uniqueUrls: [...byUrl.values()], noOfficialPageIds };
}

// src/mcp/mcpClient.ts
import { spawn as nodeSpawn } from "node:child_process";
var MCP_TIMEOUT_MS = 6e4;
var MCP_COMMAND = "node";
var MCP_ARGS = ["--import", "tsx", "mcp/pack-validator/src/server.ts"];
var TOOL_NAME = "check_deadlines";
var defaultSpawn = (command, args, options) => nodeSpawn(command, args, {
  cwd: options.cwd,
  stdio: ["pipe", "pipe", "pipe"],
  windowsHide: true
});
function extractText(result) {
  const r = result ?? {};
  const parts = [];
  if (Array.isArray(r.content)) {
    for (const item of r.content) {
      const c = item;
      if (c && c.type === "text" && typeof c.text === "string") parts.push(c.text);
    }
  }
  return { text: parts.join("\n"), isError: r.isError === true };
}
function callCheckDeadlines(options) {
  const { checkoutPath, runDate } = options;
  const country = options.country ?? "IN";
  const timeoutMs = options.timeoutMs ?? MCP_TIMEOUT_MS;
  const spawnFn = options.spawn ?? defaultSpawn;
  return new Promise((resolve) => {
    let settled = false;
    let proc;
    let timer;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      try {
        proc?.stdin.end();
      } catch {
      }
      try {
        proc?.kill();
      } catch {
      }
      resolve(result);
    };
    try {
      proc = spawnFn(MCP_COMMAND, MCP_ARGS, { cwd: checkoutPath });
    } catch (err) {
      finish({ kind: "tool-unavailable", detail: errMessage(err) });
      return;
    }
    timer = setTimeout(() => finish({ kind: "tool-error", text: "timeout", timedOut: true }), timeoutMs);
    const send = (message) => {
      proc.stdin.write(JSON.stringify(message) + "\n");
    };
    proc.stdin.on("error", () => {
    });
    proc.on("error", (err) => finish({ kind: "tool-unavailable", detail: errMessage(err) }));
    proc.on(
      "exit",
      (code, signal) => finish({
        kind: "tool-unavailable",
        detail: `MCP server exited before returning a result (code ${code ?? "none"}, signal ${signal ?? "none"})`
      })
    );
    let buffer = "";
    proc.stdout.setEncoding?.("utf8");
    proc.stdout.on("data", (chunk) => {
      buffer += chunk.toString();
      let nl;
      while ((nl = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (line) handleLine(line);
      }
    });
    proc.stdout.on("end", () => {
      finish({ kind: "tool-unavailable", detail: "MCP server closed its output before returning a result" });
    });
    function handleLine(line) {
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        return;
      }
      if (msg.id === 1) {
        if (msg.error) {
          finish({ kind: "tool-unavailable", detail: `initialize failed: ${msg.error.message ?? "unknown error"}` });
          return;
        }
        send({ jsonrpc: "2.0", method: "notifications/initialized" });
        send({
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: { name: TOOL_NAME, arguments: { country, today: runDate } }
        });
      } else if (msg.id === 2) {
        if (msg.error) {
          finish({ kind: "tool-error", text: msg.error.message ?? "unknown error", timedOut: false });
          return;
        }
        const { text, isError } = extractText(msg.result);
        finish(isError ? { kind: "tool-error", text, timedOut: false } : { kind: "ok", text });
      }
    }
    try {
      send({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2024-11-05",
          capabilities: {},
          clientInfo: { name: "pack-watcher", version: "0.1.0" }
        }
      });
    } catch (err) {
      finish({ kind: "tool-unavailable", detail: errMessage(err) });
    }
  });
}
function errMessage(err) {
  return err instanceof Error ? err.message : String(err);
}

// src/parser/outputParser.ts
var PACK_INVALID_PREFIX = "check_deadlines: E-PACK-INVALID";
var HEADER_RE = /^check_deadlines: ([A-Z]+) as of (\d{4}-\d{2}-\d{2})$/;
var SUMMARY_RE = /^Summary: (\d+) of (\d+) sources older than 90 days\.$/;
var READABLE_RE = /^(meta|deadline|step|contact) (.+?): asOf (\d{4}-\d{2}-\d{2}), (\d+) days old, (fresh|STALE)$/;
var UNREADABLE_RE = /^(meta|deadline|step|contact) (.+?): asOf unreadable, STALE$/;
function parseToolOutput(text) {
  if (text.startsWith(PACK_INVALID_PREFIX)) {
    return { kind: "pack-invalid", rawText: text };
  }
  const body = text.endsWith("\n") ? text.slice(0, -1) : text;
  const lines = body.split("\n");
  const header = HEADER_RE.exec(lines[0] ?? "");
  if (!header) {
    return failure("missing or malformed header line", lines[0], 1);
  }
  const country = header[1];
  const asOfDate = header[2];
  const rows = [];
  let summary = null;
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    const lineNumber = i + 1;
    const summaryMatch = SUMMARY_RE.exec(line);
    if (summaryMatch) {
      if (i !== lines.length - 1) {
        return failure("Summary line appears before the last line", line, lineNumber);
      }
      summary = {
        staleCount: Number(summaryMatch[1]),
        totalCount: Number(summaryMatch[2])
      };
      continue;
    }
    const row = parseSourceLine(line);
    if (!row) {
      return failure("line matches no Source_Line form", line, lineNumber);
    }
    rows.push(row);
  }
  if (summary === null) {
    return failure("missing Summary line as the last line");
  }
  if (rows.length !== summary.totalCount) {
    return failure(
      `row count ${rows.length} does not match Summary Y ${summary.totalCount}`
    );
  }
  const staleRows = rows.filter((row) => row.status === "STALE").length;
  if (staleRows !== summary.staleCount) {
    return failure(
      `STALE row count ${staleRows} does not match Summary X ${summary.staleCount}`
    );
  }
  return {
    kind: "parsed",
    country,
    asOfDate,
    rows,
    summary
  };
}
function parseSourceLine(line) {
  const readable = READABLE_RE.exec(line);
  if (readable) {
    return {
      kind: readable[1],
      id: readable[2],
      asOf: readable[3],
      daysOld: Number(readable[4]),
      status: readable[5]
    };
  }
  const unreadable = UNREADABLE_RE.exec(line);
  if (unreadable) {
    return {
      kind: unreadable[1],
      id: unreadable[2],
      asOf: "unreadable",
      daysOld: null,
      status: "STALE"
    };
  }
  return null;
}
function failure(reason, offendingLine, lineNumber) {
  const result = { kind: "parse-failure", reason };
  if (offendingLine !== void 0) result.offendingLine = offendingLine;
  if (lineNumber !== void 0) result.lineNumber = lineNumber;
  return result;
}

// src/report/reportRenderer.ts
var STALENESS_SENTENCE = "Staleness comes from `check_deadlines`, which uses a 90-day threshold fixed in the MCP server. Pack Watcher copies each source's fresh or STALE verdict and does not compute ages or statuses.";
function freshnessStatus(input) {
  switch (input.kind) {
    case "parsed":
      return input.rows.length === 0 ? "failed: no sources found" : "ok";
    case "pack-invalid":
      return "failed: pack invalid";
    case "parse-failure":
      return "failed: malformed output";
    case "tool-unavailable":
      return "failed: tool unavailable";
    case "tool-error":
      return "failed: tool error";
    case "empty-output":
      return "failed: empty output";
    case "checkout-not-configured":
      return "failed: checkout path not configured";
    case "checkout-not-found":
      return "failed: checkout path not found";
    case "permission-denied":
      return "failed: permission denied";
  }
}
function renderFreshnessSection(input) {
  const heading = ["## Freshness", "", STALENESS_SENTENCE];
  if (input.kind === "parsed" && input.rows.length > 0) {
    return [...heading, "", ...successLines(input)].join("\n");
  }
  return [...heading, "", failureText(input)].join("\n");
}
function renderLinksSection(links) {
  const body = links.status === "ok" ? renderCompletedLinks(links) : renderFailedLinks(links);
  return `## Links

${body}`;
}
var NO_URL_LIST_SENTENCE = "No URL list was used because the Pack_File could not be read.";
function renderCompletedLinks(links) {
  const { counts } = links;
  const summary = `Links: ${counts.OK} OK, ${counts.REDIRECT} REDIRECT, ${counts.BROKEN} BROKEN, ${counts.UNREACHABLE} UNREACHABLE, ${counts.NOT_FETCHED} NOT FETCHED, ${links.noOfficialPageIds.length} no official page.`;
  const noOfficial = links.noOfficialPageIds.length === 0 ? "None." : links.noOfficialPageIds.map((id) => `- ${codeSpan(displayText(id))}`).join("\n");
  return [
    summary,
    "",
    "Pack_Watcher sent one read-only GET request per Unique_URL and did not follow redirects.",
    "",
    "A REDIRECT target is shown in the Location column and was not requested. The maintainer should update the pack URL for each REDIRECT row.",
    "",
    "| URL | HTTP status | result | Location | used by |",
    "| --- | --- | --- | --- | --- |",
    ...links.rows.map(linkTableRow),
    "",
    "### No official page",
    "",
    noOfficial
  ].join("\n");
}
function linkTableRow(row) {
  const url = escapeCell(codeSpan(displayText(row.url)));
  const usedBy = escapeCell(row.usedBy.map((id) => codeSpan(displayText(id))).join(", "));
  return `| ${url} | ${row.httpStatus} | ${row.result} | ${row.locationDisplay} | ${usedBy} |`;
}
function renderFailedLinks(links) {
  return [`Links_Status: ${links.status}`, "", failureMessage(links)].join("\n");
}
function failureMessage(links) {
  const { status, detail } = links;
  const withDetail = (lead, rest = []) => [lead, ...detail === void 0 ? [] : ["", fence(detail)], ...rest].join("\n");
  switch (status) {
    case "failed: pack file not found":
      return withDetail("The Pack_File was not found. Expected location:", ["", NO_URL_LIST_SENTENCE]);
    case "failed: pack file unreadable":
      return withDetail("The Pack_File exists but could not be read. Operating system error:", ["", NO_URL_LIST_SENTENCE]);
    case "failed: pack file not readable by the sandbox":
      return withDetail("The Crew sandbox denied reading the Pack_File. Expected path and denial message:", ["", NO_URL_LIST_SENTENCE]);
    case "failed: pack file invalid JSON":
      return withDetail("The Pack_File is not valid JSON. Parser error:", ["", NO_URL_LIST_SENTENCE]);
    case "failed: no sources found":
      return withDetail("The Pack_File is valid JSON but has no source with a url and no source with the status needs-official-url.", ["", NO_URL_LIST_SENTENCE]);
    case "failed: pack file path not allowed":
      return withDetail(
        "The packFile setting must be a relative path inside the checkout, with no drive letter, leading separator or `..` segment. The Link_Check was skipped. Value found:"
      );
    case "failed: checkout path not configured":
      return "The setting clawbackHourPath is not set. Set it to the local clawback-hour checkout. The Link_Check was skipped.";
    case "failed: checkout path not found":
      return withDetail("The setting clawbackHourPath does not point to an existing directory. The Link_Check was skipped. Configured path:");
    case "failed: permission denied":
      return withDetail("An action was outside the app's permissions and was aborted. The Link_Check was stopped. Details:");
    default:
      if (status.startsWith("skipped: ")) {
        return withDetail(`The Link_Check was skipped: ${status.slice("skipped: ".length)}.`);
      }
      return withDetail("The Link_Check failed.");
  }
}
function displayText(text) {
  return text.replace(/[\u0000-\u001f\u007f-\u009f]/gu, "?");
}
function inlineText(text) {
  return text.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/gu, " ").replace(/[\\`*_{}\[\]<>()#+!|~&-]/g, "\\$&");
}
function renderReport(input) {
  return [
    `# Pack Watcher report: ${input.runDate}`,
    `Generated: ${input.generatedAt}`,
    ...input.reportPath === void 0 ? [] : [`Report: ${input.reportPath}`],
    `Freshness_Status: ${freshnessStatus(input.freshness)}`,
    `Links_Status: ${input.links.status}`,
    renderFreshnessSection(input.freshness),
    renderLinksSection(input.links)
  ].join("\n\n") + "\n";
}
function successLines(parsed) {
  const rows = parsed.rows.map(tableRow);
  return [
    `The tool reported data as of ${parsed.asOfDate} for country ${parsed.country}.`,
    "",
    `Summary: ${parsed.summary.staleCount} of ${parsed.summary.totalCount} sources are STALE.`,
    "",
    "| kind | id | asOf | days old | status |",
    "| --- | --- | --- | --- | --- |",
    ...rows
  ];
}
function tableRow(row) {
  const daysOld = row.daysOld === null ? "n/a" : String(row.daysOld);
  return `| ${row.kind} | ${escapeCell(row.id)} | ${row.asOf} | ${daysOld} | ${row.status} |`;
}
function failureText(input) {
  switch (input.kind) {
    case "parsed":
      return "check_deadlines returned no source lines, so there is nothing to report.";
    case "pack-invalid":
      return [
        "check_deadlines reported that the India pack is invalid. The full error text is:",
        "",
        fence(input.rawText)
      ].join("\n");
    case "parse-failure": {
      const lines = [`The tool output did not match the expected format: ${inlineText(input.reason)}`];
      if (input.offendingLine !== void 0) {
        const where = input.lineNumber !== void 0 ? ` (line ${input.lineNumber})` : "";
        lines.push("", `First offending line${where}:`, "", fence(input.offendingLine));
      }
      return lines.join("\n");
    }
    case "tool-unavailable":
      return "The check_deadlines tool could not be started, or its MCP server exited before it returned a result. No freshness rows are available for this run.";
    case "tool-error":
      return ["check_deadlines returned an error. Its message is:", "", fence(input.message)].join("\n");
    case "empty-output":
      return "check_deadlines returned no text, so no freshness rows are available.";
    case "checkout-not-configured": {
      if (input.configFile === void 0) {
        return "The setting clawbackHourPath is not set. Set it to the local clawback-hour checkout. The check_deadlines call and the link check were skipped.";
      }
      const problem = input.problem === void 0 ? "" : ` The config file ${codeSpan(displayText(input.configFile))} was found but not used: ${inlineText(input.problem)}.`;
      return `The clawback-hour checkout path is not configured. Set the environment variable CLAWBACK_HOUR_PATH, or set the Crew app config key clawbackHourPath, or create the config file ${codeSpan(displayText(input.configFile))} containing {"clawbackHourPath": "<path>"}.${problem} The check_deadlines call and the link check were skipped.`;
    }
    case "checkout-not-found":
      return `The setting clawbackHourPath points to ${codeSpan(displayText(input.path))}, which does not exist or is not a directory. The check_deadlines call and the link check were skipped.`;
    case "permission-denied":
      return ["An action was outside the app's permissions and was aborted. Details:", "", fence(input.message)].join("\n");
  }
}
function fence(text) {
  const marker = "`".repeat(Math.max(3, longestBacktickRun(text) + 1));
  return `${marker}
${text}
${marker}`;
}
function codeSpan(text) {
  const marker = "`".repeat(longestBacktickRun(text) + 1);
  const padded = /^`|`$/.test(text) ? ` ${text} ` : text;
  return `${marker}${padded}${marker}`;
}
function longestBacktickRun(text) {
  let longest = 0;
  for (const run of text.match(/`+/g) ?? []) {
    longest = Math.max(longest, run.length);
  }
  return longest;
}
function escapeCell(text) {
  return text.replace(/\|/g, "\\|");
}

// scripts/run.ts
var PermissionDeniedError = class extends Error {
  constructor(message) {
    super(message);
    this.name = "PermissionDeniedError";
  }
};
var ALERT_PREFIX = "[alert] ";
var ALERT_NOT_WRITTEN = `${ALERT_PREFIX}run failed: report not written`;
var ALERT_SKIPPED = `${ALERT_PREFIX}run skipped: a previous run is still in progress`;
function quietGatewayLog(line) {
  if (line.startsWith("[gateway] app secret not found")) return;
  console.log(line);
}
var inProgress = false;
var processLock = {
  tryAcquire() {
    if (inProgress) return false;
    inProgress = true;
    return true;
  },
  release() {
    inProgress = false;
  }
};
function localRunDate(date) {
  const y = String(date.getFullYear()).padStart(4, "0");
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}
async function defaultIsDirectory(p) {
  try {
    return (await fs4.stat(p)).isDirectory();
  } catch {
    return false;
  }
}
function errorMessage(e) {
  return e instanceof Error ? e.message : String(e);
}
async function safely(call) {
  try {
    await call();
  } catch {
  }
}
function emptyLinks(status, detail, noOfficialPageIds = []) {
  return {
    status,
    ...detail === void 0 ? {} : { detail },
    rows: [],
    noOfficialPageIds,
    counts: { OK: 0, REDIRECT: 0, BROKEN: 0, UNREACHABLE: 0, NOT_FETCHED: 0 }
  };
}
async function runFreshness(checkoutPath, runDate, callTool, country) {
  let result;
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
async function runLinks(checkoutPath, readPack, http, packFile) {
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
function isFailed(status) {
  return status.startsWith("failed:");
}
async function runOnce(deps) {
  const now = deps.now ?? (() => /* @__PURE__ */ new Date());
  const startedAt = now();
  const runDate = localRunDate(startedAt);
  const lock = deps.lock ?? processLock;
  if (!lock.tryAcquire()) {
    await safely(
      () => deps.crew.skipped(runDate, "Skipped: a previous run is still in progress.")
    );
    return { outcome: "skipped", runDate, alertLine: ALERT_SKIPPED };
  }
  try {
    await safely(() => deps.crew.running(runDate));
    const isDirectory = deps.isDirectory ?? defaultIsDirectory;
    const callTool = deps.callTool ?? ((checkoutPath2, date, country2) => callCheckDeadlines({ checkoutPath: checkoutPath2, runDate: date, country: country2 }));
    const readPack = deps.readPack ?? ((checkoutPath2, packFile2) => readPackSources(checkoutPath2, void 0, packFile2));
    const packFile = deps.packFile ?? DEFAULT_PACK_FILE;
    const country = deps.country ?? "IN";
    const http = deps.http ?? realHttpLayer();
    const write = deps.write ?? writeReport;
    let freshness;
    let links;
    const checkoutPath = deps.checkoutPath;
    if (checkoutPath === void 0 || checkoutPath.trim() === "") {
      const cfg = deps.checkoutConfig;
      freshness = {
        kind: "checkout-not-configured",
        ...cfg === void 0 ? {} : { configFile: cfg.configFile },
        ...cfg?.problem === void 0 ? {} : { problem: cfg.problem }
      };
      links = emptyLinks(
        "failed: checkout path not configured",
        cfg === void 0 ? void 0 : `Set ${CHECKOUT_ENV_VAR}, or the Crew app config key clawbackHourPath, or create ${cfg.configFile}${cfg.problem === void 0 ? "" : ` (${cfg.problem})`}`
      );
    } else if (!await isDirectory(checkoutPath)) {
      freshness = { kind: "checkout-not-found", path: checkoutPath };
      links = emptyLinks("failed: checkout path not found", checkoutPath);
    } else {
      [freshness, links] = await Promise.all([
        runFreshness(checkoutPath, runDate, callTool, country),
        runLinks(checkoutPath, readPack, http, packFile)
      ]);
    }
    const freshnessStatusText = freshnessStatus(freshness);
    const generatedAt = now().toISOString();
    const content = (fileName) => renderReport({ runDate, generatedAt, freshness, links, reportPath: displayReportPath(fileName) });
    let written;
    try {
      written = await write(reportDirectory(deps.homeDir ?? os4.homedir()), runDate, content);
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
        links
      });
      alertLine = text === void 0 ? `${ALERT_PREFIX}all clear: ${written.fileName}` : `${ALERT_PREFIX}${text}`;
      if (text !== void 0 && deps.notify !== void 0) {
        const send = deps.notify;
        await safely(async () => {
          await send(text);
        });
      }
    }
    if (isFailed(freshnessStatusText) || isFailed(links.status)) {
      await safely(
        () => deps.crew.failed(
          runDate,
          `Freshness_Status: ${freshnessStatusText}; Links_Status: ${links.status}. Report: ${written.fileName}`
        )
      );
      return { outcome: "failed", ...base, alertLine, reportFileName: written.fileName };
    }
    await safely(() => deps.crew.finished(runDate, written.fileName));
    return { outcome: "finished", ...base, alertLine, reportFileName: written.fileName };
  } finally {
    lock.release();
  }
}
var consoleReporter = {
  running: (d) => void console.log(`[crew] running ${d}`),
  finished: (d, f) => void console.log(`[crew] finished ${d} ${f}`),
  failed: (d, m) => void console.error(`[crew] failed ${d}: ${m}`),
  skipped: (d, m) => void console.log(`[crew] skipped ${d}: ${m}`)
};
var here = fileURLToPath(import.meta.url);
if (process.argv[1] !== void 0 && path5.resolve(process.argv[1]) === here) {
  const gateway = new GatewayClient({ log: quietGatewayLog });
  const crewConfig = await gateway.getAppConfig();
  const appConfig = crewConfig === "unavailable" ? {} : crewConfig;
  const resolved = await resolveCheckoutPath(
    appConfig.clawbackHourPath === void 0 ? {} : { crewConfigPath: appConfig.clawbackHourPath }
  );
  let result;
  try {
    result = await runOnce({
      checkoutPath: resolved.configured ? resolved.path : void 0,
      ...resolved.configured ? {} : {
        checkoutConfig: {
          configFile: resolved.configFile,
          ...resolved.problem === void 0 ? {} : { problem: resolved.problem }
        }
      },
      ...appConfig.packFile === void 0 || appConfig.packFile.trim() === "" ? {} : { packFile: appConfig.packFile },
      ...appConfig.country === void 0 || appConfig.country.trim() === "" ? {} : { country: appConfig.country.trim() },
      notify: (text) => gateway.sendNotification(text),
      crew: consoleReporter
    });
  } catch {
    result = void 0;
  }
  console.log(result === void 0 ? ALERT_NOT_WRITTEN : result.alertLine);
  process.exitCode = result !== void 0 && (result.outcome === "finished" || result.outcome === "skipped") ? 0 : 1;
}
export {
  ALERT_NOT_WRITTEN,
  ALERT_PREFIX,
  ALERT_SKIPPED,
  PermissionDeniedError,
  localRunDate,
  processLock,
  quietGatewayLog,
  runOnce
};
