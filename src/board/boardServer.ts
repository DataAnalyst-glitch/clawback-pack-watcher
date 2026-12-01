import http from "node:http";
import { createProxyVerifier, UNAUTHORIZED_BODY, type ProxyVerifier } from "./proxyAuth";
import { loadHistory } from "./reportHistory";
import { locateLatestReport, type LocateResult } from "./reportLocator";
import { parseReport } from "./reportParser";
import type { BoardData } from "./types";

/** Largest request body the server reads before it gives up on verifying the signature. */
const MAX_BODY_BYTES = 1_048_576;

export interface BoardServerOptions {
  /** Home directory the Report_Directory is resolved from. Defaults to `os.homedir()`. */
  home?: string;
  /** The value of KIROCREW_PROXY_SECRET. */
  secret: string | undefined;
  /** Current time in milliseconds. */
  now?: () => number;
  /** Capacity of the replay cache. */
  replayCapacity?: number;
  /** Replaces the report lookup. For tests that need an unexpected failure. */
  locate?: (home?: string) => Promise<LocateResult>;
  /** Receives one line when the secret is missing. Defaults to stderr. */
  warn?: (line: string) => void;
}

const JSON_TYPE = "application/json; charset=utf-8";
const TEXT_TYPE = "text/plain; charset=utf-8";

interface Reply {
  status: number;
  contentType: string;
  body: string;
  extra?: Record<string, string>;
}

function jsonReply(status: number, value: unknown, extra?: Record<string, string>): Reply {
  return { status, contentType: JSON_TYPE, body: JSON.stringify(value), ...(extra === undefined ? {} : { extra }) };
}

/** Writes one response. Every response, errors included, carries the two fixed safety headers. */
function send(req: http.IncomingMessage, res: http.ServerResponse, reply: Reply): void {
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
    ...reply.extra,
  });
  if (req.method === "HEAD") res.end();
  else res.end(body);
}

/** Reads the request body, or returns null when it is larger than the limit. */
function readBody(req: http.IncomingMessage): Promise<Buffer | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let tooLarge = false;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) tooLarge = true;
      else chunks.push(chunk);
    });
    req.on("end", () => resolve(tooLarge ? null : Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

/** Builds Board_Data from a locate result and, when it was found, the parse of the Report text. */
export function boardDataFor(located: LocateResult): BoardData {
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
        links: parsed.links,
      };
    }
  }
}

/**
 * Creates the read-only Board_Backend server. The handler order is fixed: unsigned `/health`, then
 * the version 2 signature check for everything else, then the method check, then the path. Nothing
 * is read from the Report_Directory before the signature passes. A file name only ever comes from
 * the directory listing, never from the request.
 */
export function createBoardServer(options: BoardServerOptions): http.Server {
  const verifier: ProxyVerifier = createProxyVerifier({
    secret: options.secret,
    ...(options.now === undefined ? {} : { now: options.now }),
    ...(options.replayCapacity === undefined ? {} : { replayCapacity: options.replayCapacity }),
  });
  if (verifier.secretMissing) {
    const line = "board: KIROCREW_PROXY_SECRET is missing or empty; every request except /health will be answered 401";
    if (options.warn !== undefined) options.warn(line);
    else process.stderr.write(`${line}\n`);
  }

  const locate = options.locate ?? locateLatestReport;
  const handle = async (req: http.IncomingMessage, res: http.ServerResponse): Promise<void> => {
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
    const verdict =
      body === null
        ? { ok: false as const }
        : verifier.verify({ method, target, body, headers: req.headers });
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
      // A short message and no stack trace. The server keeps serving later requests.
      send(req, res, jsonReply(500, { error: "internal error" }));
    });
  });
}
