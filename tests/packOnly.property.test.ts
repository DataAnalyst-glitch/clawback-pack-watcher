import { afterEach, describe, expect, it, vi } from "vitest";
import fc from "fast-check";
import {
  fakeHttpLayer,
  LINK_CONCURRENCY_LIMIT,
  LINK_REQUEST_TIMEOUT_MS,
  LINK_USER_AGENT,
  realHttpLayer,
  type FakeHttpLayer,
  type HttpGetOptions,
  type HttpLayer,
  type ScriptedHttpResponse,
} from "../src/links/httpLayer";
import { checkLinks } from "../src/links/linkChecker";
import { readPackSources } from "../src/links/urlCollector";
import { dedupeSources, isFetchableUrl } from "../src/links/urlDedupe";
import type { PackSourceRef, UniqueUrl } from "../src/links/types";

/**
 * Pack-only URL property tests (theme c). Requests are always a subset of the
 * Pack_File's Unique_URLs. Requirements 13.13, 13.14, 13.15, 13.18, 13.19,
 * 16.2 to 16.5, 17.1 to 17.12, 20.2.
 *
 * No test makes a network request. The HTTP layer is either fakeHttpLayer, or
 * realHttpLayer with the global fetch replaced by a recording stub.
 * Each property runs NUM_RUNS generated cases.
 */

const NUM_RUNS = 200;
const CHECKOUT_PATH = "C:\\clawback-hour";

// ---------- Generators ----------

const hostArb = fc
  .tuple(
    fc.stringMatching(/^[a-z][a-z0-9]{0,11}$/),
    fc.constantFrom("com", "org", "in", "gov.in"),
  )
  .map(([label, tld]) => `${label}.${tld}`);

/** An absolute http or https URL with a plausible host. Pack hosts never use .net. */
const httpUrlArb: fc.Arbitrary<string> = fc
  .tuple(
    fc.constantFrom("http", "https"),
    hostArb,
    fc.stringMatching(/^[a-zA-Z0-9_\-/]{0,20}$/),
  )
  .map(([scheme, host, rest]) => `${scheme}://${host}/${rest}`);

/** Non-http(s) schemes. These must never be fetched. */
const badSchemeUrlArb: fc.Arbitrary<string> = fc.oneof(
  fc
    .tuple(
      fc.constantFrom("ftp", "file", "javascript", "data", "mailto", "ws", "wss", "gopher", "tel", "ssh"),
      fc.stringMatching(/^[a-z0-9._\-/]{0,16}$/),
    )
    .map(([scheme, rest]) => `${scheme}://${rest}`),
  fc
    .tuple(
      fc.constantFrom("javascript", "data", "mailto", "tel"),
      fc.stringMatching(/^[a-z0-9._]{1,16}$/),
    )
    .map(([scheme, rest]) => `${scheme}:${rest}`),
);

/** Malformed URLs: empty, scheme-only, whitespace or control characters, or no scheme. */
const malformedUrlArb: fc.Arbitrary<string> = fc.oneof(
  fc.constantFrom(
    "",
    "http://",
    "https://",
    "https://exa mple.com/",
    "http://\u0000host.com/",
    "//example.com/x",
    "example.com/path",
    "http://[::1/",
  ),
  fc
    .tuple(httpUrlArb, fc.constantFrom(" ", "\t", "\n", "\u0007", "\u007f"), fc.nat({ max: 80 }))
    .map(([url, ch, at]) => {
      const pos = Math.min(at, url.length);
      return url.slice(0, pos) + ch + url.slice(pos);
    }),
);

type Entry =
  | { kind: "url"; url: string }
  | { kind: "official" }
  | { kind: "filler"; note: string };

/** Pack entries. URLs are drawn from a small pool so duplicates occur often. */
const docEntriesArb: fc.Arbitrary<Entry[]> = fc
  .array(httpUrlArb, { minLength: 1, maxLength: 6 })
  .chain((pool) =>
    fc.array(
      fc.oneof(
        { weight: 5, arbitrary: fc.constantFrom(...pool).map((url): Entry => ({ kind: "url", url })) },
        { weight: 2, arbitrary: fc.constant<Entry>({ kind: "official" }) },
        { weight: 1, arbitrary: fc.string({ maxLength: 20 }).map((note): Entry => ({ kind: "filler", note })) },
      ),
      { maxLength: 25 },
    ),
  );

