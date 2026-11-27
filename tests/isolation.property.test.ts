import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { parseToolOutput } from "../src/parser/outputParser";
import type { ParseResult, SourceKind } from "../src/parser/types";
import {
  renderFreshnessSection,
  renderLinksSection,
  renderReport,
  type FreshnessInput,
} from "../src/report/reportRenderer";
import { fakeHttpLayer, type HttpLayer, type ScriptedHttpResponse } from "../src/links/httpLayer";
import { checkLinks } from "../src/links/linkChecker";
import { dedupeSources } from "../src/links/urlDedupe";
import type { LinkCheckOutcome, PackSourceRef, UniqueUrl } from "../src/links/types";

/**
 * Section isolation (theme f): one failing section does not stop the other.
 * Property 12 checks the Freshness and Links sections of one Report.
 * Property 23 checks the link checker, one URL against the other URLs.
 * Requirements 9.12, 9.13, 20.1, 20.3.
 */

const NUM_RUNS = 200;
/** Timeout used by the link checker in Property 23. Kept short so the runs stay fast. */
const LINK_TIMEOUT_MS = 10;

const dateArb: fc.Arbitrary<string> = fc
  .tuple(
    fc.integer({ min: 2000, max: 2099 }),
    fc.integer({ min: 1, max: 12 }),
    fc.integer({ min: 1, max: 28 }),
  )
  .map(([y, m, d]) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`);

const isoTimestampArb: fc.Arbitrary<string> = fc
  .date({ min: new Date("2000-01-01T00:00:00Z"), max: new Date("2099-12-31T23:59:59Z"), noInvalidDate: true })
  .map((d) => d.toISOString());

// Ids cannot contain ":" because that would clash with the ": asOf " separator in the tool output.
const idArb = fc.stringMatching(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,15}$/);
const kindArb = fc.constantFrom<SourceKind>("meta", "deadline", "step", "contact");

// ---------- Property 12: Freshness and Links sections fail independently ----------

interface FreshnessCase {
  input: FreshnessInput;
  /** The Freshness_Status value the Report must show, written out here by hand. */
  status: string;
}

interface LinksCase {
  outcome: LinkCheckOutcome;
}

/** A successful freshness check: a valid tool output that parses to one or more rows. */
const successfulFreshnessArb: fc.Arbitrary<FreshnessCase> = fc
  .array(
    fc.record({
      kind: kindArb,
      id: idArb,
      days: fc.integer({ min: 0, max: 3000 }),
      status: fc.constantFrom<"fresh" | "STALE">("fresh", "STALE"),
    }),
    { minLength: 1, maxLength: 8 },
  )
  .map((rows): FreshnessCase => {
    const stale = rows.filter((r) => r.status === "STALE").length;
    const text = [
      "check_deadlines: IN as of 2026-06-01",
      ...rows.map((r) => `${r.kind} ${r.id}: asOf 2026-01-15, ${r.days} days old, ${r.status}`),
      `Summary: ${stale} of ${rows.length} sources older than 90 days.`,
    ].join("\n");
    const parsed = parseToolOutput(text);
    if (parsed.kind !== "parsed") {
      throw new Error(`generated success output did not parse: ${parsed.kind}`);
    }
    return { input: parsed, status: "ok" };
  });

/** Every freshness failure cause: Requirement 9 criteria 1 to 6, plus the Requirement 4 checkout failures. */
const failedFreshnessArb: fc.Arbitrary<FreshnessCase> = fc.oneof(
  fc.constant<FreshnessCase>({ input: { kind: "tool-unavailable" }, status: "failed: tool unavailable" }),
  fc.string().map((message): FreshnessCase => ({
    input: { kind: "tool-error", message },
    status: "failed: tool error",
  })),
  fc.constant<FreshnessCase>({ input: { kind: "empty-output" }, status: "failed: empty output" }),
  fc.string().map((tail): FreshnessCase => ({
    input: parseToolOutput(`check_deadlines: E-PACK-INVALID${tail}`),
    status: "failed: pack invalid",
  })),
  fc
    .record({ reason: fc.string(), offendingLine: fc.string(), lineNumber: fc.nat() })
    .map((f): FreshnessCase => ({
      input: { kind: "parse-failure", ...f },
      status: "failed: malformed output",
    })),
  fc.constant<FreshnessCase>({
    input: parseToolOutput("check_deadlines: IN as of 2026-06-01\nSummary: 0 of 0 sources older than 90 days."),
    status: "failed: no sources found",
  }),
  fc.constant<FreshnessCase>({
    input: { kind: "checkout-not-configured" },
    status: "failed: checkout path not configured",
  }),
  fc.string().map((path): FreshnessCase => ({
    input: { kind: "checkout-not-found", path },
    status: "failed: checkout path not found",
  })),
  fc.string().map((message): FreshnessCase => ({
    input: { kind: "permission-denied", message },
    status: "failed: permission denied",
  })),
);

const freshnessCaseArb: fc.Arbitrary<FreshnessCase> = fc.oneof(
  { weight: 2, arbitrary: successfulFreshnessArb },
  { weight: 3, arbitrary: failedFreshnessArb },
);

const LINK_RESULTS = ["OK", "REDIRECT", "BROKEN", "UNREACHABLE", "NOT FETCHED"] as const;

/** A completed Link_Check (Links_Status ok) with a mix of row results. */
const completedLinksArb: fc.Arbitrary<LinksCase> = fc
  .array(
    fc.record({
      url: fc.webUrl(),
      usedBy: fc.array(idArb, { maxLength: 3 }),
      httpStatus: fc.oneof(fc.integer({ min: 100, max: 599 }), fc.constant("none" as const)),
      result: fc.constantFrom(...LINK_RESULTS),
      locationDisplay: fc.string(),
    }),
    { maxLength: 8 },
  )
  .chain((rows) =>
    fc.array(idArb, { maxLength: 3 }).map((noOfficialPageIds): LinksCase => {
      const count = (r: (typeof LINK_RESULTS)[number]) => rows.filter((row) => row.result === r).length;
      return {
        outcome: {
          status: "ok",
          rows,
          noOfficialPageIds,
          counts: {
            OK: count("OK"),
            REDIRECT: count("REDIRECT"),
            BROKEN: count("BROKEN"),
            UNREACHABLE: count("UNREACHABLE"),
            NOT_FETCHED: count("NOT FETCHED"),
          },
        },
      };
    }),
  );

/** Every Link_Check failure cause: Requirement 16 criteria 6 to 9 and 11, plus Requirement 20 criterion 4. */
const LINK_FAILURE_STATUSES = [
  "failed: pack file not found",
  "failed: pack file unreadable",
  "failed: pack file not readable by the sandbox",
  "failed: pack file invalid JSON",
  "failed: no sources found",
  "failed: permission denied",
] as const;

const failedLinksArb: fc.Arbitrary<LinksCase> = fc
  .tuple(fc.constantFrom(...LINK_FAILURE_STATUSES), fc.string())
  .map(([status, detail]): LinksCase => ({
    outcome: {
      status,
      detail,
      rows: [],
      noOfficialPageIds: [],
      counts: { OK: 0, REDIRECT: 0, BROKEN: 0, UNREACHABLE: 0, NOT_FETCHED: 0 },
    },
  }));

const linksCaseArb: fc.Arbitrary<LinksCase> = fc.oneof(
  { weight: 2, arbitrary: completedLinksArb },
  { weight: 3, arbitrary: failedLinksArb },
);

describe("Section isolation: freshness and links (Property 12)", () => {
  // Feature: pack-watcher, Property 12: Freshness and Links sections fail independently
  // **Validates: Requirements 9.12, 9.13**
  it("Property 12: each section keeps its own status and content whatever the other section's outcome", () => {
    fc.assert(
      fc.property(freshnessCaseArb, linksCaseArb, dateArb, isoTimestampArb, (freshness, links, runDate, generatedAt) => {
        const report = renderReport({
          runDate,
          generatedAt,
          freshness: freshness.input,
          links: links.outcome,
        });

        // Each section's own status appears in the Report, with the value written out by hand.
        expect(report).toContain(`Freshness_Status: ${freshness.status}`);
        expect(report).toContain(`Links_Status: ${links.outcome.status}`);

        // Each section's own content is present, whatever the other section did.
        const freshnessText = renderFreshnessSection(freshness.input);
        const linksText = renderLinksSection(links.outcome);
        expect(report).toContain(freshnessText);
        expect(report).toContain(linksText);
        expect(report.indexOf(freshnessText)).toBeLessThan(report.indexOf(linksText));
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: pack-watcher, Property 12: Freshness and Links sections fail independently
  // (the Links section text does not depend on the freshness outcome, and the reverse)
  // **Validates: Requirements 9.12, 9.13**
  it("Property 12: the Freshness section text is the same whichever Links outcome is rendered, and the reverse", () => {
    fc.assert(
      fc.property(freshnessCaseArb, freshnessCaseArb, linksCaseArb, linksCaseArb, dateArb, isoTimestampArb,
        (freshA, freshB, linksA, linksB, runDate, generatedAt) => {
          const baseA = { runDate, generatedAt };
          const withLinksA = renderReport({ ...baseA, freshness: freshA.input, links: linksA.outcome });
          const withLinksB = renderReport({ ...baseA, freshness: freshA.input, links: linksB.outcome });
          expect(withLinksA).toContain(renderFreshnessSection(freshA.input));
          expect(withLinksB).toContain(renderFreshnessSection(freshA.input));

          const withFreshA = renderReport({ ...baseA, freshness: freshA.input, links: linksA.outcome });
          const withFreshB = renderReport({ ...baseA, freshness: freshB.input, links: linksA.outcome });
          expect(withFreshA).toContain(renderLinksSection(linksA.outcome));
          expect(withFreshB).toContain(renderLinksSection(linksA.outcome));
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });
});

// ---------- Property 23: One failing URL never stops the others ----------

/** What one URL's request does in a generated run. */
type UrlOutcome =
  | { type: "status"; code: number }
  | { type: "timeout" }
  | { type: "network-error" }
  | { type: "no-status-code" }
  | { type: "reject" }
  | { type: "throw" }
  | { type: "hang" }
  | { type: "slow" };

const failingOutcomeArb: fc.Arbitrary<UrlOutcome> = fc.constantFrom<UrlOutcome>(
  { type: "timeout" },
  { type: "network-error" },
  { type: "no-status-code" },
  { type: "reject" },
  { type: "throw" },
  { type: "hang" },
  { type: "slow" },
);

const urlOutcomeArb: fc.Arbitrary<UrlOutcome> = fc.oneof(
  { weight: 3, arbitrary: fc.integer({ min: 100, max: 599 }).map((code): UrlOutcome => ({ type: "status", code })) },
  { weight: 4, arbitrary: failingOutcomeArb },
);

/** The scripted reply that the fake layer gives for one outcome. throw and hang are handled by the wrapper. */
function scriptFor(outcome: UrlOutcome): ScriptedHttpResponse {
  switch (outcome.type) {
    case "status":
      return { outcome: { kind: "status", statusCode: outcome.code } };
    case "timeout":
      return { outcome: { kind: "timeout" } };
    case "network-error":
      return { outcome: { kind: "network-error" } };
    case "no-status-code":
      return { outcome: { kind: "status" } };
    case "reject":
      return { error: new Error("unexpected failure inside the HTTP layer") };
    case "slow":
      return { delayMs: LINK_TIMEOUT_MS * 3 };
    case "throw":
    case "hang":
      return {};
  }
}

/**
 * The fake HTTP layer, with two extra failure modes that the fake cannot express by itself:
 * a synchronous throw from `get`, and a request that never settles, so the link checker's own
 * timeout has to end it. Every request is recorded in `attempted`, including the ones that fail.
 */
function layerFor(outcomes: ReadonlyMap<string, UrlOutcome>, attempted: string[]): HttpLayer {
  const script: Record<string, ScriptedHttpResponse> = {};
  for (const [url, outcome] of outcomes) script[url] = scriptFor(outcome);
  const fake = fakeHttpLayer(script);
  return {
    get(url, opts) {
      attempted.push(url);
      const outcome = outcomes.get(url);
      if (outcome?.type === "throw") throw new Error("synchronous failure while starting the request");
      if (outcome?.type === "hang") return new Promise<never>(() => undefined);
      return fake.get(url, opts);
    },
  };
}

/** Sources for one run: a small pool of fetchable URLs, plus two unfetchable ones, with repeats. */
const sourcesArb: fc.Arbitrary<{ sources: PackSourceRef[]; fetchableUrls: string[] }> = fc
  .array(fc.webUrl({ validSchemes: ["https"] }), { minLength: 1, maxLength: 8 })
  .chain((pool) =>
    fc
      .array(
        fc.record({
          id: idArb,
          url: fc.constantFrom(...pool, "ftp://files.example.org/x", "not a url"),
        }),
        { minLength: 1, maxLength: 12 },
      )
      .map((entries) => ({
        sources: entries.map((e): PackSourceRef => ({ id: e.id, url: e.url })),
        fetchableUrls: pool,
      })),
  );

function expectedRow(unique: UniqueUrl, outcome: UrlOutcome | undefined): {
  httpStatus: number | "none";
  result: string;
  locationDisplay: string;
} {
  if (!unique.fetchable) return { httpStatus: "none", result: "NOT FETCHED", locationDisplay: "-" };
  if (outcome?.type === "status") {
    const code = outcome.code;
    if (code >= 200 && code <= 299) return { httpStatus: code, result: "OK", locationDisplay: "-" };
    if (code >= 300 && code <= 399) {
      return { httpStatus: code, result: "REDIRECT", locationDisplay: "(no Location header)" };
    }
    return { httpStatus: code, result: "BROKEN", locationDisplay: "-" };
  }
  return { httpStatus: "none", result: "UNREACHABLE", locationDisplay: "-" };
}

describe("Section isolation: one URL against the others (Property 23)", () => {
  // Feature: pack-watcher, Property 23: One failing URL never stops the others
  // **Validates: Requirements 20.1, 20.3**
  it("Property 23: every Unique_URL gets exactly one row, and failing URLs are UNREACHABLE with status none", async () => {
    await fc.assert(
      fc.asyncProperty(
        sourcesArb,
        fc.array(urlOutcomeArb, { minLength: 12, maxLength: 12 }),
        async ({ sources }, outcomeList) => {
          const { uniqueUrls, noOfficialPageIds } = dedupeSources(sources);

          // Give each fetchable Unique_URL one generated outcome, in first-appearance order.
          const outcomes = new Map<string, UrlOutcome>();
          uniqueUrls.forEach((unique, index) => {
            const outcome = outcomeList[index];
            if (unique.fetchable && outcome !== undefined) outcomes.set(unique.url, outcome);
          });

          const attempted: string[] = [];
          const http = layerFor(outcomes, attempted);
          const result = await checkLinks(uniqueUrls, noOfficialPageIds, http, { timeoutMs: LINK_TIMEOUT_MS });

          // One row for every Unique_URL, in the same order.
          expect(result.status).toBe("ok");
          expect(result.rows).toHaveLength(uniqueUrls.length);
          expect(result.rows.map((r) => r.url)).toEqual(uniqueUrls.map((u) => u.url));

          // Each row has the expected result, and the used-by list of its URL.
          uniqueUrls.forEach((unique, index) => {
            const row = result.rows[index];
            expect(row).toBeDefined();
            if (!row) return;
            const expected = expectedRow(unique, outcomes.get(unique.url));
            expect(row.httpStatus).toBe(expected.httpStatus);
            expect(row.result).toBe(expected.result);
            expect(row.locationDisplay).toBe(expected.locationDisplay);
            expect(row.usedBy).toEqual(unique.usedBy);
          });

          // Every fetchable URL was attempted once, including the ones that failed.
          const fetchable = uniqueUrls.filter((u) => u.fetchable).map((u) => u.url);
          expect([...attempted].sort()).toEqual([...fetchable].sort());

          // The counts add up to the number of rows.
          const c = result.counts;
          expect(c.OK + c.REDIRECT + c.BROKEN + c.UNREACHABLE + c.NOT_FETCHED).toBe(uniqueUrls.length);
        },
      ),
      { numRuns: 100 },
    );
  }, 120_000);
});
