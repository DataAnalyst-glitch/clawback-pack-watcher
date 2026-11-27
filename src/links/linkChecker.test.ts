import { describe, expect, it } from "vitest";
import { fakeHttpLayer, LINK_CONCURRENCY_LIMIT, LINK_REQUEST_TIMEOUT_MS } from "./httpLayer";
import { checkLinks } from "./linkChecker";
import { dedupeSources } from "./urlDedupe";
import type { PackSourceRef, UniqueUrl } from "./types";

const A = "https://official.example.org/a";
const B = "https://official.example.org/b";
const C = "https://official.example.org/c";

function uniqueUrlsFrom(sources: PackSourceRef[]): {
  uniqueUrls: UniqueUrl[];
  noOfficialPageIds: string[];
} {
  const { uniqueUrls, noOfficialPageIds } = dedupeSources(sources);
  return { uniqueUrls, noOfficialPageIds };
}

describe("checkLinks", () => {
  it("sends exactly one GET per fetchable Unique_URL and reports rows in pack order (Requirements 17.1, 19.3)", async () => {
    const { uniqueUrls, noOfficialPageIds } = uniqueUrlsFrom([
      { id: "s1", url: A },
      { id: "s2", url: B },
      { id: "s3", url: C },
    ]);
    const http = fakeHttpLayer();

    const outcome = await checkLinks(uniqueUrls, noOfficialPageIds, http);

    expect(http.requested.sort()).toEqual([A, B, C].sort());
    expect(outcome.status).toBe("ok");
    expect(outcome.rows.map((r) => r.url)).toEqual([A, B, C]);
    expect(outcome.rows.every((r) => r.result === "OK" && r.httpStatus === 200)).toBe(true);
    expect(outcome.counts).toEqual({ OK: 3, REDIRECT: 0, BROKEN: 0, UNREACHABLE: 0, NOT_FETCHED: 0 });
  });

  it("requests a URL carried by several sources once and lists every source id under used by (Requirement 18.7)", async () => {
    const { uniqueUrls, noOfficialPageIds } = uniqueUrlsFrom([
      { id: "s1", url: A },
      { id: "s2", url: A },
      { id: "s3", url: B },
    ]);
    const http = fakeHttpLayer();

    const outcome = await checkLinks(uniqueUrls, noOfficialPageIds, http);

    expect(http.requested).toEqual([A, B]);
    expect(outcome.rows[0]?.usedBy).toEqual(["s1", "s2"]);
  });

  it("sends no request for a non-http(s) or malformed URL and reports NOT FETCHED with status none (Requirements 17.9, 13.18)", async () => {
    const { uniqueUrls, noOfficialPageIds } = uniqueUrlsFrom([
      { id: "ftp", url: "ftp://files.example.org/x" },
      { id: "bad", url: "not a url" },
      { id: "ok", url: A },
    ]);
    const http = fakeHttpLayer();

    const outcome = await checkLinks(uniqueUrls, noOfficialPageIds, http);

    expect(http.requested).toEqual([A]);
    expect(outcome.rows[0]).toMatchObject({ result: "NOT FETCHED", httpStatus: "none", locationDisplay: "-" });
    expect(outcome.rows[1]).toMatchObject({ result: "NOT FETCHED", httpStatus: "none" });
    expect(outcome.counts.NOT_FETCHED).toBe(2);
  });

  it("classifies 2xx as OK, 3xx as REDIRECT, and other codes as BROKEN (Requirements 18.1 to 18.4)", async () => {
    const { uniqueUrls, noOfficialPageIds } = uniqueUrlsFrom([
      { id: "a", url: A },
      { id: "b", url: B },
      { id: "c", url: C },
    ]);
    const http = fakeHttpLayer({
      [A]: { outcome: { kind: "status", statusCode: 204 } },
      [B]: { outcome: { kind: "status", statusCode: 404 } },
      [C]: { outcome: { kind: "status", statusCode: 503 } },
    });

    const outcome = await checkLinks(uniqueUrls, noOfficialPageIds, http);

    expect(outcome.rows.map((r) => [r.httpStatus, r.result])).toEqual([
      [204, "OK"],
      [404, "BROKEN"],
      [503, "BROKEN"],
    ]);
  });

  it("shows an absolute Location that is not in the pack as display text and never requests it (Requirements 17.7, 17.8, 19.10, 19.16)", async () => {
    const elsewhere = "https://attacker.example.net/steal?x=1";
    const { uniqueUrls, noOfficialPageIds } = uniqueUrlsFrom([{ id: "s1", url: A }]);
    const http = fakeHttpLayer({
      [A]: { outcome: { kind: "status", statusCode: 301, locationHeaderValues: [elsewhere] } },
    });

    const outcome = await checkLinks(uniqueUrls, noOfficialPageIds, http);

    expect(http.requested).toEqual([A]);
    expect(http.requested).not.toContain(elsewhere);
    expect(outcome.rows[0]).toMatchObject({
      httpStatus: 301,
      result: "REDIRECT",
      locationDisplay: `\`${elsewhere}\``,
    });
    expect(outcome.counts.REDIRECT).toBe(1);
  });

  it("shows a relative Location value as written and shows '(no Location header)' when it is missing (Requirements 19.10, 19.11)", async () => {
    const { uniqueUrls, noOfficialPageIds } = uniqueUrlsFrom([
      { id: "s1", url: A },
      { id: "s2", url: B },
    ]);
    const http = fakeHttpLayer({
      [A]: { outcome: { kind: "status", statusCode: 302, locationHeaderValues: ["/new/page"] } },
      [B]: { outcome: { kind: "status", statusCode: 308 } },
    });

    const outcome = await checkLinks(uniqueUrls, noOfficialPageIds, http);

    expect(outcome.rows[0]?.locationDisplay).toBe("`/new/page`");
    expect(outcome.rows[1]?.locationDisplay).toBe("(no Location header)");
    expect(http.requested).toEqual([A, B]);
  });

  it("classifies a timeout and a network error as UNREACHABLE with status none (Requirements 17.10, 18.5)", async () => {
    const { uniqueUrls, noOfficialPageIds } = uniqueUrlsFrom([
      { id: "s1", url: A },
      { id: "s2", url: B },
    ]);
    const http = fakeHttpLayer({
      [A]: { outcome: { kind: "timeout" } },
      [B]: { outcome: { kind: "network-error" } },
    });

    const outcome = await checkLinks(uniqueUrls, noOfficialPageIds, http);

    expect(outcome.rows.map((r) => [r.httpStatus, r.result])).toEqual([
      ["none", "UNREACHABLE"],
      ["none", "UNREACHABLE"],
    ]);
  });

  it("ends a request that exceeds the timeout as UNREACHABLE while the other URLs finish (Requirement 17.10)", async () => {
    const { uniqueUrls, noOfficialPageIds } = uniqueUrlsFrom([
      { id: "slow", url: A },
      { id: "fast", url: B },
    ]);
    const http = fakeHttpLayer({ [A]: { delayMs: 5_000 } });

    const outcome = await checkLinks(uniqueUrls, noOfficialPageIds, http, { timeoutMs: 20 });

    expect(outcome.rows[0]).toMatchObject({ result: "UNREACHABLE", httpStatus: "none" });
    expect(outcome.rows[1]).toMatchObject({ result: "OK", httpStatus: 200 });
  });

  it("records a URL whose request rejects with an unexpected error as UNREACHABLE and checks the rest (Requirements 20.1, 20.3)", async () => {
    const { uniqueUrls, noOfficialPageIds } = uniqueUrlsFrom([
      { id: "boom", url: A },
      { id: "fine", url: B },
    ]);
    const http = fakeHttpLayer({ [A]: { error: new Error("unexpected socket failure") } });

    const outcome = await checkLinks(uniqueUrls, noOfficialPageIds, http);

    expect(outcome.rows[0]).toMatchObject({ result: "UNREACHABLE", httpStatus: "none", locationDisplay: "-" });
    expect(outcome.rows[1]).toMatchObject({ result: "OK", httpStatus: 200 });
    expect(http.requested).toEqual([A, B]);
    expect(outcome.status).toBe("ok");
  });

  it("records a status outcome with no status code as UNREACHABLE with status none and continues (Requirement 20.3)", async () => {
    const { uniqueUrls, noOfficialPageIds } = uniqueUrlsFrom([
      { id: "s1", url: A },
      { id: "s2", url: B },
    ]);
    const http = fakeHttpLayer({ [A]: { outcome: { kind: "status" } } });

    const outcome = await checkLinks(uniqueUrls, noOfficialPageIds, http);

    expect(outcome.rows[0]).toMatchObject({ result: "UNREACHABLE", httpStatus: "none" });
    expect(outcome.rows[1]).toMatchObject({ result: "OK" });
  });

  it("never has more than the Link_Concurrency_Limit requests in flight (Requirement 17.11)", async () => {
    const urls = Array.from({ length: 10 }, (_, i) => `https://official.example.org/p${i}`);
    const { uniqueUrls, noOfficialPageIds } = uniqueUrlsFrom(urls.map((url, i) => ({ id: `s${i}`, url })));
    const script = Object.fromEntries(urls.map((url) => [url, { delayMs: 5 }]));
    const http = fakeHttpLayer(script);

    const outcome = await checkLinks(uniqueUrls, noOfficialPageIds, http);

    expect(http.maxInFlight).toBe(LINK_CONCURRENCY_LIMIT);
    expect(outcome.rows).toHaveLength(10);
    expect(outcome.rows.every((r) => r.result === "OK")).toBe(true);
  });

  it("uses the 15 second request timeout and the concurrency limit by default", () => {
    expect(LINK_REQUEST_TIMEOUT_MS).toBe(15_000);
    expect(LINK_CONCURRENCY_LIMIT).toBe(4);
  });

  it("returns an empty table and sends no request when the pack has no fetchable URL (Requirement 20.5)", async () => {
    const { uniqueUrls, noOfficialPageIds } = uniqueUrlsFrom([{ id: "contact", status: "needs-official-url" }]);
    const http = fakeHttpLayer();

    const outcome = await checkLinks(uniqueUrls, noOfficialPageIds, http);

    expect(http.requested).toEqual([]);
    expect(outcome.rows).toEqual([]);
    expect(outcome.noOfficialPageIds).toEqual(["contact"]);
    expect(outcome.status).toBe("ok");
  });
});
