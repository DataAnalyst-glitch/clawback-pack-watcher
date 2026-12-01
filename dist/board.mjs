import { createRequire as __pwCreateRequire } from "node:module"; const require = __pwCreateRequire(import.meta.url);

// src/board/boardServer.ts
import http from "node:http";

// src/board/proxyAuth.ts
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
var MAX_CLOCK_SKEW_SECONDS = 60;
var DEFAULT_REPLAY_CAPACITY = 65536;
var NONCE_PATTERN = /^[0-9a-f]{32}$/;
var V2_PATTERN = /^(\d{1,12}):([0-9a-fA-F]{64})$/;
var UNAUTHORIZED_BODY = JSON.stringify({ error: "unauthorized" });
function sha256Hex(body) {
  return createHash("sha256").update(body).digest("hex");
}
function signV2(secret, timestamp, nonce, method, target, body = "") {
  const message = `v2:${timestamp}:${nonce}:${method}:${target}:${sha256Hex(body)}`;
  return `${timestamp}:${createHmac("sha256", secret).update(message).digest("hex")}`;
}
function singleHeader(headers, name) {
  const value = headers[name];
  if (value === void 0) return void 0;
  if (typeof value !== "string") return null;
  return value;
}
function createProxyVerifier(options) {
  const secret = options.secret;
  const now = options.now ?? Date.now;
  const capacity = options.replayCapacity ?? DEFAULT_REPLAY_CAPACITY;
  const seen = /* @__PURE__ */ new Set();
  const secretMissing = secret === void 0 || secret === "";
  return {
    secretMissing,
    verify(input) {
      if (secret === void 0 || secret === "") return { ok: false, reason: "secret-missing" };
      const nonce = singleHeader(input.headers, "x-kirocrew-proxy-nonce");
      const v2 = singleHeader(input.headers, "x-kirocrew-proxy-v2");
      if (nonce === void 0 || v2 === void 0) return { ok: false, reason: "missing-header" };
      if (nonce === null || v2 === null) return { ok: false, reason: "malformed-header" };
      if (!NONCE_PATTERN.test(nonce)) return { ok: false, reason: "malformed-header" };
      const parts = V2_PATTERN.exec(v2);
      if (parts === null) return { ok: false, reason: "malformed-header" };
      const timestamp = parts[1];
      const provided = Buffer.from(parts[2], "hex");
      if (Math.abs(now() / 1e3 - Number(timestamp)) > MAX_CLOCK_SKEW_SECONDS) {
        return { ok: false, reason: "stale-timestamp" };
      }
      const expected = Buffer.from(
        signV2(secret, timestamp, nonce, input.method, input.target, input.body).split(":")[1],
        "hex"
      );
      if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
        return { ok: false, reason: "bad-signature" };
      }
      if (seen.has(nonce)) return { ok: false, reason: "replayed-nonce" };
      if (seen.size >= capacity) return { ok: false, reason: "cache-full" };
      seen.add(nonce);
      return { ok: true };
    }
  };
}

// src/board/reportHistory.ts
import { readdir as readdir2, readFile as readFile2, stat as stat2 } from "node:fs/promises";
import os2 from "node:os";
import path2 from "node:path";

