import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { parseToolOutput } from "../src/parser/outputParser";
import {
  renderReport,
  type FreshnessInput,
  type RunFailure,
} from "../src/report/reportRenderer";
import type { FreshnessStatus, ParseResult, ReportRow, SourceKind } from "../src/parser/types";
import type { LinkCheckOutcome, LinkCheckRow, LinkResult } from "../src/links/types";

/**
 * Property-based tests for "status copied from the tool" (theme b).
 * Pack Watcher never recomputes freshness. These tests generate Source_Lines whose stated
 * status contradicts a 90-day rule (for example "fresh" at 200 days old, or "STALE" at 10 days old)
 * and check that the parser and the renderer keep the stated status.
 * Requirements 6.2, 6.4, 6.5, 7.1 to 7.4, 8.4 to 8.6, 8.9, 8.10, 13.3.
 */

const NUM_RUNS = 200;
/** The tool calls a source STALE when it is older than 90 days. Pack Watcher never uses this value. */
const STALE_AFTER_DAYS = 90;
const MAX_DAYS = 5000;

// ---------- Generators ----------

const kindArb = fc.constantFrom<SourceKind>("meta", "deadline", "step", "contact");

// Ids cannot contain ":" (it would clash with ": asOf "), commas, or line breaks.
const idArb = fc.stringMatching(/^[A-Za-z0-9][A-Za-z0-9 _./-]{0,29}$/);
// The renderer must escape "|" in ids so the table keeps its columns, so ids may contain it here.
const idWithPipeArb = fc.stringMatching(/^[A-Za-z0-9][A-Za-z0-9 _./|-]{0,29}$/);

const pad2 = (n: number): string => String(n).padStart(2, "0");
const dateArb: fc.Arbitrary<string> = fc
  .tuple(
    fc.integer({ min: 2000, max: 2099 }),
    fc.integer({ min: 1, max: 12 }),
    fc.integer({ min: 1, max: 28 }),
  )
  .map(([y, m, d]) => `${y}-${pad2(m)}-${pad2(d)}`);

const isoTimestampArb: fc.Arbitrary<string> = fc
  .date({ min: new Date("2000-01-01T00:00:00Z"), max: new Date("2099-12-31T23:59:59Z"), noInvalidDate: true })
  .map((d) => d.toISOString());

function readableRowArb(
  days: fc.Arbitrary<number>,
  status: FreshnessStatus,
  id: fc.Arbitrary<string> = idArb,
): fc.Arbitrary<ReportRow> {
  return fc
    .tuple(kindArb, id, dateArb, days)
    .map(([kind, rowId, asOf, daysOld]) => ({ kind, id: rowId, asOf, daysOld, status }));
}

/** Rows whose status agrees with the 90-day rule. */
const consistentRowArb: fc.Arbitrary<ReportRow> = fc.oneof(
  readableRowArb(fc.integer({ min: 0, max: STALE_AFTER_DAYS }), "fresh"),
  readableRowArb(fc.integer({ min: STALE_AFTER_DAYS + 1, max: MAX_DAYS }), "STALE"),
);

/** Rows whose stated status contradicts the 90-day rule. The parser and renderer must keep them. */
const contradictoryRowArb: fc.Arbitrary<ReportRow> = fc.oneof(
  // "fresh" at 91 to 5000 days old
  readableRowArb(fc.integer({ min: STALE_AFTER_DAYS + 1, max: MAX_DAYS }), "fresh"),
  // "STALE" at 0 to 90 days old
  readableRowArb(fc.integer({ min: 0, max: STALE_AFTER_DAYS }), "STALE"),
);

const unreadableRowArb: fc.Arbitrary<ReportRow> = fc
  .tuple(kindArb, idArb)
  .map(([kind, id]) => ({ kind, id, asOf: "unreadable", daysOld: null, status: "STALE" }));

const rowsArb = (min: number, max: number, id: fc.Arbitrary<string> = idArb) =>
  fc.array(
    fc.oneof(
      { weight: 4, arbitrary: contradictoryRowArb },
      { weight: 3, arbitrary: consistentRowArb },
      { weight: 2, arbitrary: unreadableRowArb },
    ),
    { minLength: min, maxLength: max },
  );

// ---------- Independent text builders (the parser is tested on its own, not through the printer) ----------

function rowLine(row: ReportRow): string {
  if (row.asOf === "unreadable") return `${row.kind} ${row.id}: asOf unreadable, STALE`;
  return `${row.kind} ${row.id}: asOf ${row.asOf}, ${row.daysOld} days old, ${row.status}`;
}

function toolTextFor(rows: ReportRow[]): string {
  const stale = rows.filter((r) => r.status === "STALE").length;
  return [
    "check_deadlines: IN as of 2026-06-01",
    ...rows.map(rowLine),
    `Summary: ${stale} of ${rows.length} sources older than 90 days.`,
  ].join("\n");
}

