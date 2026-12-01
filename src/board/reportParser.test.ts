import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { LinkCheckOutcome } from "../links/types";
import type { ParsedOutput } from "../parser/types";
import { renderReport } from "../report/reportRenderer";
import { parseReport } from "./reportParser";
import type { FreshnessSectionOk, LinksSectionOk } from "./types";

const sample = readFileSync(new URL("../../reports/2026-11-28-pack-watch.md", import.meta.url), "utf8");

const EMPTY_LINKS: LinkCheckOutcome = {
  status: "ok",
  rows: [],
  noOfficialPageIds: [],
  counts: { OK: 0, REDIRECT: 0, BROKEN: 0, UNREACHABLE: 0, NOT_FETCHED: 0 },
};

const FRESHNESS: ParsedOutput = {
  kind: "parsed",
  country: "IN",
  asOfDate: "2026-11-28",
  rows: [
    { kind: "meta", id: "a", asOf: "2026-01-01", daysOld: 100, status: "STALE" },
    { kind: "step", id: "b", asOf: "unreadable", daysOld: null, status: "fresh" },
  ],
  summary: { staleCount: 1, totalCount: 2 },
};

function render(overrides: Partial<Parameters<typeof renderReport>[0]> = {}): string {
  return renderReport({
    runDate: "2026-11-28",
    generatedAt: "2026-11-28T03:00:00.000Z",
    freshness: FRESHNESS,
    links: EMPTY_LINKS,
    ...overrides,
  });
}

function failureOf(text: string) {
  const result = parseReport(text);
  if (result.kind !== "parse-failure") throw new Error("expected a parse failure");
  return result;
}

describe("committed sample report", () => {
  const result = parseReport(sample);
  if (result.kind !== "ok") throw new Error("sample did not parse");

  it("reads the header values", () => {
    expect(result.runDate).toBe("2026-11-28");
    expect(result.generatedAt).toBe("2026-11-27T21:50:18.722Z");
  });

  it("has 10 Freshness rows", () => {
    const freshness = result.freshness as FreshnessSectionOk;
    expect(freshness.status).toBe("ok");
    expect(freshness.rows).toHaveLength(10);
    expect(freshness.staleCount).toBe(0);
    expect(freshness.totalCount).toBe(10);
    expect(freshness.country).toBe("IN");
    expect(freshness.asOfDate).toBe("2026-11-28");
    expect(freshness.rows[0]).toEqual({ kind: "meta", id: "lastVerified", asOf: "2026-11-26", daysOld: 2, status: "fresh" });
  });

  it("has 5 Links rows, 1 REDIRECT with its Location_Display, and 10 ids under No official page", () => {
    const links = result.links as LinksSectionOk;
    expect(links.rows).toHaveLength(5);
    const redirects = links.rows.filter((row) => row.result === "REDIRECT");
    expect(redirects).toHaveLength(1);
    expect(redirects[0]?.locationDisplay).toBe("/PressReleasePage.aspx?PRID=2226441&reg=48&lang=2");
    expect(redirects[0]?.httpStatus).toBe("302");
    expect(redirects[0]?.usedBy).toEqual([
      "steps[2].source",
      "steps[5].source",
      "contacts[0].source",
      "contacts[1].source",
    ]);
    expect(links.rows[4]).toMatchObject({ httpStatus: "none", result: "UNREACHABLE", locationDisplay: null });
    expect(links.noOfficialPageIds).toHaveLength(10);
    expect(links.noOfficialPageIds[9]).toBe("packetFieldsSource");
    expect(links.counts).toEqual({ OK: 3, REDIRECT: 1, BROKEN: 0, UNREACHABLE: 1, NOT_FETCHED: 0, noOfficialPage: 10 });
  });
});

