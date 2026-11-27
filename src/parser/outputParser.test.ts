import { describe, expect, it } from "vitest";
import { parseToolOutput } from "./outputParser";
import type { ParseFailure, ParsedOutput } from "./types";

const HEADER = "check_deadlines: IN as of 2026-11-30";

function expectParsed(text: string): ParsedOutput {
  const result = parseToolOutput(text);
  if (result.kind !== "parsed") {
    throw new Error(`expected parsed output, got ${JSON.stringify(result)}`);
  }
  return result;
}

function expectFailure(text: string): ParseFailure {
  const result = parseToolOutput(text);
  if (result.kind !== "parse-failure") {
    throw new Error(`expected parse failure, got ${JSON.stringify(result)}`);
  }
  return result;
}

describe("parseToolOutput: header line", () => {
  it("reads the country and the header date", () => {
    const parsed = expectParsed(`${HEADER}\nSummary: 0 of 0 sources older than 90 days.`);
    expect(parsed.country).toBe("IN");
    expect(parsed.asOfDate).toBe("2026-11-30");
    expect(parsed.rows).toEqual([]);
    expect(parsed.summary).toEqual({ staleCount: 0, totalCount: 0 });
  });

  it("fails with the header as the offending line when the header is malformed", () => {
    const failure = expectFailure("check_deadlines: IN on 2026-11-30\nSummary: 0 of 0 sources older than 90 days.");
    expect(failure.offendingLine).toBe("check_deadlines: IN on 2026-11-30");
    expect(failure.lineNumber).toBe(1);
  });
});

describe("parseToolOutput: one Source_Line of each kind", () => {
  it.each([
    ["meta", "meta IN-pack: asOf 2026-10-01, 60 days old, fresh", { kind: "meta", id: "IN-pack", asOf: "2026-10-01", daysOld: 60, status: "fresh" }],
    ["deadline", "deadline ITR-2026: asOf 2026-08-01, 121 days old, STALE", { kind: "deadline", id: "ITR-2026", asOf: "2026-08-01", daysOld: 121, status: "STALE" }],
    ["step", "step claim-1: asOf 2026-11-20, 10 days old, fresh", { kind: "step", id: "claim-1", asOf: "2026-11-20", daysOld: 10, status: "fresh" }],
    ["contact", "contact helpline: asOf 2026-09-15, 76 days old, fresh", { kind: "contact", id: "helpline", asOf: "2026-09-15", daysOld: 76, status: "fresh" }],
  ])("parses a %s line", (_label, line, expected) => {
    const parsed = expectParsed(`${HEADER}\n${line}\nSummary: ${expected.status === "STALE" ? 1 : 0} of 1 sources older than 90 days.`);
    expect(parsed.rows).toEqual([expected]);
  });
});

describe("parseToolOutput: unreadable date", () => {
  it("gives asOf unreadable, no days-old value, and status STALE", () => {
    const parsed = expectParsed(`${HEADER}\nstep broken-date: asOf unreadable, STALE\nSummary: 1 of 1 sources older than 90 days.`);
    expect(parsed.rows).toEqual([
      { kind: "step", id: "broken-date", asOf: "unreadable", daysOld: null, status: "STALE" },
    ]);
  });
});

describe("parseToolOutput: Summary line", () => {
  it("reads X and Y and keeps rows in tool order", () => {
    const parsed = expectParsed(
      `${HEADER}\nmeta a: asOf 2026-01-01, 5 days old, fresh\nstep b: asOf 2026-01-01, 200 days old, STALE\nSummary: 1 of 2 sources older than 90 days.`,
    );
    expect(parsed.rows.map((row) => row.id)).toEqual(["a", "b"]);
    expect(parsed.summary).toEqual({ staleCount: 1, totalCount: 2 });
  });

  it("fails when the Summary line is missing", () => {
    const failure = expectFailure(`${HEADER}\nmeta a: asOf 2026-01-01, 5 days old, fresh`);
    expect(failure.reason).toMatch(/Summary/);
  });

  it("fails when Y does not match the number of Source_Lines", () => {
    expectFailure(`${HEADER}\nmeta a: asOf 2026-01-01, 5 days old, fresh\nSummary: 0 of 2 sources older than 90 days.`);
  });

  it("fails when X does not match the number of STALE rows", () => {
    expectFailure(`${HEADER}\nmeta a: asOf 2026-01-01, 500 days old, fresh\nSummary: 1 of 1 sources older than 90 days.`);
  });
});

describe("parseToolOutput: status is taken as written", () => {
  it("keeps fresh for a 200-day-old source when the line says fresh", () => {
    const parsed = expectParsed(`${HEADER}\nmeta a: asOf 2026-01-01, 200 days old, fresh\nSummary: 0 of 1 sources older than 90 days.`);
    expect(parsed.rows[0]?.status).toBe("fresh");
  });
});

describe("parseToolOutput: first offending line", () => {
  it("names the first line that matches no form", () => {
    const failure = expectFailure(
      `${HEADER}\nmeta a: asOf 2026-01-01, 5 days old, fresh\nbogus line here\nmeta c: asOf 2026-01-01, 5 days old, fresh\nSummary: 0 of 3 sources older than 90 days.`,
    );
    expect(failure.offendingLine).toBe("bogus line here");
    expect(failure.lineNumber).toBe(3);
  });

  it("rejects an empty line in the middle", () => {
    const failure = expectFailure(`${HEADER}\n\nSummary: 0 of 0 sources older than 90 days.`);
    expect(failure.offendingLine).toBe("");
    expect(failure.lineNumber).toBe(2);
  });

  it("rejects a status other than fresh or STALE", () => {
    const failure = expectFailure(`${HEADER}\nmeta a: asOf 2026-01-01, 5 days old, stale\nSummary: 0 of 1 sources older than 90 days.`);
    expect(failure.lineNumber).toBe(2);
  });
});

describe("parseToolOutput: trailing newline", () => {
  it("accepts a single trailing newline and gives the same result", () => {
    const body = `${HEADER}\nmeta a: asOf 2026-01-01, 5 days old, fresh\nSummary: 0 of 1 sources older than 90 days.`;
    expect(parseToolOutput(`${body}\n`)).toEqual(parseToolOutput(body));
  });
});

describe("parseToolOutput: E-PACK-INVALID", () => {
  it("returns a pack-invalid result that carries the full text verbatim", () => {
    const text = "check_deadlines: E-PACK-INVALID\nrow 4: url is not https\n";
    expect(parseToolOutput(text)).toEqual({ kind: "pack-invalid", rawText: text });
  });
});
