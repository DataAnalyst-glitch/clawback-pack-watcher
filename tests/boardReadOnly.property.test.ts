import { existsSync } from "node:fs";
import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  rawRequest,
  SAMPLE_NAME,
  SAMPLE_REPORT,
  snapshotDirectory,
  startBoard,
  TEST_SECRET,
  v1Header,
  v2Headers,
  type RunningBoard,
} from "./support/boardHarness";

const SAFE = [..."abcXYZ019._~-"];
const arbSegment = fc.oneof(
  fc.string({ unit: fc.constantFrom(...SAFE), minLength: 1, maxLength: 10 }),
  fc.constantFrom("..", "board", "report", "api", "health", "2026-11-28-pack-watch.md"),
);
const arbPath = fc.oneof(
  fc.constantFrom("/api/board", "/api/board/report", "/health", "/", "/api/board/"),
  fc.array(arbSegment, { minLength: 1, maxLength: 3 }).map((segments) => `/${segments.join("/")}`),
);
const arbQuery = fc.constantFrom("", "?token=x", "?a=b&c=d", "?file=2026-11-28-pack-watch.md", "?");
const arbMethod = fc.constantFrom("GET", "HEAD", "POST", "PUT", "DELETE", "PATCH", "OPTIONS");
const arbAuth = fc.constantFrom("valid", "valid", "none", "v1-only", "bad-secret", "garbage");
const arbBody = fc.string({ unit: fc.constantFrom(...SAFE), maxLength: 20 });

const arbRequest = fc.record({
  method: arbMethod,
  path: arbPath,
  query: arbQuery,
  auth: arbAuth,
  body: arbBody,
});

type Request = fc.Arbitrary<{ method: string; path: string; query: string; auth: string; body: string }> extends fc.Arbitrary<infer T> ? T : never;

function headersFor(request: Request): Record<string, string> {
  const target = `${request.path}${request.query}`;
  switch (request.auth) {
    case "valid":
      return v2Headers(TEST_SECRET, request.method, target, request.body);
    case "v1-only":
      return v1Header(TEST_SECRET, request.method, target, request.body);
    case "bad-secret":
      return v2Headers("another-secret", request.method, target, request.body);
    case "garbage":
      return { "X-KiroCrew-Proxy-Nonce": "zz", "X-KiroCrew-Proxy-V2": "1:2" };
    default:
      return {};
  }
}

describe("the backend never changes the Report_Directory", () => {
  let board: RunningBoard;
  let missing: RunningBoard;

  beforeAll(async () => {
    board = await startBoard({
      files: { [SAMPLE_NAME]: SAMPLE_REPORT, "2026-11-20-pack-watch.md": SAMPLE_REPORT, ".gitkeep": "" },
    });
    missing = await startBoard({ files: null });
  });
  afterAll(async () => {
    await board.close();
    await missing.close();
  });

  it("Property 10: The backend never changes the Report_Directory, for any sequence of requests", async () => {
    // Feature: freshness-board, Property 10: The backend never changes the Report_Directory, for any sequence of requests
    const before = await snapshotDirectory(board.reportDirectory);
    expect(Object.keys(before ?? {})).toEqual([".gitkeep", "2026-11-20-pack-watch.md", SAMPLE_NAME]);
    await fc.assert(
      fc.asyncProperty(fc.array(arbRequest, { minLength: 1, maxLength: 8 }), async (requests) => {
        for (const request of requests) {
          const target = `${request.path}${request.query}`;
          await rawRequest(board.port, {
            method: request.method,
            target,
            headers: headersFor(request),
            body: request.body,
          });
        }
        // Same names, sizes, modification times and bytes, and no new entry.
        expect(await snapshotDirectory(board.reportDirectory)).toEqual(before);
      }),
      { numRuns: 100 },
    );
  });

  it("a missing Report_Directory is still missing after requests", async () => {
    expect(existsSync(missing.reportDirectory)).toBe(false);
    const paths = ["/api/board", "/api/board/report", "/health", "/nope"];
    for (const method of ["GET", "HEAD", "POST"]) {
      for (const target of paths) {
        await rawRequest(missing.port, { method, target, headers: v2Headers(TEST_SECRET, method, target) });
        await rawRequest(missing.port, { method, target });
      }
    }
    expect(existsSync(missing.reportDirectory)).toBe(false);
    expect(await snapshotDirectory(missing.reportDirectory)).toBeNull();
  });
});