// src/board/reportLocator.ts
import { readdir, readFile, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
var REPORT_NAME = /^(\d{4}-\d{2}-\d{2})-pack-watch(?:-(\d+))?\.md$/;
var MAX_REPORT_BYTES = 1048576;
function parseReportName(name) {
  const match = REPORT_NAME.exec(name);
  if (match === null) return null;
  const suffix = match[2];
  return { runDate: match[1], suffix: suffix === void 0 ? null : normalizeDigits(suffix) };
}
function normalizeDigits(digits) {
  const stripped = digits.replace(/^0+/, "");
  return stripped === "" ? "0" : stripped;
}
function compareSuffix(a, b) {
  if (a === b) return 0;
  if (a === null) return -1;
  if (b === null) return 1;
  if (a.length !== b.length) return a.length < b.length ? -1 : 1;
  return a < b ? -1 : 1;
}
function compareCandidates(a, b) {
  if (a.key.runDate !== b.key.runDate) return a.key.runDate < b.key.runDate ? -1 : 1;
  const bySuffix = compareSuffix(a.key.suffix, b.key.suffix);
  if (bySuffix !== 0) return bySuffix;
  if (a.name === b.name) return 0;
  return a.name < b.name ? -1 : 1;
}
function selectLatestReport(entries) {
  let best = null;
  for (const entry of entries) {
    if (!entry.isFile) continue;
    const key = parseReportName(entry.name);
    if (key === null) continue;
    const candidate = { key, name: entry.name };
    if (best === null || compareCandidates(candidate, best) > 0) best = candidate;
  }
  return best === null ? null : best.name;
}
function selectReportNames(entries, limit) {
  const candidates = [];
  for (const entry of entries) {
    if (!entry.isFile) continue;
    const key = parseReportName(entry.name);
    if (key !== null) candidates.push({ key, name: entry.name });
  }
  candidates.sort((a, b) => compareCandidates(b, a));
  return candidates.slice(0, Math.max(0, limit)).map((c) => c.name);
}
function reportDirectoryFor(home) {
  return path.join(home, ".kiro", "crew", "pack-watcher", "reports");
}
function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}
function errorCode(error) {
  return typeof error === "object" && error !== null && "code" in error ? String(error.code) : void 0;
}
async function locateLatestReport(home = os.homedir(), ops = { readdir, stat, readFile }) {
  const reportDirectory = reportDirectoryFor(home);
  let entries;
  try {
    const dirents = await ops.readdir(reportDirectory, { withFileTypes: true });
    entries = dirents.map((d) => ({ name: d.name, isFile: d.isFile() }));
  } catch (error) {
    const code = errorCode(error);
    if (code === "ENOENT" || code === "ENOTDIR") return { kind: "no-report" };
    return { kind: "list-error", reportDirectory, message: errorMessage(error) };
  }
  const fileName = selectLatestReport(entries);
  if (fileName === null) return { kind: "no-report" };
  const filePath = path.join(reportDirectory, fileName);
  try {
    const info = await ops.stat(filePath);
    if (info.size > MAX_REPORT_BYTES) return { kind: "too-large", fileName };
    const text = await ops.readFile(filePath, "utf8");
    return { kind: "found", fileName, text };
  } catch (error) {
    return { kind: "read-error", fileName, message: errorMessage(error) };
  }
}

