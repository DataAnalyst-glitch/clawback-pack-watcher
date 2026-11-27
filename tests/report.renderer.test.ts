import { describe, expect, it } from "vitest";
import { renderReport, type FreshnessInput, type RunFailure } from "../src/report/reportRenderer";
import type { LinkCheckOutcome } from "../src/links/types";
import type { ParsedOutput, ParseFailure, PackInvalidResult } from "../src/parser/types";

const RUN_DATE = "2026-06-01";
const GENERATED = "2026-06-01T03:30:12.000Z";

const LINKS_OK: LinkCheckOutcome = {
  status: "ok",
  rows: [],
  noOfficialPageIds: [],
  counts: { OK: 0, REDIRECT: 0, BROKEN: 0, UNREACHABLE: 0, NOT_FETCHED: 0 },
};

const LINKS_CHECKOUT_FAILED: LinkCheckOutcome = {
  ...LINKS_OK,
  status: "failed: checkout path not configured",
};

function render(freshness: FreshnessInput, links: LinkCheckOutcome = LINKS_OK, generatedAt = GENERATED): string {
  return renderReport({ runDate: RUN_DATE, generatedAt, freshness, links });
}

const SUCCESS: ParsedOutput = {
  kind: "parsed",
  country: "IN",
  asOfDate: "2026-06-01",
  rows: [
    { kind: "meta", id: "ncpi-overview", asOf: "2026-01-15", daysOld: 137, status: "STALE" },
    { kind: "deadline", id: "fy-filing", asOf: "2026-05-20", daysOld: 12, status: "fresh" },
    { kind: "contact", id: "helpline", asOf: "unreadable", daysOld: null, status: "STALE" },
  ],
  summary: { staleCount: 2, totalCount: 3 },
};

describe("renderReport: successful Freshness render", () => {
  const text = render(SUCCESS);

  it("puts the Run_Date in the top-level heading", () => {
    expect(text.split("\n")[0]).toBe("# Pack Watcher report: 2026-06-01");
  });

  it("puts the generation timestamp on its own line", () => {
    expect(text.split("\n")).toContain(`Generated: ${GENERATED}`);
  });

  it("shows Freshness_Status ok and Links_Status ok", () => {
    expect(text).toContain("Freshness_Status: ok");
    expect(text).toContain("Links_Status: ok");
  });

  it("shows the X-of-Y summary from the parsed output", () => {
    expect(text).toContain("Summary: 2 of 3 sources are STALE.");
  });

  it("writes one table row per Report_Row, in tool order, with the stated status", () => {
    const freshnessSection = text.slice(text.indexOf("## Freshness"), text.indexOf("## Links"));
    const lines = freshnessSection.split("\n");
    const rows = lines.filter(
      (line) => line.startsWith("| ") && !line.startsWith("| kind") && !line.startsWith("| ---"),
    );
    expect(rows).toEqual([
      "| meta | ncpi-overview | 2026-01-15 | 137 | STALE |",
      "| deadline | fy-filing | 2026-05-20 | 12 | fresh |",
      "| contact | helpline | unreadable | n/a | STALE |",
    ]);
  });

  it("states that staleness comes from check_deadlines with the fixed 90-day threshold", () => {
    expect(text).toContain("`check_deadlines`");
    expect(text).toContain("90-day threshold fixed in the MCP server");
  });

  it("never claims that check_deadlines makes network calls", () => {
    expect(text.toLowerCase()).not.toMatch(/check_deadlines[^.\n]*network/);
  });

  it("keeps the rest of the body identical when only the generation timestamp changes", () => {
    const stripped = (value: string) => value.replace(/^Generated: .*$/m, "Generated: <ts>");
    const later = render(SUCCESS, LINKS_OK, "2026-06-08T03:31:00.000Z");
    expect(stripped(later)).toBe(stripped(text));
  });

  it("escapes a pipe in an id so the table keeps its columns", () => {
    const piped: ParsedOutput = {
      ...SUCCESS,
      rows: [{ kind: "step", id: "a|b", asOf: "2026-05-20", daysOld: 12, status: "fresh" }],
      summary: { staleCount: 0, totalCount: 1 },
    };
    expect(render(piped)).toContain("| step | a\\|b | 2026-05-20 | 12 | fresh |");
  });
});

