import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { verifyBoard } from "./verifyBoard";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const EXPECTED_PASS = [
  "verify:board: PASS",
  "  ok: GET /health without a signature -> 200",
  "  ok: GET /api/board with a v2 signature -> 200 and state ok",
  "  ok: GET /api/board/report with a v2 signature -> 200 and the Report text",
  "  ok: GET /api/unknown with a v2 signature -> 404",
  "  ok: POST /api/board with a v2 signature -> 405 with Allow: GET, HEAD",
  "  ok: GET /api/board without a signature -> 401 and no Report data",
  "  ok: GET /api/board with only a v1 header -> 401 and no Report data",
];

describe("verify:board", () => {
  it("prints PASS and one line per check", async () => {
    const result = await verifyBoard();
    expect(result.pass).toBe(true);
    expect(result.lines).toEqual(EXPECTED_PASS);
  }, 60_000);

  it("prints FAIL and the failed check when the signing secret is wrong", async () => {
    const result = await verifyBoard({ signingSecret: "a-different-secret" });
    expect(result.pass).toBe(false);
    expect(result.lines[0]).toBe("verify:board: FAIL");
    expect(result.lines).toHaveLength(2);
    expect(result.lines[1]).toContain("failed: GET /api/board with a v2 signature");
    expect(result.lines[1]).toContain("status 401");
  }, 60_000);

  it("prints FAIL and the failed check when a signature is tampered", async () => {
    const result = await verifyBoard({ tamperSignature: true });
    expect(result.pass).toBe(false);
    expect(result.lines[0]).toBe("verify:board: FAIL");
    expect(result.lines[1]).toContain("failed: GET /api/board with a v2 signature");
  }, 60_000);

  it("fails with a message when the built backend is missing", async () => {
    const result = await verifyBoard({ boardFile: path.join(root, "dist", "does-not-exist.mjs") });
    expect(result.pass).toBe(false);
    expect(result.lines[0]).toBe("verify:board: FAIL");
    expect(result.lines[1]).toContain("Run npm run build first");
  });

  it("the npm script exits 0 and prints the PASS output", () => {
    const run = spawnSync(process.execPath, ["--import", "tsx", "scripts/verifyBoard.ts"], {
      cwd: root,
      encoding: "utf8",
      timeout: 60_000,
    });
    expect(run.status).toBe(0);
    expect(run.stdout.trim().split(/\r?\n/)).toEqual(EXPECTED_PASS);
  }, 90_000);

  it("never claims a match with the real Gateway", () => {
    const run = spawnSync(process.execPath, ["--import", "tsx", "scripts/verifyBoard.ts"], { cwd: root, encoding: "utf8", timeout: 60_000 });
    expect(run.stdout).not.toMatch(/gateway/i);
  }, 90_000);
});
