import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { fakeHttpLayer, type ScriptedHttpResponse } from "../src/links/httpLayer";
import { classifyOutcome } from "../src/links/linkClassifier";
import { checkLinks } from "../src/links/linkChecker";
import { LOCATION_DISPLAY_LIMIT, locationDisplay } from "../src/links/locationDisplay";
import type { HttpOutcome, LinkResult, PackSourceRef } from "../src/links/types";
import { dedupeSources } from "../src/links/urlDedupe";
import type { ParsedOutput } from "../src/parser/types";
import { renderReport } from "../src/report/reportRenderer";

/**
 * Property-based tests for the link classification theme (theme d).
 * Covers Properties 16, 17, 20 and 24. Requests go only to the fake HTTP layer.
 */

const NUM_RUNS = 200;
const ORIGIN = "https://official.example.org/";

// ---------- Shared generators ----------

/** Characters that stress the Location display: pipes, backticks, controls, backslashes, non-ASCII. */
const hostileChars = [
  "a", "Z", "/", "?", "=", "&", "|", "`", "\\", " ", "\t", "\n", "\r",
  "\u0000", "\u001b", "\u007f", "\u0085", "é", "😀",
];

/** A Location_Value: plain text, hostile text, or text near the 200-character display limit. */
const locationValueArb: fc.Arbitrary<string> = fc.oneof(
  { weight: 2, arbitrary: fc.string({ maxLength: 40 }) },
  { weight: 2, arbitrary: fc.array(fc.constantFrom(...hostileChars), { maxLength: 40 }).map((a) => a.join("")) },
  {
    weight: 1,
    arbitrary: fc.array(fc.constantFrom(...hostileChars), { minLength: 190, maxLength: 320 }).map((a) => a.join("")),
  },
);

const headersArb: fc.Arbitrary<string[] | undefined> = fc.option(fc.array(locationValueArb, { maxLength: 3 }), {
  nil: undefined,
});

/** Any status code: the HTTP range 0 to 599 plus out-of-range values. */
const statusCodeArb: fc.Arbitrary<number> = fc.oneof(
  { weight: 4, arbitrary: fc.integer({ min: 0, max: 599 }) },
  { weight: 1, arbitrary: fc.constantFrom(-1, 600, 601, 999, 1000, 100000, -100000) },
  { weight: 1, arbitrary: fc.integer({ min: 600, max: 100000 }) },
);

const statusOutcomeArb: fc.Arbitrary<HttpOutcome> = fc.record({
  kind: fc.constant("status" as const),
  statusCode: statusCodeArb,
  locationHeaderValues: headersArb,
});

/** Failure outcomes. A stray status code or Location must not change the result. */
const failureOutcomeArb: fc.Arbitrary<HttpOutcome> = fc.record({
  kind: fc.constantFrom("timeout" as const, "network-error" as const),
  statusCode: fc.option(fc.integer({ min: 0, max: 599 }), { nil: undefined }),
  locationHeaderValues: headersArb,
});

const outcomeArb: fc.Arbitrary<HttpOutcome> = fc.oneof(statusOutcomeArb, failureOutcomeArb);

/** The expected classification, written from the requirements, not from the implementation. */
function expectedClassification(outcome: HttpOutcome): { httpStatus: number | "none"; result: LinkResult } {
  if (outcome.kind !== "status") return { httpStatus: "none", result: "UNREACHABLE" };
  const code = outcome.statusCode ?? Number.NaN;
  if (code >= 200 && code <= 299) return { httpStatus: code, result: "OK" };
  if (code >= 300 && code <= 399) return { httpStatus: code, result: "REDIRECT" };
  return { httpStatus: code, result: "BROKEN" };
}

/** Splits one Markdown table row into cells. Escaped pipes (`\|`) do not split. */
function splitCells(line: string): string[] {
  const inner = line.replace(/^\| /, "").replace(/ \|$/, "");
  return inner.split(/(?<!\\)\|/).map((cell) => cell.trim());
}

/** Reads the Links_Table body rows (after the header and separator lines) from a Report. */
function parseLinksTable(text: string): string[][] {
  const lines = text.split("\n");
  const header = lines.indexOf("| URL | HTTP status | result | Location | used by |");
  expect(header).toBeGreaterThanOrEqual(0);
  const rows: string[][] = [];
  for (let i = header + 2; i < lines.length && (lines[i] ?? "").startsWith("| "); i++) {
    rows.push(splitCells(lines[i] ?? ""));
  }
  return rows;
}

const UNESCAPED_PIPE = /(?<!\\)\|/;
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

