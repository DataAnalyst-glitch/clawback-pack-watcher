import type { ReportRow } from "../parser/types";
import type { LinkCheckRow } from "../links/types";

/** The structured run summary that the Freshness board reads. */
export interface RunSummary {
  runDate: string;
  reportFileName: string;
  freshnessStatus: string;
  linksStatus: string;
  rows: ReportRow[];
  linkRows: LinkCheckRow[];
  noOfficialPageIds: string[];
  /** ISO 8601 timestamp. */
  generatedAt: string;
}
