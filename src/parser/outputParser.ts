import type {
  FreshnessStatus,
  ParseFailure,
  ParseResult,
  ReportRow,
  SourceKind,
} from "./types";

const PACK_INVALID_PREFIX = "check_deadlines: E-PACK-INVALID";
const HEADER_RE = /^check_deadlines: ([A-Z]+) as of (\d{4}-\d{2}-\d{2})$/;
const SUMMARY_RE = /^Summary: (\d+) of (\d+) sources older than 90 days\.$/;
const READABLE_RE =
  /^(meta|deadline|step|contact) (.+?): asOf (\d{4}-\d{2}-\d{2}), (\d+) days old, (fresh|STALE)$/;
const UNREADABLE_RE = /^(meta|deadline|step|contact) (.+?): asOf unreadable, STALE$/;

/**
 * Parses check_deadlines output text per the grammar in design.md.
 *
 * - A text beginning with `check_deadlines: E-PACK-INVALID` is a pack-invalid result, kept verbatim.
 * - A single trailing newline is accepted.
 * - Each status is taken exactly as the line states it. It is never derived from the days-old value.
 * - The row count must equal Y, and the STALE count must equal X.
 */
export function parseToolOutput(text: string): ParseResult {
  if (text.startsWith(PACK_INVALID_PREFIX)) {
    return { kind: "pack-invalid", rawText: text };
  }

  const body = text.endsWith("\n") ? text.slice(0, -1) : text;
  const lines = body.split("\n");

  const header = HEADER_RE.exec(lines[0] ?? "");
  if (!header) {
    return failure("missing or malformed header line", lines[0], 1);
  }
  const country = header[1]!;
  const asOfDate = header[2]!;

  const rows: ReportRow[] = [];
  let summary: { staleCount: number; totalCount: number } | null = null;

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i]!;
    const lineNumber = i + 1;

    const summaryMatch = SUMMARY_RE.exec(line);
    if (summaryMatch) {
      if (i !== lines.length - 1) {
        return failure("Summary line appears before the last line", line, lineNumber);
      }
      summary = {
        staleCount: Number(summaryMatch[1]),
        totalCount: Number(summaryMatch[2]),
      };
      continue;
    }

    const row = parseSourceLine(line);
    if (!row) {
      return failure("line matches no Source_Line form", line, lineNumber);
    }
    rows.push(row);
  }

  if (summary === null) {
    return failure("missing Summary line as the last line");
  }

  if (rows.length !== summary.totalCount) {
    return failure(
      `row count ${rows.length} does not match Summary Y ${summary.totalCount}`,
    );
  }

  const staleRows = rows.filter((row) => row.status === "STALE").length;
  if (staleRows !== summary.staleCount) {
    return failure(
      `STALE row count ${staleRows} does not match Summary X ${summary.staleCount}`,
    );
  }

  return {
    kind: "parsed",
    country,
    asOfDate,
    rows,
    summary,
  };
}

function parseSourceLine(line: string): ReportRow | null {
  const readable = READABLE_RE.exec(line);
  if (readable) {
    return {
      kind: readable[1] as SourceKind,
      id: readable[2]!,
      asOf: readable[3]!,
      daysOld: Number(readable[4]),
      status: readable[5] as FreshnessStatus,
    };
  }

  const unreadable = UNREADABLE_RE.exec(line);
  if (unreadable) {
    return {
      kind: unreadable[1] as SourceKind,
      id: unreadable[2]!,
      asOf: "unreadable",
      daysOld: null,
      status: "STALE",
    };
  }

  return null;
}

function failure(reason: string, offendingLine?: string, lineNumber?: number): ParseFailure {
  const result: ParseFailure = { kind: "parse-failure", reason };
  if (offendingLine !== undefined) result.offendingLine = offendingLine;
  if (lineNumber !== undefined) result.lineNumber = lineNumber;
  return result;
}