describe("independent sections", () => {
  it("returns the Links rows when the Freshness section failed", () => {
    const result = parseReport(render({ freshness: { kind: "tool-error", message: "boom\nline two" } }));
    if (result.kind !== "ok") throw new Error("expected ok");
    expect(result.freshness).toEqual({
      status: "failed: tool error",
      message: "check_deadlines returned an error. Its message is:\n\nboom\nline two",
    });
    expect(result.links.status).toBe("ok");
  });

  it("returns the Freshness rows when the Links section was skipped", () => {
    const links: LinkCheckOutcome = { ...EMPTY_LINKS, status: "skipped: checkout path not configured" };
    const result = parseReport(render({ links }));
    if (result.kind !== "ok") throw new Error("expected ok");
    expect(result.freshness.status).toBe("ok");
    expect((result.freshness as FreshnessSectionOk).rows).toHaveLength(2);
    expect(result.links).toEqual({
      status: "skipped: checkout path not configured",
      message: "The Link_Check was skipped: checkout path not configured.",
    });
  });

  it("removes fence lines from a failed message", () => {
    const links: LinkCheckOutcome = { ...EMPTY_LINKS, status: "failed: pack file not found", detail: "C:\\x\\in.json" };
    const result = parseReport(render({ links }));
    if (result.kind !== "ok") throw new Error("expected ok");
    expect(result.links).toEqual({
      status: "failed: pack file not found",
      message:
        "The Pack_File was not found. Expected location:\n\nC:\\x\\in.json\n\nNo URL list was used because the Pack_File could not be read.",
    });
  });
});

describe("parse failures", () => {
  it("names both numbers when the row count differs", () => {
    const text = render().replace("Summary: 1 of 2 sources", "Summary: 1 of 3 sources");
    const failure = failureOf(text);
    expect(failure.reason).toContain("says 3 sources but the table has 2 rows");
    expect(failure.offendingLine).toBe("Summary: 1 of 3 sources are STALE.");
  });

  it("names both numbers when the STALE count differs", () => {
    const text = render().replace("Summary: 1 of 2 sources", "Summary: 2 of 2 sources");
    expect(failureOf(text).reason).toContain("says 2 STALE but the table has 1 STALE rows");
  });

  it("names the heading line when the heading is missing", () => {
    const text = render().split("\n").slice(1).join("\n");
    const failure = failureOf(text);
    expect(failure.offendingLine).toMatch(/^Generated: /);
    expect(failure.reason).toContain("line 2:");
  });

  it("names the line after a removed Freshness_Status line", () => {
    const text = render().replace(/Freshness_Status: ok\n\n/, "");
    expect(failureOf(text).offendingLine).toBe("Links_Status: ok");
  });

  it("names the line after a removed Links_Status line", () => {
    const text = render().replace(/Links_Status: ok\n\n/, "");
    expect(failureOf(text).offendingLine).toBe("## Freshness");
  });

  it("names a table row with the wrong number of cells", () => {
    const text = render().replace("| step | b | unreadable | n/a | fresh |", "| step | b | unreadable | fresh |");
    expect(failureOf(text).offendingLine).toBe("| step | b | unreadable | fresh |");
  });

  it("names a Freshness row with an unknown status label", () => {
    const text = render().replace("| step | b | unreadable | n/a | fresh |", "| step | b | unreadable | n/a | stale |");
    expect(failureOf(text).offendingLine).toBe("| step | b | unreadable | n/a | stale |");
  });

  it("names a Links row with an unknown result label", () => {
    const links: LinkCheckOutcome = {
      ...EMPTY_LINKS,
      rows: [{ url: "https://x.example/", usedBy: ["a"], httpStatus: 200, result: "OK", locationDisplay: "-" }],
      counts: { ...EMPTY_LINKS.counts, OK: 1 },
    };
    const text = render({ links }).replace("| 200 | OK |", "| 200 | FINE |");
    expect(failureOf(text).offendingLine).toContain("| 200 | FINE |");
  });
});

describe("line endings", () => {
  it("parses a Report with CRLF line endings to the same result as one with LF", () => {
    const crlf = sample.replace(/\r?\n/g, "\r\n");
    expect(crlf).toContain("\r\n");
    const expected = parseReport(sample);
    expect(expected.kind).toBe("ok");
    expect(parseReport(crlf)).toEqual(expected);
  });
});
