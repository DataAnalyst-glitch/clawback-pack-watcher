import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { parseToolOutput } from "../src/parser/outputParser";
import { printToolOutput } from "../src/parser/outputPrinter";
import type {
  FreshnessStatus,
  ParsedOutput,
  ReportRow,
  SourceKind,
} from "../src/parser/types";

/**
 * Property-based tests for the check_deadlines output parser and printer.
 * Requirements 6.1, 6.3, 6.6, 6.7, 6.8, 6.9, 6.10, 6.11, 13.2 to 13.11.
 * Each property runs NUM_RUNS generated cases.
 */

const NUM_RUNS = 200;
const PACK_INVALID_PREFIX = "check_deadlines: E-PACK-INVALID";

// ---------- Generators ----------

const kindArb: fc.Arbitrary<SourceKind> = fc.constantFrom("meta", "deadline", "step", "contact");

// Ids use a character set that cannot contain ":" (so ": asOf " never appears inside an id)
// and no line terminators, which the grammar cannot represent.
const idArb = fc.stringMatching(/^[A-Za-z0-9][A-Za-z0-9 _./-]{0,29}$/);

const pad2 = (n: number): string => String(n).padStart(2, "0");
const dateArb: fc.Arbitrary<string> = fc
  .tuple(
    fc.integer({ min: 1000, max: 9999 }),
    fc.integer({ min: 1, max: 12 }),
    fc.integer({ min: 1, max: 28 }),
  )
  .map(([y, m, d]) => `${y}-${pad2(m)}-${pad2(d)}`);

const countryArb = fc.stringMatching(/^[A-Z]{1,4}$/);

/** Readable rows with any stated status, including ones a days-old rule would not produce. */
const readableRowArb: fc.Arbitrary<ReportRow> = fc.record({
  kind: kindArb,
  id: idArb,
  asOf: dateArb,
  daysOld: fc.integer({ min: 0, max: 100000 }),
  status: fc.constantFrom<FreshnessStatus>("fresh", "STALE"),
});

const unreadableRowArb: fc.Arbitrary<ReportRow> = fc
  .record({ kind: kindArb, id: idArb })
  .map(({ kind, id }) => ({
    kind,
    id,
    asOf: "unreadable" as const,
    daysOld: null,
    status: "STALE" as const,
  }));

const rowArb: fc.Arbitrary<ReportRow> = fc.oneof(readableRowArb, unreadableRowArb);
const rowsArb = fc.array(rowArb, { maxLength: 25 });

const parsedOutputArb: fc.Arbitrary<ParsedOutput> = fc
  .record({ country: countryArb, asOfDate: dateArb, rows: rowsArb })
  .map(({ country, asOfDate, rows }) => ({
    kind: "parsed" as const,
    country,
    asOfDate,
    rows,
    summary: {
      staleCount: rows.filter((r) => r.status === "STALE").length,
      totalCount: rows.length,
    },
  }));

// ---------- Independent text builders (do not use the printer, so the parser is tested on its own) ----------

function rowLine(row: ReportRow): string {
  if (row.asOf === "unreadable") {
    return `${row.kind} ${row.id}: asOf unreadable, STALE`;
  }
  return `${row.kind} ${row.id}: asOf ${row.asOf}, ${row.daysOld} days old, ${row.status}`;
}

function buildText(
  lines: string[],
  staleCount: number,
  totalCount: number,
  country = "IN",
  asOfDate = "2026-06-01",
): string {
  return [
    `check_deadlines: ${country} as of ${asOfDate}`,
    ...lines,
    `Summary: ${staleCount} of ${totalCount} sources older than 90 days.`,
  ].join("\n");
}

function validTextFor(rows: ReportRow[]): string {
  const stale = rows.filter((r) => r.status === "STALE").length;
  return buildText(rows.map(rowLine), stale, rows.length);
}

// ---------- Properties ----------

