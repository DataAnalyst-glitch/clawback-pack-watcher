import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { UNAUTHORIZED_BODY } from "../src/board/proxyAuth";
import {
  rawRequest,
  SAMPLE_NAME,
  SAMPLE_REPORT,
  signed,
  snapshotDirectory,
  startBoard,
  TEST_SECRET,
  v1Header,
  v2Headers,
  type RunningBoard,
} from "./support/boardHarness";

const NUM_RUNS = 100;
const OLDER_NAME = "2026-11-27-pack-watch.md";
const OLDER_TEXT = SAMPLE_REPORT.replace("2026-11-28", "2026-11-27");
const NEWEST_NAME = "2026-11-28-pack-watch-3.md";
const NEWEST_TEXT = SAMPLE_REPORT;

let board: RunningBoard;
let noSecretBoard: RunningBoard;

beforeAll(async () => {
  board = await startBoard({
    files: { [OLDER_NAME]: OLDER_TEXT, [SAMPLE_NAME]: SAMPLE_REPORT, [NEWEST_NAME]: NEWEST_TEXT, ".gitkeep": "" },
  });
  noSecretBoard = await startBoard({ secret: null });
});
afterAll(async () => {
  await board.close();
  await noSecretBoard.close();
});

const SAFE = [..."abcdefXYZ0123456789._~-"];
const arbSegment = fc.oneof(
  fc.string({ unit: fc.constantFrom(...SAFE), minLength: 1, maxLength: 12 }),
  fc.constantFrom("..", ".", "%2e%2e", "%2F", "2026-11-27-pack-watch.md", "board", "report", "api", "health"),
);
const arbQuery = fc.oneof(
  fc.constant(""),
  fc
    .array(fc.tuple(fc.string({ unit: fc.constantFrom(...SAFE), maxLength: 6 }), fc.oneof(arbSegment, fc.constant(""))), { maxLength: 3 })
    .map((pairs) => `?${pairs.map(([k, v]) => `${k}=${v}`).join("&")}`),
  fc.constantFrom("?token=x", "?file=2026-11-27-pack-watch.md", "?"),
);
const arbHeaders = fc.dictionary(
  fc.string({ unit: fc.constantFrom(...SAFE.filter((c) => /[a-z0-9-]/.test(c))), minLength: 1, maxLength: 8 }).map((n) => `x-gen-${n}`),
  fc.oneof(arbSegment, fc.constant("2026-11-27-pack-watch.md")),
  { maxKeys: 4 },
);
const arbPath = fc.oneof(
  fc.constantFrom("/api/board", "/api/board/report", "/api/board/", "/api/board/report/", "/api", "/", "/health", "/api/BOARD"),
  fc.array(arbSegment, { minLength: 1, maxLength: 4 }).map((segments) => `/${segments.join("/")}`),
);
const arbMethod = fc.constantFrom("GET", "HEAD", "POST", "PUT", "DELETE", "PATCH", "OPTIONS");
const arbWriteMethod = fc.constantFrom("POST", "PUT", "DELETE", "PATCH", "OPTIONS");
const arbBody = fc.string({ unit: fc.constantFrom(...SAFE), maxLength: 30 });

function expectSafetyHeaders(headers: Record<string, unknown>): void {
  expect(headers["cache-control"]).toBe("no-store");
  expect(headers["x-content-type-options"]).toBe("nosniff");
}