// src/board/reportParser.ts
var FRESHNESS_LABELS = /* @__PURE__ */ new Set(["fresh", "STALE"]);
var LINK_LABELS = /* @__PURE__ */ new Set(["OK", "REDIRECT", "BROKEN", "UNREACHABLE", "NOT FETCHED"]);
var FRESHNESS_HEADER = "| kind | id | asOf | days old | status |";
var LINKS_HEADER = "| URL | HTTP status | result | Location | used by |";
var SEPARATOR_5 = "| --- | --- | --- | --- | --- |";
var HEADING = /^# Pack Watcher report: (\d{4}-\d{2}-\d{2})$/;
var AS_OF = /^The tool reported data as of (\d{4}-\d{2}-\d{2}) for country (.*)\.$/;
var SUMMARY = /^Summary: (\d+) of (\d+) sources are STALE\.$/;
var LINKS_SUMMARY = /^Links: (\d+) OK, (\d+) REDIRECT, (\d+) BROKEN, (\d+) UNREACHABLE, (\d+) NOT FETCHED, (\d+) no official page\.$/;
var FENCE_LINE = /^`{3,}$/;
var ParseAbort = class extends Error {
  constructor(failure) {
    super(failure.reason);
    this.failure = failure;
  }
  failure;
};
function fail(reason, lineNumber, line) {
  throw new ParseAbort({
    kind: "parse-failure",
    reason: `${reason} (line ${lineNumber}: ${line})`,
    offendingLine: line
  });
}
function splitRow(line) {
  if (!line.startsWith("|")) return null;
  const cells = [];
  let current = "";
  for (let i = 1; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === "\\" && line[i + 1] === "|") {
      current += "|";
      i += 1;
    } else if (ch === "|") {
      cells.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  if (current !== "") return null;
  return cells.map((cell) => {
    let out = cell;
    if (out.startsWith(" ")) out = out.slice(1);
    if (out.endsWith(" ")) out = out.slice(0, -1);
    return out;
  });
}
function readCodeSpan(text, start) {
  let marker = 0;
  while (text[start + marker] === "`") marker += 1;
  if (marker === 0) return null;
  let i = start + marker;
  while (i < text.length) {
    if (text[i] !== "`") {
      i += 1;
      continue;
    }
    let run = 0;
    while (text[i + run] === "`") run += 1;
    if (run === marker) {
      let body = text.slice(start + marker, i);
      if (body.length >= 2 && body.startsWith(" ") && body.endsWith(" ")) {
        const inner = body.slice(1, -1);
        if (inner.startsWith("`") || inner.endsWith("`")) body = inner;
      }
      return { value: body, end: i + run };
    }
    i += run;
  }
  return null;
}
function stripCodeSpan(cell) {
  const span = readCodeSpan(cell, 0);
  return span !== null && span.end === cell.length ? span.value : cell;
}
function readCodeSpanList(cell) {
  const values = [];
  let pos = 0;
  while (pos < cell.length) {
    const span = readCodeSpan(cell, pos);
    if (span === null) {
      values.push(cell.slice(pos));
      break;
    }
    values.push(span.value);
    pos = span.end;
    if (cell.startsWith(", ", pos)) pos += 2;
  }
  return values;
}
function sectionMessage(lines) {
  const kept = [];
  let marker = null;
  for (const line of lines) {
    if (marker === null) {
      if (FENCE_LINE.test(line)) {
        marker = line;
        continue;
      }
    } else if (line === marker) {
      marker = null;
      continue;
    }
    kept.push(line);
  }
  let from = 0;
  let to = kept.length;
  while (from < to && kept[from] === "") from += 1;
  while (to > from && kept[to - 1] === "") to -= 1;
  return kept.slice(from, to).join("\n");
}
function findOutsideFence(lines, from, target) {
  let marker = null;
  for (let i = from; i < lines.length; i += 1) {
    const line = lines[i];
    if (marker === null) {
      if (line === target) return i;
      if (FENCE_LINE.test(line)) marker = line;
    } else if (line === marker) {
      marker = null;
    }
  }
  return -1;
}
function parseFreshnessOk(lines, firstLine) {
  let i = 0;
  const skipBlank = () => {
    while (i < lines.length && lines[i] === "") i += 1;
  };
  const at = (index) => firstLine + index;
  skipBlank();
  if ((lines[i] ?? "").startsWith("Staleness comes from")) {
    i += 1;
    skipBlank();
  }
  const asOfLine = lines[i] ?? "";
  const asOf = AS_OF.exec(asOfLine);
  if (asOf === null) fail("Missing or malformed data date line in Freshness section", at(i), asOfLine);
  i += 1;
  skipBlank();
  const summaryLine = lines[i] ?? "";
  const summaryLineNumber = at(i);
  const summary = SUMMARY.exec(summaryLine);
  if (summary === null) fail("Missing or malformed Summary line in Freshness section", summaryLineNumber, summaryLine);
  i += 1;
  skipBlank();
  const headerLine = lines[i] ?? "";
  if (headerLine !== FRESHNESS_HEADER) fail("Missing Freshness table header", at(i), headerLine);
  i += 1;
  const separatorLine = lines[i] ?? "";
  if (separatorLine !== SEPARATOR_5) fail("Missing Freshness table separator", at(i), separatorLine);
  i += 1;
  const rows = [];
  for (; i < lines.length; i += 1) {
    const line = lines[i];
    if (line === "") continue;
    const cells = splitRow(line);
    if (cells === null) fail("Not a Freshness table row", at(i), line);
    if (cells.length !== 5) fail("Wrong number of cells in Freshness table row", at(i), line);
    const [kind, id, asOfCell, daysCell, status] = cells;
    if (!FRESHNESS_LABELS.has(status)) fail("Unknown status label in Freshness table row", at(i), line);
    let daysOld;
    if (daysCell === "n/a") daysOld = null;
    else if (/^-?\d+$/.test(daysCell)) daysOld = Number(daysCell);
    else fail("Malformed days old value in Freshness table row", at(i), line);
    rows.push({ kind, id, asOf: asOfCell, daysOld, status });
  }
  const declaredStale = Number(summary[1]);
  const declaredTotal = Number(summary[2]);
  const actualStale = rows.filter((row) => row.status === "STALE").length;
  if (rows.length !== declaredTotal) {
    fail(
      `Freshness summary says ${declaredTotal} sources but the table has ${rows.length} rows`,
      summaryLineNumber,
      summaryLine
    );
  }
  if (actualStale !== declaredStale) {
    fail(
      `Freshness summary says ${declaredStale} STALE but the table has ${actualStale} STALE rows`,
      summaryLineNumber,
      summaryLine
    );
  }
  return {
    status: "ok",
    asOfDate: asOf[1],
    country: asOf[2],
    staleCount: declaredStale,
    totalCount: declaredTotal,
    rows
  };
}
function parseLinksOk(lines, firstLine) {
  const at = (index) => firstLine + index;
  let i = 0;
  while (i < lines.length && lines[i] === "") i += 1;
  const summaryLine = lines[i] ?? "";
  const summary = LINKS_SUMMARY.exec(summaryLine);
  if (summary === null) fail("Missing or malformed Links summary line", at(i), summaryLine);
  while (i < lines.length && lines[i] !== LINKS_HEADER) i += 1;
  if (i >= lines.length) fail("Missing Links table header", at(lines.length - 1), lines[lines.length - 1] ?? "");
  i += 1;
  const separatorLine = lines[i] ?? "";
  if (separatorLine !== SEPARATOR_5) fail("Missing Links table separator", at(i), separatorLine);
  i += 1;
  const rows = [];
  for (; i < lines.length && lines[i].startsWith("|"); i += 1) {
    const line = lines[i];
    const cells = splitRow(line);
    if (cells === null) fail("Not a Links table row", at(i), line);
    if (cells.length !== 5) fail("Wrong number of cells in Links table row", at(i), line);
    const [urlCell, httpStatus, result2, locationCell, usedByCell] = cells;
    if (!LINK_LABELS.has(result2)) fail("Unknown result label in Links table row", at(i), line);
    rows.push({
      url: stripCodeSpan(urlCell),
      httpStatus,
      result: result2,
      locationDisplay: locationCell === "-" && result2 !== "REDIRECT" ? null : stripCodeSpan(locationCell),
      usedBy: readCodeSpanList(usedByCell)
    });
  }
  while (i < lines.length && lines[i] !== "### No official page") i += 1;
  if (i >= lines.length) fail("Missing No official page heading", at(lines.length - 1), lines[lines.length - 1] ?? "");
  i += 1;
  const noOfficialPageIds = [];
  for (; i < lines.length; i += 1) {
    const line = lines[i];
    if (line === "" || line === "None.") continue;
    if (!line.startsWith("- ")) fail("Malformed No official page entry", at(i), line);
    const span = readCodeSpan(line, 2);
    noOfficialPageIds.push(span !== null && span.end === line.length ? span.value : line.slice(2));
  }
  return {
    status: "ok",
    counts: {
      OK: Number(summary[1]),
      REDIRECT: Number(summary[2]),
      BROKEN: Number(summary[3]),
      UNREACHABLE: Number(summary[4]),
      NOT_FETCHED: Number(summary[5]),
      noOfficialPage: Number(summary[6])
    },
    rows,
    noOfficialPageIds
  };
}
function parseReport(text) {
  try {
    return parseOrThrow(text);
  } catch (error) {
    if (error instanceof ParseAbort) return error.failure;
    throw error;
  }
}
function parseOrThrow(text) {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const line = (index) => lines[index] ?? "";
  const skipBlank = (index) => {
    let i2 = index;
    while (i2 < lines.length && lines[i2] === "") i2 += 1;
    return i2;
  };
  const headingIndex = skipBlank(0);
  const heading = HEADING.exec(line(headingIndex));
  if (heading === null) fail("Missing report heading", headingIndex + 1, line(headingIndex));
  let i = skipBlank(headingIndex + 1);
  const generated = /^Generated: (.*)$/.exec(line(i));
  if (generated === null) fail("Missing Generated line", i + 1, line(i));
  i = skipBlank(i + 1);
  if (line(i).startsWith("Report: ")) i = skipBlank(i + 1);
  const freshnessStatusMatch = /^Freshness_Status: (.*)$/.exec(line(i));
  if (freshnessStatusMatch === null) fail("Missing Freshness_Status line", i + 1, line(i));
  const freshnessStatus = freshnessStatusMatch[1];
  if (freshnessStatus !== "ok" && !freshnessStatus.startsWith("failed: ")) {
    fail("Unknown Freshness_Status value", i + 1, line(i));
  }
  i = skipBlank(i + 1);
  const linksStatusMatch = /^Links_Status: (.*)$/.exec(line(i));
  if (linksStatusMatch === null) fail("Missing Links_Status line", i + 1, line(i));
  const linksStatus = linksStatusMatch[1];
  if (linksStatus !== "ok" && !linksStatus.startsWith("failed: ") && !linksStatus.startsWith("skipped: ")) {
    fail("Unknown Links_Status value", i + 1, line(i));
  }
  i = skipBlank(i + 1);
  if (line(i) !== "## Freshness") fail("Missing Freshness heading", i + 1, line(i));
  const freshnessStart = i + 1;
  const linksHeading = findOutsideFence(lines, freshnessStart, "## Links");
  if (linksHeading === -1) fail("Missing Links heading", lines.length, line(lines.length - 1));
  const freshnessLines = lines.slice(freshnessStart, linksHeading);
  const linksLines = lines.slice(linksHeading + 1);
  let freshness;
  if (freshnessStatus === "ok") {
    freshness = parseFreshnessOk(freshnessLines, freshnessStart + 1);
  } else {
    const body = freshnessLines[skipBlankIn(freshnessLines)]?.startsWith("Staleness comes from") ? freshnessLines.slice(skipBlankIn(freshnessLines) + 1) : freshnessLines;
    freshness = { status: freshnessStatus, message: sectionMessage(body) };
  }
  let links;
  if (linksStatus === "ok") {
    links = parseLinksOk(linksLines, linksHeading + 2);
  } else {
    const first = skipBlankIn(linksLines);
    const body = (linksLines[first] ?? "").startsWith("Links_Status:") ? linksLines.slice(first + 1) : linksLines;
    links = { status: linksStatus, message: sectionMessage(body) };
  }
  return {
    kind: "ok",
    runDate: heading[1],
    generatedAt: generated[1],
    freshness,
    links
  };
}
function skipBlankIn(lines) {
  let i = 0;
  while (i < lines.length && lines[i] === "") i += 1;
  return i;
}

