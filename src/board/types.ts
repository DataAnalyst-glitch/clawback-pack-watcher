/** One row of the Freshness_Section table. Values are copied from the Report, never recomputed. */
export interface BoardFreshnessRow {
  /** "meta" | "deadline" | "step" | "contact", copied as written. */
  kind: string;
  id: string;
  /** YYYY-MM-DD or "unreadable", copied as written. */
  asOf: string;
  /** null when the Report cell was "n/a". */
  daysOld: number | null;
  /** "fresh" | "STALE", copied as written. */
  status: string;
}

/** One row of the Links_Table. */
export interface BoardLinkRow {
  url: string;
  /** The cell text, for example "200" or "none". */
  httpStatus: string;
  /** "OK" | "REDIRECT" | "BROKEN" | "UNREACHABLE" | "NOT FETCHED". */
  result: string;
  /** null when the cell was "-" and the result is not REDIRECT. */
  locationDisplay: string | null;
  usedBy: string[];
}

/** A completed Freshness section: status "ok" plus its rows and summary. */
export interface FreshnessSectionOk {
  status: "ok";
  asOfDate: string;
  country: string;
  staleCount: number;
  totalCount: number;
  rows: BoardFreshnessRow[];
}

/** A completed Links section. */
export interface LinksSectionOk {
  status: "ok";
  counts: {
    OK: number;
    REDIRECT: number;
    BROKEN: number;
    UNREACHABLE: number;
    NOT_FETCHED: number;
    noOfficialPage: number;
  };
  rows: BoardLinkRow[];
  noOfficialPageIds: string[];
}

/** A section whose status begins with "failed:" or "skipped:". Shown in place of rows. */
export interface SectionFailed {
  status: string;
  /** The Section_Message, fence lines removed. */
  message: string;
}

export type FreshnessSection = FreshnessSectionOk | SectionFailed;
export type LinksSection = LinksSectionOk | SectionFailed;

/** The JSON body of GET /api/board. */
export type BoardData =
  | {
      state: "ok";
      fileName: string;
      runDate: string;
      generatedAt: string;
      freshness: FreshnessSection;
      links: LinksSection;
    }
  | { state: "no-report" }
  | { state: "error"; fileName?: string; reportDirectory?: string; message: string };

/** Link result counts of one Report. */
export interface HistoryCounts {
  OK: number;
  REDIRECT: number;
  BROKEN: number;
  UNREACHABLE: number;
}
/** One Report in the run history. */
export interface HistoryEntry {
  fileName: string;
  /** The Run_Date from the Report, or from the file name when the Report could not be parsed. */
  runDate: string;
  /** "ok" when the Report parsed. "unreadable" when it was too large, could not be read, or did not parse. */
  state: "ok" | "unreadable";
  /** Null when the Freshness section did not complete. */
  staleCount: number | null;
  /** Null when the Links section did not complete. */
  counts: HistoryCounts | null;
  /** Why the Report is unreadable. */
  note?: string;
}
/** The JSON body of GET /api/board/history. */
export type HistoryData = { state: "ok"; reports: HistoryEntry[] } | { state: "error"; message: string };

/** Result of parsing one Report's Markdown text. */
export type ParseResult =
  | {
      kind: "ok";
      runDate: string;
      generatedAt: string;
      freshness: FreshnessSection;
      links: LinksSection;
    }
  | { kind: "parse-failure"; reason: string; offendingLine?: string };

/** One candidate entry from the Report_Directory listing. */
export interface ReportEntry {
  name: string;
  isFile: boolean;
}
