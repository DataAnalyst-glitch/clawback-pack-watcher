import { describe, expect, it } from "vitest";
import { parseToolOutput } from "./outputParser";
import { printToolOutput } from "./outputPrinter";
import type { ParsedOutput } from "./types";

describe("printToolOutput", () => {
  it("renders a header, one line per row kind, and a Summary line in the grammar's forms", () => {
    const output: ParsedOutput = {
      kind: "parsed",
      country: "IN",
      asOfDate: "2026-11-30",
      rows: [
        { kind: "meta", id: "IN-pack", asOf: "2026-10-01", daysOld: 60, status: "fresh" },
        { kind: "deadline", id: "ITR", asOf: "2026-08-01", daysOld: 121, status: "STALE" },
        { kind: "step", id: "unknown-date", asOf: "unreadable", daysOld: null, status: "STALE" },
        { kind: "contact", id: "helpline", asOf: "2026-11-20", daysOld: 10, status: "fresh" },
      ],
      summary: { staleCount: 2, totalCount: 4 },
    };

    expect(printToolOutput(output)).toBe(
      [
        "check_deadlines: IN as of 2026-11-30",
        "meta IN-pack: asOf 2026-10-01, 60 days old, fresh",
        "deadline ITR: asOf 2026-08-01, 121 days old, STALE",
        "step unknown-date: asOf unreadable, STALE",
        "contact helpline: asOf 2026-11-20, 10 days old, fresh",
        "Summary: 2 of 4 sources older than 90 days.",
      ].join("\n"),
    );
  });

  it("round-trips through the parser", () => {
    const output: ParsedOutput = {
      kind: "parsed",
      country: "IN",
      asOfDate: "2026-11-30",
      rows: [{ kind: "step", id: "s1", asOf: "2026-01-01", daysOld: 333, status: "STALE" }],
      summary: { staleCount: 1, totalCount: 1 },
    };
    expect(parseToolOutput(printToolOutput(output))).toEqual(output);
  });

  it("refuses an unreadable row that claims status fresh", () => {
    const output: ParsedOutput = {
      kind: "parsed",
      country: "IN",
      asOfDate: "2026-11-30",
      rows: [{ kind: "step", id: "s1", asOf: "unreadable", daysOld: null, status: "fresh" }],
      summary: { staleCount: 0, totalCount: 1 },
    };
    expect(() => printToolOutput(output)).toThrow(/unreadable/);
  });
});
