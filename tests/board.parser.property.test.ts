import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { locationDisplay } from "../src/links/locationDisplay";
import type { LinkCheckOutcome, LinkCheckRow, LinkResult } from "../src/links/types";
import type { ParsedOutput, ReportRow } from "../src/parser/types";
import { renderReport, type FreshnessInput, type RenderInput } from "../src/report/reportRenderer";
import { parseReport } from "../src/board/reportParser";
import type {
  BoardFreshnessRow,
  BoardLinkRow,
  FreshnessSection,
  LinksSection,
} from "../src/board/types";

const NUM_RUNS = 100;
const LINK_RESULTS: LinkResult[] = ["OK", "REDIRECT", "BROKEN", "UNREACHABLE", "NOT FETCHED"];

/** Mirrors the display rule of the renderer for url and id cells: control characters become `?`. */
function sanitize(text: string): string {
  return text.replace(/[\u0000-\u001f\u007f-\u009f]/gu, "?");
}

// ---------------------------------------------------------------- generators

const CELL_CHARS = [..."abcXYZ09 -_.[]|`\\"].concat(["\t", "\u0001", "\u0085", "\u007f", "é", "日"]);
const arbCellChar = fc.constantFrom(...CELL_CHARS);

/** A freshness id cell: written as is, with pipes escaped. No line breaks. */
const arbFreshnessId = fc.string({ unit: arbCellChar, maxLength: 12 });

/** A text that goes into an inline code span. Not empty after sanitizing and not padded with spaces on both edges. */
const arbSpanText = fc
  .string({ unit: fc.constantFrom(...CELL_CHARS, "\n", "\r"), minLength: 1, maxLength: 12 })
  .filter((s) => {
    const shown = sanitize(s);
    return shown.length > 0 && !shown.startsWith(" ") && !shown.endsWith(" ");
  });

const arbDate = fc
  .date({ min: new Date("2000-01-01T00:00:00Z"), max: new Date("2099-12-31T00:00:00Z"), noInvalidDate: true })
  .map((d) => d.toISOString().slice(0, 10));
const arbTimestamp = fc
  .date({ min: new Date("2000-01-01T00:00:00Z"), max: new Date("2099-12-31T00:00:00Z"), noInvalidDate: true })
  .map((d) => d.toISOString());

const arbFreshnessRow: fc.Arbitrary<ReportRow> = fc.record({
  kind: fc.constantFrom("meta", "deadline", "step", "contact") as fc.Arbitrary<ReportRow["kind"]>,
  id: arbFreshnessId,
  asOf: fc.oneof(arbDate, fc.constant("unreadable")),
  // Status and days old are independent on purpose: a recomputation would not reproduce them.
  daysOld: fc.option(fc.integer({ min: -50, max: 5000 }), { nil: null }),
  status: fc.constantFrom("fresh", "STALE") as fc.Arbitrary<ReportRow["status"]>,
});

function parsedOutput(rows: ReportRow[], asOfDate: string, country: string): ParsedOutput {
  return {
    kind: "parsed",
    country,
    asOfDate,
    rows,
    summary: { staleCount: rows.filter((r) => r.status === "STALE").length, totalCount: rows.length },
  };
}

const arbCountry = fc.string({ unit: fc.constantFrom(..."INUSabc .-"), minLength: 1, maxLength: 6 });

function arbParsed(minRows: number): fc.Arbitrary<ParsedOutput> {
  return fc
    .tuple(fc.array(arbFreshnessRow, { minLength: minRows, maxLength: 8 }), arbDate, arbCountry)
    .map(([rows, asOf, country]) => parsedOutput(rows, asOf, country));
}

interface LinkCase {
  row: LinkCheckRow;
  expected: BoardLinkRow;
}

const arbLocationValue = fc.oneof(
  fc.string({ unit: arbCellChar, maxLength: 20 }),
  fc.string({ unit: arbCellChar, minLength: 190, maxLength: 260 }),
  fc.constantFrom("", "   "),
);

