import type { ParseResult, ParsedOutput, ReportRow } from "../parser/types";
import type { LinkCheckOutcome, LinkCheckRow } from "../links/types";

/**
 * A Freshness failure that happens before or around the tool output, so it never
 * reaches the parser. Each kind maps to one row of the design's Error Handling table.
 */
export type RunFailure =
  | { kind: "tool-unavailable" }
  | { kind: "tool-error"; message: string }
  | { kind: "empty-output" }
  | { kind: "checkout-not-configured"; configFile?: string; problem?: string }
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
  /** Display path of this Report, `~/.kiro/crew/pack-watcher/reports/<file name>`. */
  reportPath?: string;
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
 * Renders the Links section. A completed check (Links_Status ok) shows the summary, the
 * Links_Table and the No official page list. A failed or skipped check shows its status and
 * message and no table, so the Freshness section is written on its own.
 */
export function renderLinksSection(links: LinkCheckOutcome): string {
  const body = links.status === "ok" ? renderCompletedLinks(links) : renderFailedLinks(links);
  return `## Links\n\n${body}`;
}

/** The sentence required when the Pack_File could not be read (Requirement 16.12). */
const NO_URL_LIST_SENTENCE = "No URL list was used because the Pack_File could not be read.";

function renderCompletedLinks(links: LinkCheckOutcome): string {
  const { counts } = links;
  const summary =
    `Links: ${counts.OK} OK, ${counts.REDIRECT} REDIRECT, ${counts.BROKEN} BROKEN, ` +
    `${counts.UNREACHABLE} UNREACHABLE, ${counts.NOT_FETCHED} NOT FETCHED, ` +
    `${links.noOfficialPageIds.length} no official page.`;

  const noOfficial =
    links.noOfficialPageIds.length === 0
      ? "None."
      : links.noOfficialPageIds.map((id) => `- ${codeSpan(displayText(id))}`).join("\n");

  return [
    summary,
    "",
    "Pack_Watcher sent one read-only GET request per Unique_URL and did not follow redirects.",
    "",
    "A REDIRECT target is shown in the Location column and was not requested. " +
      "The maintainer should update the pack URL for each REDIRECT row.",
    "",
    "| URL | HTTP status | result | Location | used by |",
    "| --- | --- | --- | --- | --- |",
    ...links.rows.map(linkTableRow),
    "",
    "### No official page",
    "",
    noOfficial,
  ].join("\n");
}

function linkTableRow(row: LinkCheckRow): string {
  const url = escapeCell(codeSpan(displayText(row.url)));
  const usedBy = escapeCell(row.usedBy.map((id) => codeSpan(displayText(id))).join(", "));
  // locationDisplay already escapes pipes and wraps the value in code, so it is not escaped again.
  return `| ${url} | ${row.httpStatus} | ${row.result} | ${row.locationDisplay} | ${usedBy} |`;
}

function renderFailedLinks(links: LinkCheckOutcome): string {
  return [`Links_Status: ${links.status}`, "", failureMessage(links)].join("\n");
}

/** The message for each failed or skipped Links_Status (Requirements 16.6 to 16.12, 20.4). */
function failureMessage(links: LinkCheckOutcome): string {
  const { status, detail } = links;
  const withDetail = (lead: string, rest: string[] = []): string =>
    [lead, ...(detail === undefined ? [] : ["", fence(detail)]), ...rest].join("\n");

  switch (status) {
    case "failed: pack file not found":
      return withDetail("The Pack_File was not found. Expected location:", ["", NO_URL_LIST_SENTENCE]);
    case "failed: pack file unreadable":
      return withDetail("The Pack_File exists but could not be read. Operating system error:", ["", NO_URL_LIST_SENTENCE]);
    case "failed: pack file not readable by the sandbox":
      return withDetail("The Crew sandbox denied reading the Pack_File. Expected path and denial message:", ["", NO_URL_LIST_SENTENCE]);
    case "failed: pack file invalid JSON":
      return withDetail("The Pack_File is not valid JSON. Parser error:", ["", NO_URL_LIST_SENTENCE]);
    case "failed: no sources found":
      return withDetail("The Pack_File is valid JSON but has no source with a url and no source with the status needs-official-url.", ["", NO_URL_LIST_SENTENCE]);
    case "failed: pack file path not allowed":
      return withDetail(
        "The packFile setting must be a relative path inside the checkout, with no drive letter, leading separator or `..` segment. The Link_Check was skipped. Value found:",
      );
    case "failed: checkout path not configured":
      return "The setting clawbackHourPath is not set. Set it to the local clawback-hour checkout. The Link_Check was skipped.";
    case "failed: checkout path not found":
      return withDetail("The setting clawbackHourPath does not point to an existing directory. The Link_Check was skipped. Configured path:");
    case "failed: permission denied":
      return withDetail("An action was outside the app's permissions and was aborted. The Link_Check was stopped. Details:");
    default:
      if (status.startsWith("skipped: ")) {
        return withDetail(`The Link_Check was skipped: ${status.slice("skipped: ".length)}.`);
      }
      return withDetail("The Link_Check failed.");
  }
}

/** Replaces control characters so that a value cannot break a table row or a line. */
function displayText(text: string): string {
  return text.replace(/[\u0000-\u001f\u007f-\u009f]/gu, "?");
}

/** Turns free text into one line of plain Markdown text: line breaks become spaces and Markdown control characters are escaped. */
function inlineText(text: string): string {
  return text
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/gu, " ")
    .replace(/[\\`*_{}\[\]<>()#+!|~&-]/g, "\\$&");
}

/** Renders one complete Report as Markdown. The same inputs give the same text, apart from the Generated line. */
export function renderReport(input: RenderInput): string {
  return [
    `# Pack Watcher report: ${input.runDate}`,
    `Generated: ${input.generatedAt}`,
    ...(input.reportPath === undefined ? [] : [`Report: ${input.reportPath}`]),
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
      const lines = [`The tool output did not match the expected format: ${inlineText(input.reason)}`];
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
    case "checkout-not-configured": {
      if (input.configFile === undefined) {
        return "The setting clawbackHourPath is not set. Set it to the local clawback-hour checkout. The check_deadlines call and the link check were skipped.";
      }
      const problem =
        input.problem === undefined
          ? ""
          : ` The config file ${codeSpan(displayText(input.configFile))} was found but not used: ${inlineText(input.problem)}.`;
      return `The clawback-hour checkout path is not configured. Set the environment variable CLAWBACK_HOUR_PATH, or set the Crew app config key clawbackHourPath, or create the config file ${codeSpan(displayText(input.configFile))} containing {"clawbackHourPath": "<path>"}.${problem} The check_deadlines call and the link check were skipped.`;
    }
    case "checkout-not-found":
      return `The setting clawbackHourPath points to ${codeSpan(displayText(input.path))}, which does not exist or is not a directory. The check_deadlines call and the link check were skipped.`;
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