/** The text a Location value must show as: pipes escaped, backticks to apostrophes, controls to "?". */
function displayTransform(value: string): string {
  return value.replace(/`/g, "'").replace(/[\u0000-\u001f\u007f-\u009f]/gu, "?").replace(/\|/g, "\\|");
}

// ---------- Property 16 ----------

describe("Property 16: classification", () => {
  // Feature: pack-watcher, Property 16: Classification is a total, deterministic function of the outcome
  // Validates: Requirements 13.16, 18.1, 18.2, 18.3, 18.4, 18.5, 18.6
  it("returns exactly one Link_Result per outcome, the same one on every call, and matches the rule for 200-299, 300-399, other codes and failures", () => {
    fc.assert(
      fc.property(outcomeArb, (outcome) => {
        const first = classifyOutcome(outcome);
        const second = classifyOutcome(outcome);
        expect(second).toEqual(first);
        expect(first).toEqual(expectedClassification(outcome));
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: pack-watcher, Property 16: Classification is a total, deterministic function of the outcome
  // Validates: Requirements 13.16, 18.1, 18.2, 18.3, 18.4, 18.5, 18.6
  it("gives the same row through the link checker, with one request per URL and no other request", async () => {
    const url = `${ORIGIN}p`;
    await fc.assert(
      fc.asyncProperty(outcomeArb, async (outcome) => {
        const http = fakeHttpLayer({ [url]: { outcome } });
        const links = await checkLinks([{ url, usedBy: ["s1"], fetchable: true }], [], http);
        const expected = expectedClassification(outcome);
        expect(links.rows).toHaveLength(1);
        expect(links.rows[0]).toMatchObject({ httpStatus: expected.httpStatus, result: expected.result });
        expect(http.requested).toEqual([url]);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});

// ---------- Property 17 ----------

const FETCHABLE_PREFIX = ORIGIN;
const NOT_FETCHABLE_URLS = ["ftp://files.example.org/f", "not a url", "mailto:x@example.org"];
const idArb: fc.Arbitrary<string> = fc.stringMatching(/^[A-Za-z][A-Za-z0-9_.|-]{0,14}$/);
const esc = (text: string): string => text.replace(/\|/g, "\\|");
const code = (text: string): string => `\`${esc(text)}\``;

interface Scenario {
  pool: string[];
  sources: PackSourceRef[];
  responses: ScriptedHttpResponse[];
}

const responseArb: fc.Arbitrary<ScriptedHttpResponse> = fc.oneof(
  {
    weight: 6,
    arbitrary: fc
      .tuple(fc.integer({ min: 200, max: 599 }), headersArb)
      .map(([statusCode, locationHeaderValues]) => ({
        outcome: { kind: "status" as const, statusCode, locationHeaderValues },
      })),
  },
  {
    weight: 1,
    arbitrary: fc.integer({ min: 0, max: 199 }).map((statusCode) => ({ outcome: { kind: "status" as const, statusCode } })),
  },
  {
    weight: 1,
    arbitrary: fc.constantFrom<HttpOutcome>({ kind: "timeout" }, { kind: "network-error" }).map((outcome) => ({ outcome })),
  },
  { weight: 1, arbitrary: fc.constant({ error: new Error("unexpected failure") }) },
);

const poolArb: fc.Arbitrary<string[]> = fc
  .tuple(
    fc.uniqueArray(fc.stringMatching(/^[a-z0-9|._\/-]{1,12}$/), { minLength: 1, maxLength: 8 }),
    fc.subarray(NOT_FETCHABLE_URLS),
  )
  .map(([segments, others]) => [...segments.map((segment) => `${FETCHABLE_PREFIX}${segment}`), ...others]);

const scenarioArb: fc.Arbitrary<Scenario> = poolArb.chain((pool) =>
  fc
    .tuple(
      fc.array(
        fc.oneof(
          {
            weight: 5,
            arbitrary: fc
              .tuple(idArb, fc.constantFrom(...pool))
              .map(([id, url]): PackSourceRef => ({ id, url })),
          },
          {
            weight: 1,
            arbitrary: idArb.map((id): PackSourceRef => ({ id, status: "needs-official-url" })),
          },
        ),
        { maxLength: 15 },
      ),
      fc.array(responseArb, { minLength: pool.length, maxLength: pool.length }),
    )
    .map(([sources, responses]) => ({ pool, sources, responses })),
);

const FRESHNESS: ParsedOutput = {
  kind: "parsed",
  country: "IN",
  asOfDate: "2026-06-01",
  rows: [{ kind: "meta", id: "ncpi-overview", asOf: "2026-05-20", daysOld: 12, status: "fresh" }],
  summary: { staleCount: 0, totalCount: 1 },
};

describe("Property 17: Links_Table structure and summary counts", () => {
  // Feature: pack-watcher, Property 17: Links_Table is structurally consistent and its summary counts total correctly
  // Validates: Requirements 13.17, 19.2, 19.3, 19.4, 19.5, 19.6
  it("has one row per Unique_URL in first-appearance order, equal cell counts, correct used-by lists, and summary counts that total correctly", async () => {
    await fc.assert(
      fc.asyncProperty(scenarioArb, async ({ pool, sources, responses }) => {
        const script: Record<string, ScriptedHttpResponse> = {};
        pool.forEach((url, i) => {
          const response = responses[i];
          if (response) script[url] = response;
        });
        const http = fakeHttpLayer(script);
        const { uniqueUrls, noOfficialPageIds } = dedupeSources(sources);
        const links = await checkLinks(uniqueUrls, noOfficialPageIds, http);

        // Oracles built from the generated input, not from the implementation.
        const expectedUrls = [...new Set(sources.flatMap((s) => (s.url === undefined ? [] : [s.url])))];
        const expectedNoOfficial = sources.flatMap((s) => (s.status === "needs-official-url" ? [s.id] : []));
        const expectedRows = expectedUrls.map((url) => {
          const usedBy = sources.flatMap((s) => (s.url === url ? [s.id] : []));
          if (!url.startsWith(FETCHABLE_PREFIX)) {
            return { url, usedBy, httpStatus: "none", result: "NOT FETCHED" as LinkResult };
          }
          const response = script[url];
          if (!response) throw new Error(`no scripted response for ${url}`);
          const expected = response.error
            ? { httpStatus: "none" as const, result: "UNREACHABLE" as LinkResult }
            : expectedClassification(response.outcome ?? { kind: "status", statusCode: 200 });
          return { url, usedBy, ...expected };
        });

        const text = renderReport({
          runDate: "2026-06-01",
          generatedAt: "2026-06-01T03:30:00.000Z",
          freshness: FRESHNESS,
          links,
        });

        // One row per Unique_URL, in pack order, with the same cell count on every row.
        const table = parseLinksTable(text);
        expect(table).toHaveLength(expectedUrls.length);
        table.forEach((cells, i) => {
          const exp = expectedRows[i];
          if (!exp) throw new Error(`missing expected row ${i}`);
          expect(cells).toHaveLength(5);
          expect(cells[0]).toBe(code(exp.url));
          expect(cells[1]).toBe(String(exp.httpStatus));
          expect(cells[2]).toBe(exp.result);
          expect(cells[3]).toBe(links.rows[i]?.locationDisplay);
          if (exp.result !== "REDIRECT") expect(cells[3]).toBe("-");
          expect(cells[4]).toBe(exp.usedBy.map(code).join(", "));
        });

        // Each URL is requested at most once, and only fetchable URLs are requested.
        const fetchable = expectedUrls.filter((url) => url.startsWith(FETCHABLE_PREFIX));
        expect([...http.requested].sort()).toEqual([...fetchable].sort());

        // Summary line counts, checked against the table and the No_Official_Page list.
        const summaryLine = text.split("\n").find((line) => line.startsWith("Links: ")) ?? "";
        const match = /^Links: (\d+) OK, (\d+) REDIRECT, (\d+) BROKEN, (\d+) UNREACHABLE, (\d+) NOT FETCHED, (\d+) no official page\.$/.exec(
          summaryLine,
        );
        expect(match).not.toBeNull();
        const [, ok, redirect, broken, unreachable, notFetched, noOfficial] = (match ?? []).map(Number);
        const tally = (label: string): number => table.filter((cells) => cells[2] === label).length;
        expect(ok).toBe(tally("OK"));
        expect(redirect).toBe(tally("REDIRECT"));
        expect(broken).toBe(tally("BROKEN"));
        expect(unreachable).toBe(tally("UNREACHABLE"));
        expect(notFetched).toBe(tally("NOT FETCHED"));
        expect(noOfficial).toBe(expectedNoOfficial.length);
        expect((ok ?? 0) + (redirect ?? 0) + (broken ?? 0) + (unreachable ?? 0) + (notFetched ?? 0)).toBe(
          expectedUrls.length,
        );
        expect((ok ?? 0) + (redirect ?? 0) + (broken ?? 0) + (unreachable ?? 0) + (notFetched ?? 0) + (noOfficial ?? 0)).toBe(
          expectedUrls.length + expectedNoOfficial.length,
        );

        // The No official page list has one item per No_Official_Page source, in pack order.
        const lines = text.split("\n");
        const headingIndex = lines.indexOf("### No official page");
        const items = lines.slice(headingIndex + 1).filter((line) => line.startsWith("- ")).map((line) => line.slice(2));
        expect(items).toEqual(expectedNoOfficial.map((id) => `\`${id}\``));
        if (expectedNoOfficial.length === 0) expect(text).toContain("### No official page\n\nNone.");
      }),
      { numRuns: NUM_RUNS },
    );
  });
});

// ---------- Property 20 ----------

describe("Property 20: Location_Display", () => {
  const resultArb = fc.constantFrom<LinkResult>("OK", "REDIRECT", "BROKEN", "UNREACHABLE", "NOT FETCHED");

  // Feature: pack-watcher, Property 20: Location_Display is stable, safe, and idempotent
  // Validates: Requirements 13.22, 19.9, 19.10, 19.11, 19.12, 19.13, 19.14, 19.15, 19.16
  it("is stable, safe, and keeps the table row intact for every generated Location value", () => {
    fc.assert(
      fc.property(resultArb, headersArb, (result, headers) => {
        const before = headers === undefined ? undefined : [...headers];
        const first = locationDisplay(result, headers);
        expect(locationDisplay(result, headers)).toBe(first);
        expect(headers).toEqual(before);

        // Rows that are not REDIRECT show "-".
        if (result !== "REDIRECT") {
          expect(first).toBe("-");
          return;
        }
        if (headers === undefined || headers.length === 0) {
          expect(first).toBe("(no Location header)");
          return;
        }
        const value = headers[0] ?? "";
        if (value.trim() === "") {
          expect(first).toBe("(empty Location header)");
          return;
        }

        // Only the first Location header is shown.
        if (headers.length > 1) expect(first).toBe(locationDisplay(result, [value]));

        // Inline code with no backtick, control character, unescaped pipe, or broken surrogate inside.
        expect(first.startsWith("`") && first.endsWith("`")).toBe(true);
        const body = first.slice(1, -1);
        expect(body).not.toContain("`");
        expect(body).not.toMatch(CONTROL);
        expect(body).not.toMatch(UNESCAPED_PIPE);
        expect(body).not.toMatch(LONE_SURROGATE);

        // Truncation at 200 characters (code points), with the suffix that gives the full length.
        const points = Array.from(value);
        if (points.length <= LOCATION_DISPLAY_LIMIT) {
          expect(body).toBe(displayTransform(value));
          expect(body).not.toContain("(truncated,");
        } else {
          const suffix = ` ... (truncated, ${points.length} characters)`;
          expect(body).toBe(displayTransform(points.slice(0, LOCATION_DISPLAY_LIMIT).join("")) + suffix);
        }

        // Placed in a table row, the value stays in the Location cell and the row keeps five cells.
        const row = `| \`https://official.example.org/p\` | 301 | ${result} | ${first} | \`s1\` |`;
        const cells = splitCells(row);
        expect(cells).toHaveLength(5);
        expect(cells[3]).toBe(first);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});

// ---------- Property 24 ----------

describe("Property 24: Links_Status is ok when the check completes", () => {
  // Feature: pack-watcher, Property 24: Links_Status is "ok" whenever the check itself ran to completion
  // Validates: Requirements 20.5, 20.6, 18.6
  it("reports Links_Status ok for any mix of OK, REDIRECT, BROKEN and UNREACHABLE results", async () => {
    const mixedResponseArb: fc.Arbitrary<ScriptedHttpResponse> = fc.oneof(
      { weight: 4, arbitrary: responseArb },
      // A reply that arrives after the per-request timeout ends as UNREACHABLE.
      { weight: 1, arbitrary: fc.constant({ delayMs: 5, outcome: { kind: "status" as const, statusCode: 200 } }) },
    );

    await fc.assert(
      fc.asyncProperty(
        fc.array(mixedResponseArb, { maxLength: 10 }),
        fc.array(idArb, { maxLength: 3 }),
        async (responses, contactIds) => {
          const sources: PackSourceRef[] = [
            ...responses.map((_, i) => ({ id: `s${i}`, url: `${FETCHABLE_PREFIX}r${i}` })),
            { id: "ftp-source", url: "ftp://files.example.org/f" },
            ...contactIds.map((id) => ({ id, status: "needs-official-url" as const })),
          ];
          const script: Record<string, ScriptedHttpResponse> = {};
          responses.forEach((response, i) => {
            script[`${FETCHABLE_PREFIX}r${i}`] = response;
          });
          const http = fakeHttpLayer(script);
          const { uniqueUrls, noOfficialPageIds } = dedupeSources(sources);

          const links = await checkLinks(uniqueUrls, noOfficialPageIds, http, { timeoutMs: 1 });

          expect(links.status).toBe("ok");
          const text = renderReport({
            runDate: "2026-06-01",
            generatedAt: "2026-06-01T03:30:00.000Z",
            freshness: FRESHNESS,
            links,
          });
          expect(text.split("\n").filter((line) => line.startsWith("Links_Status: "))).toEqual([
            "Links_Status: ok",
          ]);
          expect(text).not.toMatch(/Links_Status: (failed|skipped)/);
          expect(text).toMatch(/^Links: \d+ OK, \d+ REDIRECT, \d+ BROKEN, \d+ UNREACHABLE, \d+ NOT FETCHED, \d+ no official page\.$/m);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });
});