function expectedLocation(result: LinkResult, value: string | undefined): string | null {
  if (result !== "REDIRECT") return null;
  if (value === undefined) return "(no Location header)";
  if (value.trim() === "") return "(empty Location header)";
  const points = Array.from(value);
  const shown =
    points.length > 200 ? `${points.slice(0, 200).join("")} ... (truncated, ${points.length} characters)` : value;
  return shown.replace(/`/g, "'").replace(/[\u0000-\u001f\u007f-\u009f]/gu, "?");
}

const arbLinkCase: fc.Arbitrary<LinkCase> = fc
  .record({
    url: arbSpanText,
    usedBy: fc.array(arbSpanText, { maxLength: 3 }),
    httpStatus: fc.oneof(fc.integer({ min: 100, max: 599 }), fc.constant("none" as const)),
    result: fc.constantFrom(...LINK_RESULTS),
    location: fc.option(arbLocationValue, { nil: undefined }),
  })
  .map(({ url, usedBy, httpStatus, result, location }) => ({
    row: {
      url,
      usedBy,
      httpStatus,
      result,
      locationDisplay: locationDisplay(result, location === undefined ? undefined : [location]),
    },
    expected: {
      url: sanitize(url),
      usedBy: usedBy.map(sanitize),
      httpStatus: String(httpStatus),
      result,
      locationDisplay: expectedLocation(result, location),
    },
  }));

interface LinksCase {
  outcome: LinkCheckOutcome;
  expected: LinksSection;
}

function arbLinksOk(minRows: number): fc.Arbitrary<LinksCase> {
  return fc
    .tuple(
      fc.array(arbLinkCase, { minLength: minRows, maxLength: 5 }),
      fc.array(arbSpanText, { maxLength: 4 }),
      fc.array(fc.integer({ min: 0, max: 1000 }), { minLength: 5, maxLength: 5 }),
    )
    .map(([cases, ids, n]) => {
      const counts = { OK: n[0]!, REDIRECT: n[1]!, BROKEN: n[2]!, UNREACHABLE: n[3]!, NOT_FETCHED: n[4]! };
      return {
        outcome: { status: "ok", rows: cases.map((c) => c.row), noOfficialPageIds: ids, counts },
        expected: {
          status: "ok",
          counts: { ...counts, noOfficialPage: ids.length },
          rows: cases.map((c) => c.expected),
          noOfficialPageIds: ids.map(sanitize),
        },
      };
    });
}

/** A text of lines that never starts or ends with a blank line, with lines that look like structure. */
const arbMessage = fc
  .array(
    fc.oneof(
      fc.string({ unit: fc.constantFrom(..."abc XYZ019.:|`\\#-"), minLength: 1, maxLength: 15 }),
      fc.constantFrom("## Links", "```", "````", "# Pack Watcher report: 2020-01-01", "Links_Status: ok", "### No official page"),
    ),
    { minLength: 1, maxLength: 5 },
  )
  .map((lines) => lines.join("\n"));

interface FreshnessCase {
  input: FreshnessInput;
  expected: FreshnessSection;
}

const arbFreshnessFailure: fc.Arbitrary<FreshnessCase> = fc.oneof(
  arbMessage.map((message) => ({
    input: { kind: "tool-error", message } as FreshnessInput,
    expected: { status: "failed: tool error", message: `check_deadlines returned an error. Its message is:\n\n${message}` },
  })),
  arbMessage.map((message) => ({
    input: { kind: "permission-denied", message } as FreshnessInput,
    expected: {
      status: "failed: permission denied",
      message: `An action was outside the app's permissions and was aborted. Details:\n\n${message}`,
    },
  })),
  fc.constant({
    input: { kind: "empty-output" } as FreshnessInput,
    expected: { status: "failed: empty output", message: "check_deadlines returned no text, so no freshness rows are available." },
  }),
);

const arbFreshness: fc.Arbitrary<FreshnessCase> = fc.oneof(
  { weight: 3, arbitrary: arbParsed(1).map((p) => ({
    input: p as FreshnessInput,
    expected: {
      status: "ok",
      asOfDate: p.asOfDate,
      country: p.country,
      staleCount: p.summary.staleCount,
      totalCount: p.summary.totalCount,
      rows: p.rows.map((r): BoardFreshnessRow => ({ kind: r.kind, id: r.id, asOf: r.asOf, daysOld: r.daysOld, status: r.status })),
    } as FreshnessSection,
  })) },
  { weight: 2, arbitrary: arbFreshnessFailure },
);

const arbSafeStatusText = fc.string({ unit: fc.constantFrom(..."abc xyz019:;,.-"), maxLength: 12 }).map((s) => `zz${s}`);

const arbLinksFailure: fc.Arbitrary<LinksCase> = fc
  .tuple(fc.constantFrom("skipped", "failed"), arbSafeStatusText, fc.option(arbMessage, { nil: undefined }))
  .map(([prefix, text, detail]) => {
    const status = `${prefix}: ${text}` as `skipped: ${string}` | `failed: ${string}`;
    const lead = prefix === "skipped" ? `The Link_Check was skipped: ${text}.` : "The Link_Check failed.";
    return {
      outcome: {
        status,
        ...(detail === undefined ? {} : { detail }),
        rows: [],
        noOfficialPageIds: [],
        counts: { OK: 0, REDIRECT: 0, BROKEN: 0, UNREACHABLE: 0, NOT_FETCHED: 0 },
      },
      expected: { status, message: detail === undefined ? lead : `${lead}\n\n${detail}` },
    };
  });