describe("renderReport: Freshness failure rows", () => {
  it("tool unavailable", () => {
    const text = render({ kind: "tool-unavailable" } satisfies RunFailure);
    expect(text).toContain("Freshness_Status: failed: tool unavailable");
    expect(text).toContain("could not be started");
  });

  it("pack invalid carries the full E-PACK-INVALID text", () => {
    const raw = "check_deadlines: E-PACK-INVALID\nmissing field `asOf` in contact.phone";
    const invalid: PackInvalidResult = { kind: "pack-invalid", rawText: raw };
    const text = render(invalid);
    expect(text).toContain("Freshness_Status: failed: pack invalid");
    expect(text).toContain(raw);
  });

  it("tool error shows the returned message", () => {
    const text = render({ kind: "tool-error", message: "timeout" });
    expect(text).toContain("Freshness_Status: failed: tool error");
    expect(text).toContain("timeout");
  });

  it("empty output", () => {
    const text = render({ kind: "empty-output" });
    expect(text).toContain("Freshness_Status: failed: empty output");
  });

  it("malformed output shows the parse failure description and the offending line", () => {
    const failure: ParseFailure = {
      kind: "parse-failure",
      reason: "row count 3 does not match Summary Y=4",
      offendingLine: "step ship: asOf 2026-02-01, 10 days old, fresh",
      lineNumber: 4,
    };
    const text = render(failure);
    expect(text).toContain("Freshness_Status: failed: malformed output");
    expect(text).toContain("row count 3 does not match Summary Y=4");
    expect(text).toContain("(line 4)");
    expect(text).toContain("step ship: asOf 2026-02-01, 10 days old, fresh");
  });

  it("zero parsed rows gives no sources found", () => {
    const empty: ParsedOutput = {
      ...SUCCESS,
      rows: [],
      summary: { staleCount: 0, totalCount: 0 },
    };
    const text = render(empty);
    expect(text).toContain("Freshness_Status: failed: no sources found");
    expect(text).not.toContain("| kind | id |");
  });

  it("checkout path not configured names the setting", () => {
    const text = render({ kind: "checkout-not-configured" }, LINKS_CHECKOUT_FAILED);
    expect(text).toContain("Freshness_Status: failed: checkout path not configured");
    expect(text).toContain("clawbackHourPath");
    expect(text).toContain("Links_Status: failed: checkout path not configured");
  });

  it("checkout path not configured names the env var, the config file and the problem", () => {
    const configFile = "C:\\Users\\ADMIN\\.kiro\\crew\\pack-watcher.json";
    const text = render(
      { kind: "checkout-not-configured", configFile, problem: "the file is not valid JSON" },
      LINKS_CHECKOUT_FAILED,
    );
    expect(text).toContain("CLAWBACK_HOUR_PATH");
    expect(text).toContain(configFile);
    expect(text).toContain("not valid JSON");
  });

  it("checkout path not found contains the configured path", () => {
    const path = "C:\\Users\\ADMIN\\clawback-hour";
    const text = render({ kind: "checkout-not-found", path }, LINKS_CHECKOUT_FAILED);
    expect(text).toContain("Freshness_Status: failed: checkout path not found");
    expect(text).toContain(path);
  });

  it("permission denied shows the message", () => {
    const text = render({ kind: "permission-denied", message: "write outside reports/ refused" });
    expect(text).toContain("Freshness_Status: failed: permission denied");
    expect(text).toContain("write outside reports/ refused");
  });
});

describe("renderReport: sections fail independently", () => {
  it("writes the Links section when the Freshness section failed", () => {
    const text = render({ kind: "tool-unavailable" }, LINKS_OK);
    expect(text).toContain("Freshness_Status: failed: tool unavailable");
    expect(text).toContain("Links_Status: ok");
    expect(text).toContain("## Links");
  });

  it("writes the Freshness section when the Links check failed", () => {
    const linksFailed: LinkCheckOutcome = { ...LINKS_OK, status: "failed: pack file not found" };
    const text = render(SUCCESS, linksFailed);
    expect(text).toContain("Freshness_Status: ok");
    expect(text).toContain("Links_Status: failed: pack file not found");
    expect(text).toContain("## Freshness");
    expect(text).toContain("| deadline | fy-filing | 2026-05-20 | 12 | fresh |");
  });
});

describe("renderReport: untrusted text cannot create a heading", () => {
  const headingLines = (text: string): string[] => text.split("\n").filter((l) => /^ {0,3}#/.test(l));
  const baseline = headingLines(render(SUCCESS));

  it("renders a parse-failure reason with newline then # as text", () => {
    const failure: ParseFailure = { kind: "parse-failure", reason: "bad\n# Fake heading\r\n## Another" };
    const text = render(failure);
    expect(text).toContain("bad \\# Fake heading \\#\\# Another");
    expect(headingLines(text)).toEqual(headingLines(render({ kind: "empty-output" })));
  });

  it("renders a checkout path with newline then # as text", () => {
    const text = render({ kind: "checkout-not-found", path: "C:\\x\n# Fake heading" });
    expect(headingLines(text)).toEqual(headingLines(render({ kind: "empty-output" })));
    expect(baseline.length).toBeGreaterThan(0);
  });
});
