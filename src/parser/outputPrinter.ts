import type { ParsedOutput, ReportRow } from "./types";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const COUNTRY_RE = /^[A-Z]+$/;

/**
 * Renders a ParsedOutput as check_deadlines output text, in the same line forms the parser reads.
 * Throws when a value cannot be written in those forms, so that the output always parses back.
 * The text has no trailing newline.
 */
export function printToolOutput(output: ParsedOutput): string {
  if (!COUNTRY_RE.test(output.country)) {
    throw new Error(`country "${output.country}" cannot be printed`);
  }
  if (!DATE_RE.test(output.asOfDate)) {
    throw new Error(`header date "${output.asOfDate}" is not YYYY-MM-DD`);
  }

  const lines = [`check_deadlines: ${output.country} as of ${output.asOfDate}`];
  for (const row of output.rows) {
    lines.push(printRow(row));
  }
  lines.push(
    `Summary: ${output.summary.staleCount} of ${output.summary.totalCount} sources older than 90 days.`,
  );
  return lines.join("\n");
}

function printRow(row: ReportRow): string {
  if (row.id.length === 0 || /[\r\n]/.test(row.id)) {
    throw new Error(`id "${row.id}" cannot be printed on one line`);
  }

  if (row.asOf === "unreadable") {
    if (row.daysOld !== null || row.status !== "STALE") {
      throw new Error(`unreadable row "${row.id}" must have no days-old value and status STALE`);
    }
    return `${row.kind} ${row.id}: asOf unreadable, STALE`;
  }

  if (!DATE_RE.test(row.asOf)) {
    throw new Error(`asOf "${row.asOf}" for "${row.id}" is not YYYY-MM-DD or unreadable`);
  }
  if (row.daysOld === null || !Number.isInteger(row.daysOld) || row.daysOld < 0) {
    throw new Error(`days old for "${row.id}" must be a whole number`);
  }
  return `${row.kind} ${row.id}: asOf ${row.asOf}, ${row.daysOld} days old, ${row.status}`;
}