const arbLinks: fc.Arbitrary<LinksCase> = fc.oneof({ weight: 3, arbitrary: arbLinksOk(0) }, { weight: 2, arbitrary: arbLinksFailure });

function renderInput(freshness: FreshnessInput, links: LinkCheckOutcome, runDate: string, generatedAt: string): RenderInput {
  return { runDate, generatedAt, freshness, links };
}

function parseOk(text: string) {
  const result = parseReport(text);
  if (result.kind !== "ok") throw new Error(`parse failure: ${result.reason}`);
  return result;
}

function parseFailure(text: string) {
  const result = parseReport(text);
  if (result.kind !== "parse-failure") throw new Error("expected a parse failure");
  return result;
}

// ---------------------------------------------------------------- properties

describe("board parser properties", () => {
  it("Property 1: Report parse/render round trip", () => {
    // Feature: freshness-board, Property 1: Report parse/render round trip
    fc.assert(
      fc.property(arbFreshness, arbLinks, arbDate, arbTimestamp, (f, l, runDate, generatedAt) => {
        const text = renderReport(renderInput(f.input, l.outcome, runDate, generatedAt));
        expect(parseOk(text)).toEqual({
          kind: "ok",
          runDate,
          generatedAt,
          freshness: f.expected,
          links: l.expected,
        });
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it("Property 2: Status and numeric values are copied, never recomputed", () => {
    // Feature: freshness-board, Property 2: Status and numeric values are copied, never recomputed
    fc.assert(
      fc.property(arbParsed(1), arbDate, arbTimestamp, (parsed, runDate, generatedAt) => {
        const text = renderReport(renderInput(parsed, arbEmptyLinks(), runDate, generatedAt));
        const result = parseOk(text);
        const section = result.freshness;
        if (section.status !== "ok" || !("rows" in section)) throw new Error("freshness section should be ok");
        expect(section.rows.map((r) => [r.status, r.daysOld, r.asOf])).toEqual(
          parsed.rows.map((r) => [r.status, r.daysOld, r.asOf]),
        );
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it("Property 3: Sections parse independently", () => {
    // Feature: freshness-board, Property 3: Sections parse independently
    const arbFreshnessStatusCase = fc.oneof(
      arbParsed(1).map((p) => ({ ok: true as const, input: p as FreshnessInput, rows: p.rows })),
      arbFreshnessFailure.map((c) => ({ ok: false as const, input: c.input, expected: c.expected })),
    );
    const arbLinksStatusCase = fc.oneof(
      arbLinksOk(0).map((c) => ({ ok: true as const, c })),
      arbLinksFailure.map((c) => ({ ok: false as const, c })),
    );
    fc.assert(
      fc.property(arbFreshnessStatusCase, arbLinksStatusCase, (fc1, lc) => {
        const text = renderReport(renderInput(fc1.input, lc.c.outcome, "2026-11-28", "2026-11-28T00:00:00.000Z"));
        const result = parseOk(text);
        if (fc1.ok) {
          const section = result.freshness;
          expect(section.status).toBe("ok");
          expect("rows" in section ? section.rows.length : -1).toBe(fc1.rows.length);
        } else {
          expect(result.freshness).toEqual(fc1.expected);
        }
        expect(result.links).toEqual(lc.c.expected);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it("Property 4: Deliberately miscounted rows always fail to parse, naming both numbers", () => {
    // Feature: freshness-board, Property 4: Deliberately miscounted rows always fail to parse, naming both numbers
    const arbMutation = fc.oneof(
      fc.record({ kind: fc.constant("drop-row" as const), at: fc.nat(100) }),
      fc.record({ kind: fc.constant("add-row" as const), at: fc.nat(100) }),
      fc.record({ kind: fc.constant("total" as const), by: fc.integer({ min: 1, max: 5 }) }),
      fc.record({ kind: fc.constant("stale" as const), by: fc.integer({ min: 1, max: 5 }) }),
    );
    fc.assert(
      fc.property(arbParsed(2), arbMutation, (base, mutation) => {
        let rows = base.rows;
        let summary = { ...base.summary };
        switch (mutation.kind) {
          case "drop-row":
            rows = rows.filter((_, i) => i !== mutation.at % rows.length);
            break;
          case "add-row":
            rows = [...rows, rows[mutation.at % rows.length]!];
            break;
          case "total":
            summary = { ...summary, totalCount: summary.totalCount + mutation.by };
            break;
          case "stale":
            summary = { ...summary, staleCount: summary.staleCount + mutation.by };
            break;
        }
        const input: ParsedOutput = { ...base, rows, summary };
        const text = renderReport(renderInput(input, arbEmptyLinks(), "2026-11-28", "2026-11-28T00:00:00.000Z"));
        const failure = parseFailure(text);
        const actualStale = rows.filter((r) => r.status === "STALE").length;
        if (rows.length !== summary.totalCount) {
          expect(failure.reason).toContain(`says ${summary.totalCount} sources but the table has ${rows.length} rows`);
        } else {
          expect(actualStale).not.toBe(summary.staleCount);
          expect(failure.reason).toContain(`says ${summary.staleCount} STALE but the table has ${actualStale} STALE rows`);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it("Property 5: Structurally malformed Report text always fails to parse, naming the first offending line", () => {
    // Feature: freshness-board, Property 5: Structurally malformed Report text always fails to parse, naming the first offending line
    const BAD_FRESHNESS_LABELS = ["stale", "FRESH", "ok", "", "Fresh", "expired"];
    const BAD_LINK_LABELS = ["FINE", "ok", "redirect", "NOT_FETCHED", "", "Broken"];
    const arbMutation = fc.oneof(
      fc.constant({ kind: "no-heading" as const }),
      fc.constant({ kind: "no-freshness-status" as const }),
      fc.constant({ kind: "no-links-status" as const }),
      fc.record({ kind: fc.constant("freshness-cells" as const), at: fc.nat(100), cells: fc.constantFrom(1, 2, 3, 4, 6, 7) }),
      fc.record({ kind: fc.constant("links-cells" as const), at: fc.nat(100), cells: fc.constantFrom(1, 2, 3, 4, 6, 7) }),
      fc.record({ kind: fc.constant("freshness-label" as const), at: fc.nat(100), label: fc.constantFrom(...BAD_FRESHNESS_LABELS) }),
      fc.record({ kind: fc.constant("links-label" as const), at: fc.nat(100), label: fc.constantFrom(...BAD_LINK_LABELS) }),
    );
    fc.assert(
      fc.property(arbParsed(1), arbLinksOk(1), arbMutation, (parsed, links, mutation) => {
        let freshness: ParsedOutput = parsed;
        let outcome: LinkCheckOutcome = links.outcome;
        let target = -1;
        if (mutation.kind === "freshness-label") {
          target = mutation.at % parsed.rows.length;
          const rows = parsed.rows.map((r, i) => (i === target ? { ...r, status: mutation.label as never } : r));
          freshness = { ...parsed, rows };
        }
        if (mutation.kind === "links-label") {
          target = mutation.at % links.outcome.rows.length;
          const rows = links.outcome.rows.map((r, i) => (i === target ? { ...r, result: mutation.label as never } : r));
          outcome = { ...links.outcome, rows };
        }
        const text = renderReport(renderInput(freshness, outcome, "2026-11-28", "2026-11-28T00:00:00.000Z"));
        let lines = text.split("\n");
        let expectedLine: string;
        const firstRow = (header: string): number => lines.findIndex((l) => l === header) + 2;
        switch (mutation.kind) {
          case "no-heading":
            expectedLine = lines[2]!;
            lines = lines.slice(1);
            break;
          case "no-freshness-status": {
            const at = lines.findIndex((l) => l.startsWith("Freshness_Status:"));
            expectedLine = lines[at + 2]!;
            lines.splice(at, 1);
            break;
          }
          case "no-links-status": {
            const at = lines.findIndex((l) => l.startsWith("Links_Status:"));
            expectedLine = lines[at + 2]!;
            lines.splice(at, 1);
            break;
          }
          case "freshness-cells": {
            const at = firstRow("| kind | id | asOf | days old | status |") + (mutation.at % parsed.rows.length);
            expectedLine = `| ${Array.from({ length: mutation.cells }, () => "c").join(" | ")} |`;
            lines[at] = expectedLine;
            break;
          }
          case "links-cells": {
            const at = firstRow("| URL | HTTP status | result | Location | used by |") + (mutation.at % links.outcome.rows.length);
            expectedLine = `| ${Array.from({ length: mutation.cells }, () => "c").join(" | ")} |`;
            lines[at] = expectedLine;
            break;
          }
          case "freshness-label":
            expectedLine = lines[firstRow("| kind | id | asOf | days old | status |") + target]!;
            break;
          case "links-label":
            expectedLine = lines[firstRow("| URL | HTTP status | result | Location | used by |") + target]!;
            break;
        }
        const failure = parseFailure(lines.join("\n"));
        expect(failure.offendingLine).toBe(expectedLine);
        expect(failure.reason).toContain(expectedLine);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});

function arbEmptyLinks(): LinkCheckOutcome {
  return {
    status: "ok",
    rows: [],
    noOfficialPageIds: [],
    counts: { OK: 0, REDIRECT: 0, BROKEN: 0, UNREACHABLE: 0, NOT_FETCHED: 0 },
  };
}
