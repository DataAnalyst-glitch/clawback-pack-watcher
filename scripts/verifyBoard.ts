import { createHash, createHmac, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import http from "node:http";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** The secret the script gives the backend. It is a test value, never a real Crew secret. */
const TEST_SECRET = "verify-board-test-secret";

export interface VerifyBoardOptions {
  /** The built backend. */
  boardFile?: string;
  /** Secret the script signs with. Differs from the backend's secret to simulate a mismatch. */
  signingSecret?: string;
  /** Changes one character of every signature to simulate a tampered request. */
  tamperSignature?: boolean;
}

export interface VerifyBoardResult {
  pass: boolean;
  /** The lines to print: the verdict first, then one line per check. */
  lines: string[];
}

interface Reply {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: string;
}

/** The version 2 signature, computed here with node:crypto on its own, so that the check is not circular. */
function v2Headers(secret: string, method: string, target: string, tamper: boolean): Record<string, string> {
  const nonce = randomBytes(16).toString("hex");
  const ts = Math.floor(Date.now() / 1000);
  const bodyHash = createHash("sha256").update("").digest("hex");
  let mac = createHmac("sha256", secret).update(`v2:${ts}:${nonce}:${method}:${target}:${bodyHash}`).digest("hex");
  if (tamper) mac = `${mac[0] === "0" ? "1" : "0"}${mac.slice(1)}`;
  return { "X-KiroCrew-Proxy-Nonce": nonce, "X-KiroCrew-Proxy-V2": `${ts}:${mac}` };
}

function v1Header(secret: string, method: string, target: string): Record<string, string> {
  const ts = Math.floor(Date.now() / 1000);
  const bodyHash = createHash("sha256").update("").digest("hex");
  const mac = createHmac("sha256", secret).update(`${ts}:${method}:${target}:${bodyHash}`).digest("hex");
  return { "X-KiroCrew-Proxy": `${ts}:${mac}` };
}

/** Sends one request to the loopback address. No other host is ever contacted. */
function request(port: number, method: string, target: string, headers: Record<string, string> = {}): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, method, path: target, headers, agent: false }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () =>
        resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }),
      );
    });
    req.on("error", reject);
    req.end();
  });
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.on("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => resolve(port));
    });
  });
}

async function waitForHealth(port: number): Promise<boolean> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    try {
      if ((await request(port, "GET", "/health")).status === 200) return true;
    } catch {
      // The backend is not listening yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return false;
}

interface Check {
  name: string;
  run: (port: number) => Promise<string | null>;
}

/**
 * Starts the built backend on a free loopback port, with a test secret and a temporary home that
 * holds a copy of the sample Report, and checks the paths of Requirement 5. It proves that the
 * backend answers correctly to signatures computed the same way. It does not prove a match with
 * the real Gateway.
 */
export async function verifyBoard(options: VerifyBoardOptions = {}): Promise<VerifyBoardResult> {
  const boardFile = options.boardFile ?? path.join(root, "dist", "board.mjs");
  const signingSecret = options.signingSecret ?? TEST_SECRET;
  const tamper = options.tamperSignature ?? false;
  const failure = (message: string): VerifyBoardResult => ({ pass: false, lines: ["verify:board: FAIL", `  failed: ${message}`] });

  if (!existsSync(boardFile)) return failure(`${boardFile} does not exist. Run npm run build first.`);

  const sample = await readFile(path.join(root, "reports", "2026-11-28-pack-watch.md"), "utf8");
  const tmp = await mkdtemp(path.join(os.tmpdir(), "verify-board-"));
  let child: ReturnType<typeof spawn> | undefined;
  try {
    const reportDir = path.join(tmp, ".kiro", "crew", "pack-watcher", "reports");
    await mkdir(reportDir, { recursive: true });
    await copyFile(path.join(root, "reports", "2026-11-28-pack-watch.md"), path.join(reportDir, "2026-11-28-pack-watch.md"));

    const port = await freePort();
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      PORT: String(port),
      HOME: tmp,
      USERPROFILE: tmp,
      KIROCREW_PROXY_SECRET: TEST_SECRET,
    };
    child = spawn(process.execPath, [boardFile], { cwd: tmp, env, stdio: "ignore" });
    if (!(await waitForHealth(port))) return failure("the backend did not answer /health in 10 seconds");

    const signedGet = (method: string, target: string) =>
      request(port, method, target, v2Headers(signingSecret, method, target, tamper));

    const checks: Check[] = [
      {
        name: "GET /health without a signature -> 200",
        run: async () => {
          const r = await request(port, "GET", "/health");
          return r.status === 200 && JSON.parse(r.body).status === "ok" ? null : `status ${r.status}`;
        },
      },
      {
        name: "GET /api/board with a v2 signature -> 200 and state ok",
        run: async () => {
          const r = await signedGet("GET", "/api/board");
          if (r.status !== 200) return `status ${r.status}`;
          const body = JSON.parse(r.body) as { state?: string; fileName?: string };
          return body.state === "ok" && body.fileName === "2026-11-28-pack-watch.md" ? null : `body ${r.body.slice(0, 80)}`;
        },
      },
      {
        name: "GET /api/board/report with a v2 signature -> 200 and the Report text",
        run: async () => {
          const r = await signedGet("GET", "/api/board/report");
          if (r.status !== 200) return `status ${r.status}`;
          return r.body === sample && String(r.headers["content-type"]).startsWith("text/plain") ? null : "text differs";
        },
      },
      {
        name: "GET /api/unknown with a v2 signature -> 404",
        run: async () => {
          const r = await signedGet("GET", "/api/unknown");
          return r.status === 404 ? null : `status ${r.status}`;
        },
      },
      {
        name: "POST /api/board with a v2 signature -> 405 with Allow: GET, HEAD",
        run: async () => {
          const r = await signedGet("POST", "/api/board");
          return r.status === 405 && r.headers["allow"] === "GET, HEAD" ? null : `status ${r.status}`;
        },
      },
      {
        name: "GET /api/board without a signature -> 401 and no Report data",
        run: async () => {
          const r = await request(port, "GET", "/api/board");
          return r.status === 401 && !r.body.includes("Pack Watcher") && !r.body.includes("state") ? null : `status ${r.status}`;
        },
      },
      {
        name: "GET /api/board with only a v1 header -> 401 and no Report data",
        run: async () => {
          const r = await request(port, "GET", "/api/board", v1Header(TEST_SECRET, "GET", "/api/board"));
          return r.status === 401 && !r.body.includes("Pack Watcher") && !r.body.includes("state") ? null : `status ${r.status}`;
        },
      },
    ];

    const lines: string[] = [];
    let failed: string | null = null;
    for (const check of checks) {
      const problem = await check.run(port);
      if (problem === null) lines.push(`  ok: ${check.name}`);
      else {
        failed = `${check.name} (${problem})`;
        break;
      }
    }
    if (failed !== null) return failure(failed);
    return { pass: true, lines: ["verify:board: PASS", ...lines] };
  } catch (error) {
    return failure(error instanceof Error ? error.message : String(error));
  } finally {
    if (child !== undefined) {
      const exited = new Promise<void>((resolve) => child!.once("exit", () => resolve()));
      child.kill();
      await exited;
    }
    await rm(tmp, { recursive: true, force: true });
  }
}

const isMain =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const result = await verifyBoard();
  console.log(result.lines.join("\n"));
  process.exitCode = result.pass ? 0 : 1;
}