/** Builds a pack JSON document. Sources sit in order, so traversal order is entry order. */
function buildPack(entries: readonly Entry[]): Record<string, unknown> {
  return {
    country: "IN",
    sections: entries.map((entry) => {
      if (entry.kind === "url") return { source: { url: entry.url, label: "x" } };
      if (entry.kind === "official") return { source: { status: "needs-official-url" } };
      return { note: entry.note };
    }),
  };
}

function readEntries(entries: readonly Entry[]) {
  const text = JSON.stringify(buildPack(entries));
  return readPackSources(CHECKOUT_PATH, async () => text);
}

function expectedUrlsOf(entries: readonly Entry[]): string[] {
  return entries.flatMap((entry) => (entry.kind === "url" ? [entry.url] : []));
}

function expectedOfficialCount(entries: readonly Entry[]): number {
  return entries.filter((entry) => entry.kind === "official").length;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("pack-only URL properties", () => {
  // Feature: pack-watcher, Property 13: Collected URLs are a duplicate-free, order-preserving subset
  // **Validates: Requirements 13.13, 13.14, 16.2, 16.3**
  it("Property 13: Collected URLs are a duplicate-free, order-preserving subset", async () => {
    await fc.assert(
      fc.asyncProperty(docEntriesArb, async (entries) => {
        const read = await readEntries(entries);
        const expectedUrls = expectedUrlsOf(entries);
        const expectedOfficial = expectedOfficialCount(entries);

        if (read.kind !== "ok") {
          expect(expectedUrls.length + expectedOfficial).toBe(0);
          expect(read.status).toBe("failed: no sources found");
          return;
        }

        const { uniqueUrls } = dedupeSources(read.sources);
        const urls = uniqueUrls.map((unique) => unique.url);

        // Duplicate-free.
        expect(new Set(urls).size).toBe(urls.length);
        // Subset of the URLs the pack actually lists.
        for (const url of urls) expect(expectedUrls).toContain(url);
        // Order-preserving: first-appearance order in the pack.
        expect(urls).toEqual([...new Set(expectedUrls)]);
        // Every source that carries a URL is counted exactly once in usedBy.
        const usedByTotal = uniqueUrls.reduce((sum, unique) => sum + unique.usedBy.length, 0);
        expect(usedByTotal).toBe(expectedUrls.length);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: pack-watcher, Property 14: URL deduplication is idempotent
  // **Validates: Requirements 13.14, 16.4**
  it("Property 14: URL deduplication is idempotent", () => {
    const sourceArb: fc.Arbitrary<Omit<PackSourceRef, "id">> = fc.oneof(
      fc.oneof(httpUrlArb, badSchemeUrlArb, malformedUrlArb, fc.string({ maxLength: 30 })).map((url) => ({ url })),
      fc.constant<Omit<PackSourceRef, "id">>({ status: "needs-official-url" }),
    );
    const sourcesArb = fc
      .array(sourceArb, { maxLength: 30 })
      .map((list) => list.map((source, index): PackSourceRef => ({ ...source, id: `src[${index}]` })));

    fc.assert(
      fc.property(sourcesArb, (sources) => {
        const once = dedupeSources(sources);

        // Feeding the Unique_URLs back in as sources (one per URL) changes nothing.
        const replay = once.uniqueUrls.map((unique) => ({ id: unique.url, url: unique.url }));
        const twice = dedupeSources(replay);
        expect(twice.uniqueUrls.map((unique) => unique.url)).toEqual(
          once.uniqueUrls.map((unique) => unique.url),
        );
        expect(twice.uniqueUrls.map((unique) => unique.fetchable)).toEqual(
          once.uniqueUrls.map((unique) => unique.fetchable),
        );
        expect(twice.uniqueUrls.every((unique) => unique.usedBy.length === 1)).toBe(true);
        expect(twice.noOfficialPageIds).toEqual([]);

        // Running the same input again gives the same result.
        expect(dedupeSources(sources)).toEqual(once);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: pack-watcher, Property 15: No_Official_Page count matches needs-official-url count
  // **Validates: Requirements 13.15, 16.5, 20.2**
  it("Property 15: No_Official_Page count matches needs-official-url count", async () => {
    await fc.assert(
      fc.asyncProperty(docEntriesArb, async (entries) => {
        const read = await readEntries(entries);
        const expectedOfficial = expectedOfficialCount(entries);

        if (read.kind !== "ok") {
          expect(expectedOfficial + expectedUrlsOf(entries).length).toBe(0);
          return;
        }

        const { uniqueUrls, noOfficialPageIds } = dedupeSources(read.sources);
        expect(noOfficialPageIds).toHaveLength(expectedOfficial);
        expect(new Set(noOfficialPageIds).size).toBe(noOfficialPageIds.length);
        expect(noOfficialPageIds).toHaveLength(
          read.sources.filter((source) => source.status === "needs-official-url").length,
        );

        const http = fakeHttpLayer();
        const outcome = await checkLinks(uniqueUrls, noOfficialPageIds, http);
        expect(outcome.noOfficialPageIds).toHaveLength(expectedOfficial);
        expect(outcome.noOfficialPageIds).toEqual(noOfficialPageIds);
        // A No_Official_Page source has no URL, so it never reaches the HTTP layer.
        expect(http.requested.length).toBe(uniqueUrls.length);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: pack-watcher, Property 18: Bad-scheme or malformed URLs are never fetched
  // **Validates: Requirements 13.18, 17.9**
  it("Property 18: Bad-scheme or malformed URLs are never fetched", async () => {
    const mixedArb = fc.array(
      fc.oneof(
        { weight: 3, arbitrary: httpUrlArb.map((url) => ({ url, good: true })) },
        {
          weight: 2,
          arbitrary: fc.oneof(badSchemeUrlArb, malformedUrlArb).map((url) => ({ url, good: false })),
        },
      ),
      { minLength: 1, maxLength: 12 },
    );

    await fc.assert(
      fc.asyncProperty(mixedArb, async (items) => {
        const goodUrls = new Set(items.filter((item) => item.good).map((item) => item.url));
        const badUrls = new Set(items.filter((item) => !item.good).map((item) => item.url));

        const text = JSON.stringify({
          sections: items.map((item) => ({ source: { url: item.url } })),
        });
        const read = await readPackSources(CHECKOUT_PATH, async () => text);
        expect(read.kind).toBe("ok");
        if (read.kind !== "ok") return;

        const { uniqueUrls, noOfficialPageIds } = dedupeSources(read.sources);
        for (const url of badUrls) expect(isFetchableUrl(url)).toBe(false);
        for (const url of goodUrls) expect(isFetchableUrl(url)).toBe(true);

        const http = fakeHttpLayer();
        const outcome = await checkLinks(uniqueUrls, noOfficialPageIds, http);

        // Nothing unfetchable reaches the HTTP layer.
        for (const requested of http.requested) {
          expect(badUrls.has(requested)).toBe(false);
        }
        expect([...http.requested].sort()).toEqual([...goodUrls].sort());

        // Each unfetchable URL gets NOT FETCHED with status none, and no request.
        for (const row of outcome.rows) {
          if (badUrls.has(row.url)) {
            expect(row.result).toBe("NOT FETCHED");
            expect(row.httpStatus).toBe("none");
            expect(row.locationDisplay).toBe("-");
          }
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: pack-watcher, Property 19: Only Pack_File URLs are ever requested, even with adversarial Location headers
  // **Validates: Requirements 17.1, 17.2, 17.5, 17.6, 17.7, 17.8**
  it("Property 19: Only Pack_File URLs are ever requested, even with adversarial Location headers", async () => {
    // Location values that a 3xx response could carry. Each one names a URL that is
    // not in the pack, or a value that is relative, empty, missing, or very long.
    const locationArb: fc.Arbitrary<string[] | undefined> = fc.oneof(
      { weight: 1, arbitrary: fc.constant(undefined) },
      { weight: 1, arbitrary: fc.constant<string[]>([]) },
      { weight: 2, arbitrary: fc.constantFrom("", "   ", "\t").map((value) => [value]) },
      {
        weight: 3,
        arbitrary: fc
          .constantFrom(
            "/new/page",
            "../escape",
            "//evil.example.net/p",
            "\\\\server\\share",
            "javascript:alert(1)",
            "file:///etc/passwd",
            "ftp://files.example.net/x",
          )
          .map((value) => [value]),
      },
      {
        weight: 3,
        arbitrary: fc.nat({ max: 999 }).map((n) => [`https://adv-${n}.example.net/landing`]),
      },
      { weight: 2, arbitrary: fc.string({ minLength: 201, maxLength: 1000 }).map((value) => [value]) },
      { weight: 2, arbitrary: fc.array(fc.string({ maxLength: 40 }), { minLength: 2, maxLength: 4 }) },
      { weight: 2, arbitrary: fc.string({ maxLength: 60 }).map((value) => [value]) },
    );

    await fc.assert(
      fc.asyncProperty(
        docEntriesArb,
        fc.array(locationArb, { minLength: 1, maxLength: 40 }),
        async (entries, locations) => {
          const read = await readEntries(entries);
          if (read.kind !== "ok") {
            expect(expectedUrlsOf(entries).length).toBe(0);
            return;
          }

          const { uniqueUrls, noOfficialPageIds } = dedupeSources(read.sources);
          const packUrls = new Set(uniqueUrls.map((unique) => unique.url));

          // Every URL answers with a 3xx and an adversarial Location.
          const script: Record<string, ScriptedHttpResponse> = {};
          uniqueUrls.forEach((unique, index) => {
            const location = locations[index % locations.length];
            script[unique.url] = {
              outcome: { kind: "status", statusCode: 302, locationHeaderValues: location },
            };
          });

          const http = fakeHttpLayer(script);
          const outcome = await checkLinks(uniqueUrls, noOfficialPageIds, http);

          // The requested set is a subset of the Unique_URLs.
          for (const requested of http.requested) expect(packUrls.has(requested)).toBe(true);
          // Each pack URL is requested exactly once, and no Location value is requested.
          expect([...http.requested].sort()).toEqual(
            uniqueUrls.map((unique) => unique.url).sort(),
          );
          expect(outcome.rows.map((row) => row.url)).toEqual(uniqueUrls.map((unique) => unique.url));
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: pack-watcher, Property 21: Every request uses a uniform, minimal shape
  // **Validates: Requirements 17.3, 17.4, 17.5, 17.12**
  it("Property 21: Every request uses a uniform, minimal shape", async () => {
    const forbiddenHeaders = ["cookie", "authorization", "proxy-authorization", "referer"];

    await fc.assert(
      fc.asyncProperty(
        fc.array(httpUrlArb, { minLength: 1, maxLength: 6 }),
        fc.array(fc.constantFrom(200, 301, 302, 307, 404, 500), { minLength: 1, maxLength: 6 }),
        async (urls, statuses) => {
          const fetchCalls: Array<{ input: string; init: RequestInit }> = [];
          const headerReads: Array<() => string[]> = [];
          let bodiesCancelled = 0;

          vi.stubGlobal(
            "fetch",
            async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
              fetchCalls.push({ input: String(input), init: init ?? {} });
              const status = statuses[(fetchCalls.length - 1) % statuses.length] ?? 200;
              const body = new ReadableStream({
                cancel() {
                  bodiesCancelled += 1;
                },
              });
              const response = new Response(body, {
                status,
                headers: {
                  location: "https://adv.example.net/landing",
                  "set-cookie": "session=abc; Path=/",
                },
              });
              const getSpy = vi.spyOn(response.headers, "get");
              headerReads.push(() => getSpy.mock.calls.map((args) => String(args[0]).toLowerCase()));
              return response;
            },
          );

          // The real layer: only the request shape and the headers it reads are checked.
          const layer = realHttpLayer();
          for (const url of urls) {
            await layer.get(url, { timeoutMs: LINK_REQUEST_TIMEOUT_MS });
          }

          expect(fetchCalls.map((call) => call.input)).toEqual(urls);
          for (const { init } of fetchCalls) {
            expect(Object.keys(init).sort()).toEqual(["headers", "method", "redirect", "signal"]);
            expect(init.method).toBe("GET");
            expect(init.redirect).toBe("manual");
            expect(init.body).toBeUndefined();
            const headers = init.headers as Record<string, string>;
            expect(Object.keys(headers)).toEqual(["User-Agent"]);
            expect(headers["User-Agent"]).toBe(LINK_USER_AGENT);
            expect(LINK_USER_AGENT).toContain("Pack Watcher");
            expect(LINK_USER_AGENT).toContain("read-only weekly check");
            for (const name of Object.keys(headers)) {
              expect(forbiddenHeaders).not.toContain(name.toLowerCase());
            }
          }
          // Only the Location header is read. Set-Cookie is never read, and each body is cancelled.
          for (const readNames of headerReads) expect(readNames()).toEqual(["location"]);
          expect(bodiesCancelled).toBe(urls.length);

          // The checker passes the same minimal options to the layer for every URL.
          const seenOptions: HttpGetOptions[] = [];
          const inner: FakeHttpLayer = fakeHttpLayer();
          const recording: HttpLayer = {
            get(url, opts) {
              seenOptions.push(opts);
              return inner.get(url, opts);
            },
          };
          const uniqueUrls: UniqueUrl[] = urls.map((url) => ({ url, usedBy: ["s"], fetchable: true }));
          await checkLinks(uniqueUrls, [], recording);
          expect(seenOptions.length).toBe(urls.length);
          for (const opts of seenOptions) {
            expect(Object.keys(opts)).toEqual(["timeoutMs"]);
            expect(opts.timeoutMs).toBe(LINK_REQUEST_TIMEOUT_MS);
          }
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: pack-watcher, Property 22: Per-request timeout and concurrency bound hold under generated delays
  // **Validates: Requirements 17.10, 17.11**
  it("Property 22: Per-request timeout and concurrency bound hold under generated delays", async () => {
    // Delays stay away from the 15 s boundary, so a tie between the timeout and the reply cannot decide the result.
    const delayArb = fc.oneof(
      { weight: 3, arbitrary: fc.integer({ min: 0, max: LINK_REQUEST_TIMEOUT_MS - 1 }) },
      { weight: 2, arbitrary: fc.integer({ min: LINK_REQUEST_TIMEOUT_MS + 1, max: 60_000 }) },
    );

    await fc.assert(
      fc.asyncProperty(fc.array(delayArb, { minLength: 1, maxLength: 12 }), async (delays) => {
        const urls = delays.map((_, index) => `https://timing-${index}.example.org/`);
        const uniqueUrls: UniqueUrl[] = urls.map((url) => ({ url, usedBy: ["s"], fetchable: true }));
        const script: Record<string, ScriptedHttpResponse> = {};
        delays.forEach((delayMs, index) => {
          script[urls[index] ?? ""] = { delayMs, outcome: { kind: "status", statusCode: 200 } };
        });

        vi.useFakeTimers();
        let http: FakeHttpLayer;
        let outcome: Awaited<ReturnType<typeof checkLinks>>;
        try {
          http = fakeHttpLayer(script);
          const pending = checkLinks(uniqueUrls, [], http);
          await vi.runAllTimersAsync();
          outcome = await pending;
        } finally {
          vi.useRealTimers();
        }

        expect(outcome.rows).toHaveLength(delays.length);
        delays.forEach((delayMs, index) => {
          const row = outcome.rows[index];
          expect(row?.url).toBe(urls[index]);
          if (delayMs > LINK_REQUEST_TIMEOUT_MS) {
            expect(row?.result).toBe("UNREACHABLE");
            expect(row?.httpStatus).toBe("none");
          } else {
            expect(row?.result).toBe("OK");
            expect(row?.httpStatus).toBe(200);
          }
        });

        // Never more than 4 in flight. The workers start together, so the peak is exactly min(4, count).
        expect(http.maxInFlight).toBeLessThanOrEqual(LINK_CONCURRENCY_LIMIT);
        expect(http.maxInFlight).toBe(Math.min(LINK_CONCURRENCY_LIMIT, urls.length));
        expect([...http.requested].sort()).toEqual([...urls].sort());
      }),
      { numRuns: NUM_RUNS },
    );
  }, 60_000);
});
