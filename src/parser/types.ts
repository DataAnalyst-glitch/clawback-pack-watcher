/** Source_Kind of a Source_Line in check_deadlines output. */
export type SourceKind = "meta" | "deadline" | "step" | "contact";

/** Freshness status exactly as check_deadlines states it. */
export type FreshnessStatus = "fresh" | "STALE";

/** One parsed Source_Line. */
export interface ReportRow {
  kind: SourceKind;
  id: string;
  /** YYYY-MM-DD, or "unreadable" when the tool could not read the date. */
  asOf: string | "unreadable";
  /** Whole number of days old, or null when asOf is "unreadable". */
  daysOld: number | null;
  status: FreshnessStatus;
}

/** A successfully parsed check_deadlines output. */
export interface ParsedOutput {
  kind: "parsed";
  /** Country code from the header, for example "IN". */
  country: string;
  /** Header date, YYYY-MM-DD. */
  asOfDate: string;
  /** Rows in the order they appeared in the tool output. */
  rows: ReportRow[];
  /** X (stale count) and Y (total count) from the Summary line. */
  summary: { staleCount: number; totalCount: number };
}

/** The tool reported E-PACK-INVALID. The full text is kept verbatim. */
export interface PackInvalidResult {
  kind: "pack-invalid";
  rawText: string;
}

/** The tool output does not match the grammar or its counts do not agree. */
export interface ParseFailure {
  kind: "parse-failure";
  reason: string;
  /** The first line that does not fit the grammar, when one was found. */
  offendingLine?: string;
  /** 1-based line number of offendingLine. */
  lineNumber?: number;
}

export type ParseResult = ParsedOutput | PackInvalidResult | ParseFailure;