describe("Output parser properties", () => {
  // Feature: pack-watcher, Property 1: Row count matches the Summary's Y
  // **Validates: Requirements 6.1, 6.6, 13.2**
  it("Property 1: row count matches the Summary's Y for any valid tool output", () => {
    fc.assert(
      fc.property(rowsArb, (rows) => {
        const text = validTextFor(rows);
        const result = parseToolOutput(text);
        expect(result.kind).toBe("parsed");
        if (result.kind !== "parsed") return;
        const Y = rows.length;
        expect(result.rows).toHaveLength(Y);
        expect(result.summary.totalCount).toBe(Y);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: pack-watcher, Property 2: Readable Source_Line fields are preserved as-is
  // **Validates: Requirements 6.2, 6.4, 6.5, 13.3**
  it("Property 2: readable Source_Line fields are returned exactly as stated", () => {
    fc.assert(
      fc.property(readableRowArb, (row) => {
        const X = row.status === "STALE" ? 1 : 0;
        const result = parseToolOutput(buildText([rowLine(row)], X, 1));
        expect(result.kind).toBe("parsed");
        if (result.kind !== "parsed") return;
        expect(result.rows).toEqual([row]);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: pack-watcher, Property 3: Unreadable Source_Line always yields STALE/unreadable
  // **Validates: Requirements 6.3, 13.4**
  it("Property 3: an unreadable Source_Line always yields asOf unreadable, no days old, STALE", () => {
    fc.assert(
      fc.property(unreadableRowArb, (row) => {
        const result = parseToolOutput(buildText([rowLine(row)], 1, 1));
        expect(result.kind).toBe("parsed");
        if (result.kind !== "parsed") return;
        expect(result.rows).toHaveLength(1);
        const parsed = result.rows[0]!;
        expect(parsed.asOf).toBe("unreadable");
        expect(parsed.daysOld).toBeNull();
        expect(parsed.status).toBe("STALE");
        expect(parsed).toEqual({ kind: row.kind, id: row.id, asOf: "unreadable", daysOld: null, status: "STALE" });
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: pack-watcher, Property 4: Stale count matches the Summary's X
  // **Validates: Requirements 6.7, 13.5**
  it("Property 4: the count of STALE rows equals the Summary's X", () => {
    fc.assert(
      fc.property(rowsArb, (rows) => {
        const X = rows.filter((r) => r.status === "STALE").length;
        const result = parseToolOutput(validTextFor(rows));
        expect(result.kind).toBe("parsed");
        if (result.kind !== "parsed") return;
        expect(result.rows.filter((r) => r.status === "STALE")).toHaveLength(X);
        expect(result.summary.staleCount).toBe(X);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: pack-watcher, Property 5: Malformed input always produces a located parse failure
  // **Validates: Requirements 6.6, 6.8, 13.8, 13.9**
  describe("Property 5: malformed input always produces a located parse failure", () => {
    it("header removed: fails at line 1 with the first remaining line", () => {
      fc.assert(
        fc.property(rowsArb, (rows) => {
          const lines = validTextFor(rows).split("\n");
          const text = lines.slice(1).join("\n");
          const result = parseToolOutput(text);
          expect(result.kind).toBe("parse-failure");
          if (result.kind !== "parse-failure") return;
          expect(result.lineNumber).toBe(1);
          expect(result.offendingLine).toBe(lines[1]);
        }),
        { numRuns: NUM_RUNS },
      );
    });

    it("Summary line removed: fails as a parse failure", () => {
      fc.assert(
        fc.property(rowsArb, (rows) => {
          const lines = validTextFor(rows).split("\n");
          const result = parseToolOutput(lines.slice(0, -1).join("\n"));
          expect(result.kind).toBe("parse-failure");
        }),
        { numRuns: NUM_RUNS },
      );
    });

    it("non-matching line inserted before the Summary: fails at that line", () => {
      // The "~~" prefix means the junk line cannot match any Source_Line or header form.
      const junkArb = fc.string({ maxLength: 40 }).map((s) => `~~${s.replace(/\n/g, "")}`);
      fc.assert(
        fc.property(rowsArb, fc.nat(), junkArb, (rows, position, junk) => {
          const lines = validTextFor(rows).split("\n");
          // Valid insertion indexes are 1 (after the header) through lines.length - 1 (before the Summary).
          const k = 1 + (position % (lines.length - 1));
          const mutated = [...lines.slice(0, k), junk, ...lines.slice(k)];
          const result = parseToolOutput(mutated.join("\n"));
          expect(result.kind).toBe("parse-failure");
          if (result.kind !== "parse-failure") return;
          expect(result.lineNumber).toBe(k + 1);
          expect(result.offendingLine).toBe(junk);
        }),
        { numRuns: NUM_RUNS },
      );
    });

    it("Summary Y differs from the Source_Line count: fails", () => {
      fc.assert(
        fc.property(
          rowsArb,
          fc.integer({ min: -3, max: 3 }).filter((d) => d !== 0),
          (rows, delta) => {
            const stale = rows.filter((r) => r.status === "STALE").length;
            let wrongTotal = rows.length + delta;
            if (wrongTotal < 0) wrongTotal = rows.length + Math.abs(delta);
            const text = buildText(rows.map(rowLine), stale, wrongTotal);
            const result = parseToolOutput(text);
            expect(result.kind).toBe("parse-failure");
          },
        ),
        { numRuns: NUM_RUNS },
      );
    });
  });

  // Feature: pack-watcher, Property 6: E-PACK-INVALID text is preserved verbatim
  // **Validates: Requirements 6.9, 13.10**
  it("Property 6: E-PACK-INVALID text is returned as a pack-invalid result with the full text", () => {
    fc.assert(
      fc.property(fc.string({ unit: "grapheme" }), (tail) => {
        const text = `${PACK_INVALID_PREFIX}${tail}`;
        const result = parseToolOutput(text);
        expect(result.kind).toBe("pack-invalid");
        if (result.kind !== "pack-invalid") return;
        expect(result.rawText).toBe(text);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: pack-watcher, Property 7: Parse/print round trip
  // **Validates: Requirements 6.10, 6.11, 13.6**
  it("Property 7: parsing the printed text returns the original Parsed_Output", () => {
    fc.assert(
      fc.property(parsedOutputArb, (original) => {
        const text = printToolOutput(original);
        expect(parseToolOutput(text)).toEqual(original);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: pack-watcher, Property 8: Parsing is idempotent
  // **Validates: Requirements 13.7**
  it("Property 8: parsing the same valid input twice returns the same result", () => {
    fc.assert(
      fc.property(rowsArb, (rows) => {
        const text = validTextFor(rows);
        expect(parseToolOutput(text)).toEqual(parseToolOutput(text));
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
