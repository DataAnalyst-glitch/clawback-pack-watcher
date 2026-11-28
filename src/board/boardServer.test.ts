import { spawnSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  rawRequest,
  SAMPLE_NAME,
  SAMPLE_REPORT,
  signed,
  startBoard,
  TEST_SECRET,
  v1Header,
  type RunningBoard,
} from "../../tests/support/boardHarness";
import { runBoard } from "./boardRun";
import { MAX_REPORT_BYTES } from "./reportLocator";
import { UNAUTHORIZED_BODY } from "./proxyAuth";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const JSON_TYPE = "application/json; charset=utf-8";
const TEXT_TYPE = "text/plain; charset=utf-8";

const running: RunningBoard[] = [];
async function start(options: Parameters<typeof startBoard>[0] = {}): Promise<RunningBoard> {
  const board = await startBoard(options);
  running.push(board);
  return board;
}
afterEach(async () => {
  await Promise.all(running.splice(0).map((board) => board.close()));
});

describe("Error Handling table", () => {
  it("answers no-report when the Report_Directory does not exist", async () => {
    const board = await start({ files: null });
    const reply = await signed(board.port, "GET", "/api/board");
    expect(reply.status).toBe(200);
    expect(JSON.parse(reply.body)).toEqual({ state: "no-report" });
    expect((await signed(board.port, "GET", "/api/board/report")).status).toBe(404);
  });

  it("answers no-report when the directory holds no matching file", async () => {
    const board = await start({ files: { ".gitkeep": "" } });
    expect(JSON.parse((await signed(board.port, "GET", "/api/board")).body)).toEqual({ state: "no-report" });
  });

  it("answers error with the path and OS message when the directory cannot be listed", async () => {
    const board = await start({
      locate: async () => ({ kind: "list-error", reportDirectory: "/some/dir", message: "EACCES: permission denied" }),
    });
    const reply = await signed(board.port, "GET", "/api/board");
    expect(reply.status).toBe(200);
    expect(JSON.parse(reply.body)).toEqual({
      state: "error",
      reportDirectory: "/some/dir",
      message: "EACCES: permission denied",
    });
  });

  it("answers error without reading a file larger than 1 MiB", async () => {
    const board = await start({ files: { "2026-11-28-pack-watch.md": "x".repeat(MAX_REPORT_BYTES + 1) } });
    const reply = await signed(board.port, "GET", "/api/board");
    expect(JSON.parse(reply.body)).toEqual({
      state: "error",
      fileName: "2026-11-28-pack-watch.md",
      message: "report file too large",
    });
  });

  it("answers error with the OS message when the file cannot be read", async () => {
    const board = await start({
      locate: async () => ({ kind: "read-error", fileName: "2026-11-28-pack-watch.md", message: "EIO: i/o error" }),
    });
    expect(JSON.parse((await signed(board.port, "GET", "/api/board")).body)).toEqual({
      state: "error",
      fileName: "2026-11-28-pack-watch.md",
      message: "EIO: i/o error",
    });
  });

  it("answers error with the parse failure message", async () => {
    const board = await start({ files: { "2026-11-28-pack-watch.md": "not a report\n" } });
    const body = JSON.parse((await signed(board.port, "GET", "/api/board")).body);
    expect(body.state).toBe("error");
    expect(body.fileName).toBe("2026-11-28-pack-watch.md");
    expect(body.message).toContain("Missing report heading");
    expect(body.message).toContain("not a report");
  });

  it("answers 404 JSON for an unknown path", async () => {
    const board = await start();
    const reply = await signed(board.port, "GET", "/api/other");
    expect(reply.status).toBe(404);
    expect(reply.headers["content-type"]).toBe(JSON_TYPE);
    expect(JSON.parse(reply.body)).toEqual({ error: "not found" });
  });

  it("answers 405 with Allow for a signed non-GET method", async () => {
    const board = await start();
    const reply = await signed(board.port, "POST", "/api/board", { body: "x" });
    expect(reply.status).toBe(405);
    expect(reply.headers["allow"]).toBe("GET, HEAD");
  });

  it("answers 500 with a short message and keeps serving", async () => {
    let calls = 0;
    const board = await start({
      locate: async () => {
        calls += 1;
        if (calls === 1) throw new Error("boom with secret detail\n    at stack line");
        return { kind: "no-report" };
      },
    });
    const first = await signed(board.port, "GET", "/api/board");
    expect(first.status).toBe(500);
    expect(JSON.parse(first.body)).toEqual({ error: "internal error" });
    expect(first.body).not.toContain("boom");
    expect(first.body).not.toContain("stack");
    expect(first.headers["cache-control"]).toBe("no-store");
    const second = await signed(board.port, "GET", "/api/board");
    expect(second.status).toBe(200);
    expect(JSON.parse(second.body)).toEqual({ state: "no-report" });
  });

  it("answers 401 with the fixed body for every rejected signature", async () => {
    const board = await start();
    const unsigned = await rawRequest(board.port, { target: "/api/board" });
    const v1Only = await rawRequest(board.port, { target: "/api/board", headers: v1Header(TEST_SECRET, "GET", "/api/board") });
    for (const reply of [unsigned, v1Only]) {
      expect(reply.status).toBe(401);
      expect(reply.headers["content-type"]).toBe(JSON_TYPE);
      expect(reply.body).toBe(UNAUTHORIZED_BODY);
      expect(reply.body).not.toContain("Pack Watcher");
    }
  });

  it("prints one line and answers 401 when the secret is missing", async () => {
    const lines: string[] = [];
    const board = await start({ secret: null, warn: (line) => lines.push(line) });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("KIROCREW_PROXY_SECRET is missing");
    expect(lines[0]).not.toContain(TEST_SECRET);
    expect((await signed(board.port, "GET", "/api/board")).status).toBe(401);
    expect((await rawRequest(board.port, { target: "/health" })).status).toBe(200);
  });
});

