import type { ParseResult, ParsedOutput, ReportRow } from "../parser/types";
import type { LinkCheckOutcome } from "../links/types";

/**
 * A Freshness failure that happens before or around the tool output, so it never
 * reaches the parser. Each kind maps to one row of the design's Error Handling table.
 */
export type RunFailure =
  | { kind: "tool-unavailable" }
  | { kind: "tool-error"; message: string }
  | { kind: "empty-output" }
  | { kind: "checkout-not-configured" }
  | { kind: "checkout-not-found"; path: string }
  | { kind: "permission-denied"; message: string };

/** Everything the Freshness section can show: a parse result or a run-level failure. */
export type FreshnessInput = ParseResult | RunFailure;

export interface RenderInput {
  /** YYYY-MM-DD, host local date. Shown in the heading. */
  runDate: string;
  /** Generation timestamp. Kept on its own line so the rest of the body is deterministic. */
  generatedAt: string;
  freshness: FreshnessInput;
  links: LinkCheckOutcome;
}

const STALENESS_SENTENCE =
  "Staleness comes from `check_deadlines`, which uses a 90-day threshold fixed in the MCP server. " +
  "Pack Watcher copies each source's fresh or STALE verdict and does not compute ages or statuses.";

/** The Freshness_Status value for a freshness input, as written in the Report. */
export function freshnessStatus(input: FreshnessInput): string {
  switch (input.kind) {
    case "parsed":
      return input.rows.length === 0 ? "failed: no sources found" : "ok";
    case "pack-invalid":
      return "failed: pack invalid";
    case "parse-failure":
      return "failed: malformed output";
    case "tool-unavailable":
      return "failed: tool unavailable";
    case "tool-error":
      return "failed: tool error";
    case "empty-output":
      return "failed: empty output";
    case "checkout-not-configured":
      return "failed: checkout path not configured";
    case "checkout-not-found":
      return "failed: checkout path not found";
    case "permission-denied":
      return "failed: permission denied";
  }
}

/** Renders the Freshness section. Status values are copied, never recomputed. */
export function renderFreshnessSection(input: FreshnessInput): string {
  const heading = ["## Freshness", "", STALENESS_SENTENCE];
  if (input.kind === "parsed" && input.rows.length > 0) {
    return [...heading, "", ...successLines(input)].join("\n");
  }
  return [...heading, "", failureText(input)].join("\n");
}

/**
 * Placeholder for the Links section. Task 2.4 fills in the Links_Table, the summary line,
 * the "No official page" list and the failure messages. Until then the section has only its
 * heading, and Links_Status is shown at the top of the Report.
 */
export function renderLinksBody(_links: LinkCheckOutcome): string {
  return "";
}

/** Renders the Links section by calling the Links body hook. */
export function renderLinksSection(links: LinkCheckOutcome): string {
  const body = renderLinksBody(links);
  return body === "" ? "## Links" : `## Links\n\n${body}`;
}

/** Renders one complete Report as Markdown. The same inputs give the same text, apart from the Generated line. */
export function renderReport(input: RenderInput): string {
  return [
    `# Pack Watcher report: ${input.runDate}`,
    `Generated: ${input.generatedAt}`,
    `Freshness_Status: ${freshnessStatus(input.freshness)}`,
    `Links_Status: ${input.links.status}`,
    renderFreshnessSection(input.freshness),
    renderLinksSection(input.links),
  ].join("\n\n") + "\n";
}

function successLines(parsed: ParsedOutput): string[] {
  const rows = parsed.rows.map(tableRow);
  return [
    `The tool reported data as of ${parsed.asOfDate} for country ${parsed.country}.`,
    "",
    `Summary: ${parsed.summary.staleCount} of ${parsed.summary.totalCount} sources are STALE.`,
    "",
    "| kind | id | asOf | days old | status |",
    "| --- | --- | --- | --- | --- |",
    ...rows,
  ];
}

function tableRow(row: ReportRow): string {
  const daysOld = row.daysOld === null ? "n/a" : String(row.daysOld);
  return `| ${row.kind} | ${escapeCell(row.id)} | ${row.asOf} | ${daysOld} | ${row.status} |`;
}

/** Message text for every Freshness input that has no success table. */
function failureText(input: FreshnessInput): string {
  switch (input.kind) {
    case "parsed":
      return "check_deadlines returned no source lines, so there is nothing to report.";
    case "pack-invalid":
      return [
        "check_deadlines reported that the India pack is invalid. The full error text is:",
        "",
        fence(input.rawText),
      ].join("\n");
    case "parse-failure": {
      const lines = [`The tool output did not match the expected format: ${input.reason}`];
      if (input.offendingLine !== undefined) {
        const where = input.lineNumber !== undefined ? ` (line ${input.lineNumber})` : "";
        lines.push("", `First offending line${where}:`, "", fence(input.offendingLine));
      }
      return lines.join("\n");
    }
    case "tool-unavailable":
      return "The check_deadlines tool could not be started, or its MCP server exited before it returned a result. No freshness rows are available for this run.";
    case "tool-error":
      return ["check_deadlines returned an error. Its message is:", "", fence(input.message)].join("\n");
    case "empty-output":
      return "check_deadlines returned no text, so no freshness rows are available.";
    case "checkout-not-configured":
      return "The setting clawbackHourPath is not set. Set it to the local clawback-hour checkout. The check_deadlines call and the link check were skipped.";
    case "checkout-not-found":
      return `The setting clawbackHourPath points to ${codeSpan(input.path)}, which does not exist or is not a directory. The check_deadlines call and the link check were skipped.`;
    case "permission-denied":
      return ["An action was outside the app's permissions and was aborted. Details:", "", fence(input.message)].join("\n");
  }
}

/** A fenced block whose fence is longer than any backtick run in the text, so the text cannot close it. */
function fence(text: string): string {
  const marker = "`".repeat(Math.max(3, longestBacktickRun(text) + 1));
  return `${marker}\n${text}\n${marker}`;
}

/** An inline code span that holds any text, including backticks. */
function codeSpan(text: string): string {
  const marker = "`".repeat(longestBacktickRun(text) + 1);
  const padded = /^`|`$/.test(text) ? ` ${text} ` : text;
  return `${marker}${padded}${marker}`;
}

function longestBacktickRun(text: string): number {
  let longest = 0;
  for (const run of text.match(/`+/g) ?? []) {
    longest = Math.max(longest, run.length);
  }
  return longest;
}

/** Escapes a pipe so that a table cell cannot add a column. */
function escapeCell(text: string): string {
  return text.replace(/\|/g, "\\|");
}