describe("board server properties", () => {
  it("Property 7: Request path, query string, and headers never influence the selected file", async () => {
    // Feature: freshness-board, Property 7: Request path, query string, and headers never influence the selected file
    await fc.assert(
      fc.asyncProperty(arbPath, arbQuery, arbHeaders, async (pathname, query, headers) => {
        const target = `${pathname}${query}`;
        const reply = await signed(board.port, "GET", target, { headers });
        if (pathname === "/health") {
          expect(reply.status).toBe(200);
        } else if (pathname === "/api/board") {
          expect(reply.status).toBe(200);
          expect(JSON.parse(reply.body)).toMatchObject({ state: "ok", fileName: NEWEST_NAME });
        } else if (pathname === "/api/board/report") {
          expect(reply.status).toBe(200);
          expect(reply.body).toBe(NEWEST_TEXT);
        } else {
          expect(reply.status).toBe(404);
          expect(reply.body).not.toContain("Pack Watcher");
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it("Property 8: Every response carries the two fixed safety headers", async () => {
    // Feature: freshness-board, Property 8: Every response carries the two fixed safety headers
    const arbAuth = fc.constantFrom("valid", "none", "v1-only", "bad-v2");
    await fc.assert(
      fc.asyncProperty(arbMethod, arbPath, arbQuery, arbAuth, arbBody, async (method, pathname, query, auth, body) => {
        const target = `${pathname}${query}`;
        let headers: Record<string, string> = {};
        if (auth === "valid") headers = v2Headers(TEST_SECRET, method, target, body);
        else if (auth === "v1-only") headers = v1Header(TEST_SECRET, method, target, body);
        else if (auth === "bad-v2") headers = v2Headers("another-secret", method, target, body);
        const reply = await rawRequest(board.port, { method, target, headers, body });
        expectSafetyHeaders(reply.headers);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it("Property 9: Non-GET/HEAD methods with a valid signature are rejected without changing state", async () => {
    // Feature: freshness-board, Property 9: Non-GET/HEAD methods with a valid signature are rejected without changing state
    const before = await snapshotDirectory(board.reportDirectory);
    await fc.assert(
      fc.asyncProperty(arbWriteMethod, arbPath, arbQuery, arbBody, async (method, pathname, query, body) => {
        const reply = await signed(board.port, method, `${pathname}${query}`, { body });
        expect(reply.status).toBe(405);
        expect(reply.headers["allow"]).toBe("GET, HEAD");
        expect(await snapshotDirectory(board.reportDirectory)).toEqual(before);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it("Property 13: A valid v1 header without a valid v2 signature is always rejected", async () => {
    // Feature: freshness-board, Property 13: A valid v1 header without a valid v2 signature is always rejected
    const arbV2 = fc.constantFrom("none", "wrong-secret", "garbage", "no-nonce");
    await fc.assert(
      fc.asyncProperty(arbMethod, arbPath, arbQuery, arbV2, arbBody, async (method, pathname, query, v2, body) => {
        if (pathname === "/health" && (method === "GET" || method === "HEAD")) return;
        const target = `${pathname}${query}`;
        const headers: Record<string, string> = { ...v1Header(TEST_SECRET, method, target, body) };
        if (v2 === "wrong-secret") Object.assign(headers, v2Headers("another-secret", method, target, body));
        else if (v2 === "garbage") Object.assign(headers, { "X-KiroCrew-Proxy-Nonce": "zz", "X-KiroCrew-Proxy-V2": "1:2" });
        else if (v2 === "no-nonce") Object.assign(headers, { "X-KiroCrew-Proxy-V2": v2Headers(TEST_SECRET, method, target, body)["X-KiroCrew-Proxy-V2"] as string });
        const reply = await rawRequest(board.port, { method, target, headers, body });
        expect(reply.status).toBe(401);
        expect(reply.body).toBe(method === "HEAD" ? "" : UNAUTHORIZED_BODY);
        expect(reply.body).not.toContain("Pack Watcher");
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it("Property 16: /health needs no signature and nothing else is exempt", async () => {
    // Feature: freshness-board, Property 16: /health needs no signature and nothing else is exempt
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom("GET", "HEAD"),
        arbHeaders,
        fc.constantFrom(true, false),
        async (method, headers, withSecret) => {
          const target = withSecret ? board : noSecretBoard;
          const reply = await rawRequest(target.port, { method, target: "/health", headers });
          expect(reply.status).toBe(200);
          expectSafetyHeaders(reply.headers);
          if (method === "GET") expect(JSON.parse(reply.body)).toEqual({ status: "ok" });
          else expect(reply.body).toBe("");
        },
      ),
      { numRuns: NUM_RUNS },
    );

    await fc.assert(
      fc.asyncProperty(arbMethod, arbPath, arbQuery, arbBody, async (method, pathname, query, body) => {
        const isHealth = pathname === "/health" && (method === "GET" || method === "HEAD");
        const target = `${pathname}${query}`;
        // Unsigned: everything except GET and HEAD /health is answered 401.
        const unsigned = await rawRequest(board.port, { method, target, body });
        if (!isHealth) {
          expect(unsigned.status).toBe(401);
          expect(unsigned.body).toBe(method === "HEAD" ? "" : UNAUTHORIZED_BODY);
        }
        // Signed, but the server has no secret: still 401.
        const signedNoSecret = await rawRequest(noSecretBoard.port, {
          method,
          target,
          body,
          headers: v2Headers(TEST_SECRET, method, target, body),
        });
        if (!isHealth) {
          expect(signedNoSecret.status).toBe(401);
          expect(signedNoSecret.body).toBe(method === "HEAD" ? "" : UNAUTHORIZED_BODY);
        } else {
          expect(signedNoSecret.status).toBe(200);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it("serves the newest Report by name, not by modification time", async () => {
    const reply = await signed(board.port, "GET", "/api/board/report");
    expect(reply.body).toBe(NEWEST_TEXT);
    expect(reply.body).not.toBe(OLDER_TEXT);
  });
});