describe("paths as the Gateway forwards them (Requirement 5.10)", () => {
  for (const query of ["", "?token=x"]) {
    it(`serves the four paths with query ${JSON.stringify(query)}`, async () => {
      const board = await start();

      const health = await rawRequest(board.port, { target: `/health${query}` });
      expect(health.status).toBe(200);
      expect(health.headers["content-type"]).toBe(JSON_TYPE);
      expect(JSON.parse(health.body)).toEqual({ status: "ok" });

      const data = await signed(board.port, "GET", `/api/board${query}`);
      expect(data.status).toBe(200);
      expect(data.headers["content-type"]).toBe(JSON_TYPE);
      expect(JSON.parse(data.body)).toMatchObject({ state: "ok", fileName: SAMPLE_NAME, runDate: "2026-11-28" });

      const report = await signed(board.port, "GET", `/api/board/report${query}`);
      expect(report.status).toBe(200);
      expect(report.headers["content-type"]).toBe(TEXT_TYPE);
      expect(report.body).toBe(SAMPLE_REPORT);

      const unknown = await signed(board.port, "GET", `/api/unknown${query}`);
      expect(unknown.status).toBe(404);
      expect(unknown.headers["content-type"]).toBe(JSON_TYPE);
    });
  }

  it("answers HEAD with the same status and headers and no body", async () => {
    const board = await start();
    const get = await signed(board.port, "GET", "/api/board");
    const head = await signed(board.port, "HEAD", "/api/board");
    expect(head.status).toBe(get.status);
    expect(head.headers["content-type"]).toBe(get.headers["content-type"]);
    expect(head.headers["content-length"]).toBe(get.headers["content-length"]);
    expect(head.body).toBe("");
  });

  it("shows a newer Report on the next request", async () => {
    const board = await start();
    expect(JSON.parse((await signed(board.port, "GET", "/api/board")).body).fileName).toBe(SAMPLE_NAME);
    await writeFile(path.join(board.reportDirectory, "2026-12-05-pack-watch.md"), SAMPLE_REPORT.replace("2026-11-28", "2026-12-05"));
    const after = JSON.parse((await signed(board.port, "GET", "/api/board")).body);
    expect(after.fileName).toBe("2026-12-05-pack-watch.md");
    expect(after.runDate).toBe("2026-12-05");
  });
});

describe("process start", () => {
  it.each([
    ["missing", undefined],
    ["0", "0"],
    ["65536", "65536"],
    ["abc", "abc"],
  ])("exits non-zero with one stderr line when PORT is %s", (_label, port) => {
    const env: NodeJS.ProcessEnv = { ...process.env, KIROCREW_PROXY_SECRET: TEST_SECRET };
    delete env.PORT;
    if (port !== undefined) env.PORT = port;
    const result = spawnSync(process.execPath, ["--import", "tsx", "src/board/boardEntry.ts"], {
      cwd: root,
      env,
      encoding: "utf8",
      timeout: 60_000,
    });
    expect(result.status).not.toBe(0);
    expect(result.stdout).toBe("");
    expect(result.stderr.trim().split("\n")).toHaveLength(1);
    expect(result.stderr).toContain("PORT");
  }, 90_000);

  it("binds the loopback address only", async () => {
    const port = await new Promise<number>((resolve) => {
      const probe = createServer();
      probe.listen(0, "127.0.0.1", () => {
        const { port: free } = probe.address() as { port: number };
        probe.close(() => resolve(free));
      });
    });
    const result = runBoard({ PORT: String(port), KIROCREW_PROXY_SECRET: TEST_SECRET }, { warn: () => {} });
    if (!result.ok) throw new Error(result.message);
    await new Promise<void>((resolve) => result.server.once("listening", resolve));
    try {
      const address = result.server.address() as { address: string; port: number };
      expect(address.address).toBe("127.0.0.1");
      expect(address.port).toBe(port);
    } finally {
      result.server.close();
    }
  });
});
