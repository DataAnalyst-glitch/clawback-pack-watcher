import { createHash, createHmac, randomBytes } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { createBoardServer, type BoardServerOptions } from "../../src/board/boardServer";
import { signV2 } from "../../src/board/proxyAuth";
import { reportDirectoryFor } from "../../src/board/reportLocator";

export const TEST_SECRET = "board-test-secret-not-a-crew-secret";

/** The committed sample Report. */
export const SAMPLE_REPORT = await readFile(new URL("../../reports/2026-11-28-pack-watch.md", import.meta.url), "utf8");
export const SAMPLE_NAME = "2026-11-28-pack-watch.md";

export interface RunningBoard {
  port: number;
  home: string;
  reportDirectory: string;
  close(): Promise<void>;
}

export interface StartOptions {
  /** Test secret. Pass `null` to run with no secret. */
  secret?: string | null;
  /** Files to put in the Report_Directory. Defaults to the sample Report. `null` leaves the directory missing. */
  files?: Record<string, string> | null;
  replayCapacity?: number;
  locate?: BoardServerOptions["locate"];
  warn?: (line: string) => void;
}

/** Starts a real server on a free loopback port against a temporary home directory. */
export async function startBoard(options: StartOptions = {}): Promise<RunningBoard> {
  const home = await mkdtemp(path.join(os.tmpdir(), "board-home-"));
  const reportDirectory = reportDirectoryFor(home);
  const files = options.files === undefined ? { [SAMPLE_NAME]: SAMPLE_REPORT } : options.files;
  if (files !== null) {
    await mkdir(reportDirectory, { recursive: true });
    for (const [name, text] of Object.entries(files)) await writeFile(path.join(reportDirectory, name), text);
  }
  const secret = options.secret === null ? undefined : (options.secret ?? TEST_SECRET);
  const server = createBoardServer({
    home,
    secret,
    warn: options.warn ?? (() => {}),
    ...(options.replayCapacity === undefined ? {} : { replayCapacity: options.replayCapacity }),
    ...(options.locate === undefined ? {} : { locate: options.locate }),
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    port,
    home,
    reportDirectory,
    async close() {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await rm(home, { recursive: true, force: true });
    },
  };
}

export interface Reply {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: string;
}

export interface RequestSpec {
  method?: string;
  /** The raw request target, sent as given. */
  target: string;
  headers?: Record<string, string>;
  body?: string;
}

/** Sends one request to the loopback server and returns the whole reply. */
export function rawRequest(port: number, spec: RequestSpec): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const body = spec.body ?? "";
    const req = http.request(
      {
        host: "127.0.0.1",
        port,
        method: spec.method ?? "GET",
        path: spec.target,
        headers: { ...(body === "" ? {} : { "Content-Length": String(Buffer.byteLength(body)) }), ...spec.headers },
        agent: false,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }));
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

export function freshNonce(): string {
  return randomBytes(16).toString("hex");
}

/** The v2 headers a Gateway would send for a request, with a fresh nonce unless one is given. */
export function v2Headers(
  secret: string,
  method: string,
  target: string,
  body = "",
  extra: { nonce?: string; timestamp?: number } = {},
): Record<string, string> {
  const nonce = extra.nonce ?? freshNonce();
  const ts = extra.timestamp ?? Math.floor(Date.now() / 1000);
  return {
    "X-KiroCrew-Proxy-Nonce": nonce,
    "X-KiroCrew-Proxy-V2": signV2(secret, ts, nonce, method, target, body),
  };
}

/** The version 1 header a Gateway would send. */
export function v1Header(secret: string, method: string, target: string, body = ""): Record<string, string> {
  const ts = Math.floor(Date.now() / 1000);
  const bodyHash = createHash("sha256").update(body).digest("hex");
  const mac = createHmac("sha256", secret).update(`${ts}:${method}:${target}:${bodyHash}`).digest("hex");
  return { "X-KiroCrew-Proxy": `${ts}:${mac}` };
}

/** A request signed with version 2 over its raw Request_Target. */
export function signed(
  port: number,
  method: string,
  target: string,
  options: { body?: string; headers?: Record<string, string>; secret?: string } = {},
): Promise<Reply> {
  const body = options.body ?? "";
  return rawRequest(port, {
    method,
    target,
    body,
    headers: { ...v2Headers(options.secret ?? TEST_SECRET, method, target, body), ...options.headers },
  });
}

export interface DirectorySnapshot {
  [name: string]: { size: number; mtimeMs: number; content: string };
}

/** Names, sizes, modification times and bytes of every entry in a directory. Null when it is missing. */
export async function snapshotDirectory(dir: string): Promise<DirectorySnapshot | null> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return null;
  }
  const snapshot: DirectorySnapshot = {};
  for (const name of names.sort()) {
    const info = await stat(path.join(dir, name));
    snapshot[name] = {
      size: info.size,
      mtimeMs: info.mtimeMs,
      content: info.isFile() ? (await readFile(path.join(dir, name))).toString("base64") : "<not a file>",
    };
  }
  return snapshot;
}