// src/board/reportHistory.ts
var HISTORY_LIMIT = 12;
function errorMessage2(error) {
  return error instanceof Error ? error.message : String(error);
}
function errorCode2(error) {
  return typeof error === "object" && error !== null && "code" in error ? String(error.code) : void 0;
}
function unreadable(fileName, note) {
  return { fileName, runDate: parseReportName(fileName)?.runDate ?? "unknown", state: "unreadable", staleCount: null, counts: null, note };
}
function summariseReport(fileName, text) {
  const parsed = parseReport(text);
  if (parsed.kind === "parse-failure") return unreadable(fileName, parsed.reason);
  const { freshness, links } = parsed;
  const staleCount = freshness.status === "ok" && "rows" in freshness ? freshness.staleCount : null;
  const counts = links.status === "ok" && "rows" in links ? { OK: links.counts.OK, REDIRECT: links.counts.REDIRECT, BROKEN: links.counts.BROKEN, UNREACHABLE: links.counts.UNREACHABLE } : null;
  return { fileName, runDate: parsed.runDate, state: "ok", staleCount, counts };
}
async function loadHistory(home = os2.homedir(), ops = { readdir: readdir2, stat: stat2, readFile: readFile2 }, limit = HISTORY_LIMIT) {
  const reportDirectory = reportDirectoryFor(home);
  let entries;
  try {
    const dirents = await ops.readdir(reportDirectory, { withFileTypes: true });
    entries = dirents.map((d) => ({ name: d.name, isFile: d.isFile() }));
  } catch (error) {
    const code = errorCode2(error);
    if (code === "ENOENT" || code === "ENOTDIR") return { state: "ok", reports: [] };
    return { state: "error", message: errorMessage2(error) };
  }
  const reports = [];
  for (const fileName of selectReportNames(entries, limit)) {
    const filePath = path2.join(reportDirectory, fileName);
    try {
      const info = await ops.stat(filePath);
      if (info.size > MAX_REPORT_BYTES) {
        reports.push(unreadable(fileName, "report file too large"));
        continue;
      }
      reports.push(summariseReport(fileName, await ops.readFile(filePath, "utf8")));
    } catch (error) {
      reports.push(unreadable(fileName, errorMessage2(error)));
    }
  }
  return { state: "ok", reports };
}