/** A parsed result from tool text, so the renderer is tested on real parser output. */
const parsedFromRowsArb = (min: number, max: number, id: fc.Arbitrary<string> = idArb) =>
  rowsArb(min, max, id).map((rows): ParseResult => parseToolOutput(toolTextFor(rows)));

const RUN_FAILURE_ARB: fc.Arbitrary<RunFailure> = fc.oneof(
  fc.constant({ kind: "tool-unavailable" } as const),
  fc.string().map((message): RunFailure => ({ kind: "tool-error", message })),
  fc.constant({ kind: "empty-output" } as const),
  fc.constant({ kind: "checkout-not-configured" } as const),
  fc.string().map((path): RunFailure => ({ kind: "checkout-not-found", path })),
  fc.string().map((message): RunFailure => ({ kind: "permission-denied", message })),
);

const freshnessArb: fc.Arbitrary<FreshnessInput> = fc.oneof(
  parsedFromRowsArb(0, 15, idWithPipeArb),
  fc.string().map((tail): ParseResult => parseToolOutput(`check_deadlines: E-PACK-INVALID${tail}`)),
  fc
    .record({ reason: fc.string(), offendingLine: fc.string(), lineNumber: fc.nat() })
    .map((f): ParseResult => ({ kind: "parse-failure", ...f })),
  RUN_FAILURE_ARB,
);

const LINK_RESULTS: LinkResult[] = ["OK", "REDIRECT", "BROKEN", "UNREACHABLE", "NOT FETCHED"];

const linkRowArb: fc.Arbitrary<LinkCheckRow> = fc.record({
  url: fc.webUrl(),
  usedBy: fc.array(idArb, { maxLength: 3 }),
  httpStatus: fc.oneof(fc.integer({ min: 100, max: 599 }), fc.constant("none" as const)),
  result: fc.constantFrom(...LINK_RESULTS),
  locationDisplay: fc.string(),
});

const linksArb: fc.Arbitrary<LinkCheckOutcome> = fc
  .tuple(
    fc.constantFrom<LinkCheckOutcome["status"]>(
      "ok",
      "skipped: no sources",
      "failed: pack file not readable by the sandbox",
    ),
    fc.array(linkRowArb, { maxLength: 8 }),
    fc.array(idArb, { maxLength: 3 }),
  )
  .map(([status, rows, noOfficialPageIds]) => {
    const count = (r: LinkResult) => rows.filter((row) => row.result === r).length;
    return {
      status,
      rows,
      noOfficialPageIds,
      counts: {
        OK: count("OK"),
        REDIRECT: count("REDIRECT"),
        BROKEN: count("BROKEN"),
        UNREACHABLE: count("UNREACHABLE"),
        NOT_FETCHED: count("NOT FETCHED"),
      },
    };
  });

const LINKS_OK: LinkCheckOutcome = {
  status: "ok",
  rows: [],
  noOfficialPageIds: [],
  counts: { OK: 0, REDIRECT: 0, BROKEN: 0, UNREACHABLE: 0, NOT_FETCHED: 0 },
};

// ---------- Helpers for reading the rendered Report ----------

/** The Freshness section text, from its heading up to the Links heading. */
function freshnessSection(report: string): string {
  const start = report.indexOf("## Freshness");
  const end = report.indexOf("## Links");
  expect(start).toBeGreaterThanOrEqual(0);
  expect(end).toBeGreaterThan(start);
  return report.slice(start, end);
}

/** The data rows of the Freshness table, without the header or separator line. */
function freshnessTableRows(section: string): string[] {
  return section
    .split("\n")
    .filter((line) => line.startsWith("| ") && !line.startsWith("| kind ") && !line.startsWith("| ---"));
}

/** The table cell text that the renderer should write for a row. "|" in an id is escaped. */
function expectedTableRow(row: ReportRow): string {
  const daysOld = row.daysOld === null ? "n/a" : String(row.daysOld);
  return `| ${row.kind} | ${row.id.replace(/\|/g, "\\|")} | ${row.asOf} | ${daysOld} | ${row.status} |`;
}

/** The Report with the heading and the generation line removed. Everything else must be deterministic. */
function bodyWithoutRunDateOrTimestamp(report: string): string {
  return report
    .split("\n")
    .filter((line) => !line.startsWith("# Pack Watcher report: ") && !line.startsWith("Generated: "))
    .join("\n");
}

function changedLineIndexes(a: string[], b: string[]): number[] {
  expect(b).toHaveLength(a.length);
  const changed: number[] = [];
  a.forEach((line, i) => {
    if (line !== b[i]) changed.push(i);
  });
  return changed;
}

// ---------- Properties ----------