// src/board/boardServer.ts
var MAX_BODY_BYTES = 1048576;
var JSON_TYPE = "application/json; charset=utf-8";
var TEXT_TYPE = "text/plain; charset=utf-8";
function jsonReply(status, value, extra) {
  return { status, contentType: JSON_TYPE, body: JSON.stringify(value), ...extra === void 0 ? {} : { extra } };
}
function send(req, res, reply) {
  if (res.headersSent) {
    res.end();
    return;
  }
  const body = Buffer.from(reply.body, "utf8");
  res.writeHead(reply.status, {
    "Content-Type": reply.contentType,
    "Content-Length": String(body.length),
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...reply.extra
  });
  if (req.method === "HEAD") res.end();
  else res.end(body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let tooLarge = false;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) tooLarge = true;
      else chunks.push(chunk);
    });
    req.on("end", () => resolve(tooLarge ? null : Buffer.concat(chunks)));
    req.on("error", reject);
  });
}
function boardDataFor(located) {
  switch (located.kind) {
    case "no-report":
      return { state: "no-report" };
    case "list-error":
      return { state: "error", reportDirectory: located.reportDirectory, message: located.message };
    case "too-large":
      return { state: "error", fileName: located.fileName, message: "report file too large" };
    case "read-error":
      return { state: "error", fileName: located.fileName, message: located.message };
    case "found": {
      const parsed = parseReport(located.text);
      if (parsed.kind === "parse-failure") {
        return { state: "error", fileName: located.fileName, message: parsed.reason };
      }
      return {
        state: "ok",
        fileName: located.fileName,
        runDate: parsed.runDate,
        generatedAt: parsed.generatedAt,
        freshness: parsed.freshness,
        links: parsed.links
      };
    }
  }
}
function createBoardServer(options) {
  const verifier = createProxyVerifier({
    secret: options.secret,
    ...options.now === void 0 ? {} : { now: options.now },
    ...options.replayCapacity === void 0 ? {} : { replayCapacity: options.replayCapacity }
  });
  if (verifier.secretMissing) {
    const line = "board: KIROCREW_PROXY_SECRET is missing or empty; every request except /health will be answered 401";
    if (options.warn !== void 0) options.warn(line);
    else process.stderr.write(`${line}
`);
  }
  const locate = options.locate ?? locateLatestReport;
  const handle = async (req, res) => {
    const method = req.method ?? "";
    const target = req.url ?? "";
    const queryAt = target.indexOf("?");
    const pathname = queryAt === -1 ? target : target.slice(0, queryAt);
    if (pathname === "/health" && (method === "GET" || method === "HEAD")) {
      req.resume();
      send(req, res, jsonReply(200, { status: "ok" }));
      return;
    }
    const body = await readBody(req);
    const verdict = body === null ? { ok: false } : verifier.verify({ method, target, body, headers: req.headers });
    if (!verdict.ok) {
      send(req, res, { status: 401, contentType: JSON_TYPE, body: UNAUTHORIZED_BODY });
      return;
    }
    if (method !== "GET" && method !== "HEAD") {
      send(req, res, jsonReply(405, { error: "method not allowed" }, { Allow: "GET, HEAD" }));
      return;
    }
    if (pathname === "/api/board") {
      const located = await locate(options.home);
      send(req, res, jsonReply(200, boardDataFor(located)));
      return;
    }
    if (pathname === "/api/board/report") {
      const located = await locate(options.home);
      if (located.kind === "found") {
        send(req, res, { status: 200, contentType: TEXT_TYPE, body: located.text });
      } else if (located.kind === "no-report") {
        send(req, res, jsonReply(404, { error: "no report" }));
      } else {
        send(req, res, jsonReply(500, { error: "report could not be read" }));
      }
      return;
    }
    if (pathname === "/api/board/history") {
      send(req, res, jsonReply(200, await loadHistory(options.home)));
      return;
    }
    send(req, res, jsonReply(404, { error: "not found" }));
  };
  return http.createServer((req, res) => {
    handle(req, res).catch(() => {
      send(req, res, jsonReply(500, { error: "internal error" }));
    });
  });
}

// src/board/boardRun.ts
function parsePort(value) {
  if (value === void 0 || !/^\d{1,5}$/.test(value)) return null;
  const port = Number(value);
  return port >= 1 && port <= 65535 ? port : null;
}
function runBoard(env, overrides = {}, onListening) {
  const port = parsePort(env.PORT);
  if (port === null) {
    return { ok: false, message: "board: PORT is missing or is not an integer from 1 to 65535" };
  }
  const server = createBoardServer({ secret: env.KIROCREW_PROXY_SECRET, ...overrides });
  server.listen(port, "127.0.0.1", onListening);
  return { ok: true, server };
}

// src/board/boardEntry.ts
var result = runBoard(process.env);
if (!result.ok) {
  process.stderr.write(`${result.message}
`);
  process.exitCode = 1;
} else {
  result.server.on("error", (error) => {
    process.stderr.write(`board: server error: ${error.message}
`);
    process.exit(1);
  });
}