describe("Status copied from the tool (theme b)", () => {
  // Feature: pack-watcher, Property 2: Readable Source_Line fields are preserved as-is
  // **Validates: Requirements 6.2, 6.4, 6.5, 13.3**
  it("Property 2: readable Source_Line fields are preserved as-is, including a contradictory stated status", () => {
    fc.assert(
      fc.property(
        fc.oneof(contradictoryRowArb, consistentRowArb),
        (row) => {
          const X = row.status === "STALE" ? 1 : 0;
          const text = [
            "check_deadlines: IN as of 2026-06-01",
            rowLine(row),
            `Summary: ${X} of 1 sources older than 90 days.`,
          ].join("\n");
          const result = parseToolOutput(text);
          expect(result.kind).toBe("parsed");
          if (result.kind !== "parsed") return;
          expect(result.rows).toEqual([row]);
          expect(result.rows[0]!.status).toBe(row.status);
          expect(result.rows[0]!.daysOld).toBe(row.daysOld);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: pack-watcher, Property 9: Freshness rendering is a faithful, order-preserving projection
  // **Validates: Requirements 7.1, 7.2, 7.3, 7.4, 8.4, 8.5, 8.6, 8.10**
  it("Property 9: the Freshness section is a faithful, order-preserving projection of the parsed rows", () => {
    fc.assert(
      fc.property(
        parsedFromRowsArb(1, 20, idWithPipeArb),
        isoTimestampArb,
        dateArb,
        (parsed, generatedAt, runDate) => {
          expect(parsed.kind).toBe("parsed");
          if (parsed.kind !== "parsed") return;

          const report = renderReport({ runDate, generatedAt, freshness: parsed, links: LINKS_OK });
          const section = freshnessSection(report);

          // One row per Report_Row, in order, with status as parsed and unreadable dates shown as stated.
          expect(freshnessTableRows(section)).toEqual(parsed.rows.map(expectedTableRow));
          for (const row of parsed.rows) {
            if (row.asOf === "unreadable") {
              expect(row.status).toBe("STALE");
            }
          }

          // The X-of-Y summary and the Freshness_Status come from the parsed output.
          const X = parsed.rows.filter((r) => r.status === "STALE").length;
          const Y = parsed.rows.length;
          expect(section).toContain(`Summary: ${X} of ${Y} sources are STALE.`);
          expect(report).toContain("Freshness_Status: ok");
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: pack-watcher, Property 10: Report body is deterministic given the same logical inputs
  // **Validates: Requirements 8.9**
  it("Property 10: the Report body is identical for equal inputs, apart from Run_Date and the generation line", () => {
    fc.assert(
      fc.property(
        freshnessArb,
        linksArb,
        dateArb,
        dateArb,
        isoTimestampArb,
        isoTimestampArb,
        (freshness, links, runDateA, runDateB, generatedA, generatedB) => {
          const first = renderReport({ runDate: runDateA, generatedAt: generatedA, freshness, links });
          const second = renderReport({ runDate: runDateB, generatedAt: generatedB, freshness, links });

          // Same logical inputs give the same text, and the body ignores Run_Date and the timestamp.
          const again = renderReport({ runDate: runDateA, generatedAt: generatedA, freshness, links });
          expect(again).toBe(first);
          expect(bodyWithoutRunDateOrTimestamp(second)).toBe(bodyWithoutRunDateOrTimestamp(first));
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: pack-watcher, Property 10: Report body is deterministic given the same logical inputs
  // (companion check: changing only generatedAt changes only the Generated line)
  // **Validates: Requirements 8.9**
  it("Property 10: changing only generatedAt changes only the Generated line", () => {
    fc.assert(
      fc.property(
        freshnessArb,
        linksArb,
        dateArb,
        isoTimestampArb,
        isoTimestampArb,
        (freshness, links, runDate, generatedA, generatedB) => {
          const a = renderReport({ runDate, generatedAt: generatedA, freshness, links }).split("\n");
          const b = renderReport({ runDate, generatedAt: generatedB, freshness, links }).split("\n");

          const generatedIndexes = a
            .map((line, i) => (line.startsWith("Generated: ") ? i : -1))
            .filter((i) => i >= 0);
          expect(generatedIndexes).toHaveLength(1);

          const changed = changedLineIndexes(a, b);
          expect(changed).toEqual(generatedA === generatedB ? [] : generatedIndexes);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });
});

describe("Freshness projection examples", () => {
  it("shows a contradictory fresh row at 200 days old as fresh, and a STALE row at 10 days old as STALE", () => {
    const text = [
      "check_deadlines: IN as of 2026-06-01",
      "meta ncpi-overview: asOf 2025-12-13, 200 days old, fresh",
      "deadline fy-filing: asOf 2026-05-22, 10 days old, STALE",
      "Summary: 1 of 2 sources older than 90 days.",
    ].join("\n");
    const parsed = parseToolOutput(text);
    expect(parsed.kind).toBe("parsed");
    const report = renderReport({
      runDate: "2026-06-01",
      generatedAt: "2026-06-01T03:30:00.000Z",
      freshness: parsed,
      links: LINKS_OK,
    });
    const rows = freshnessTableRows(freshnessSection(report));
    expect(rows).toEqual([
      "| meta | ncpi-overview | 2025-12-13 | 200 | fresh |",
      "| deadline | fy-filing | 2026-05-22 | 10 | STALE |",
    ]);
  });
});
