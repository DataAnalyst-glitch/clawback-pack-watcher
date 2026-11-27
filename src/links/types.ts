/** One source entry in the Pack_File that carries a url or the needs-official-url status. */
export interface PackSourceRef {
  id: string;
  url?: string;
  status?: "needs-official-url";
}

/** A url from the Pack_File, counted once however many sources carry it. */
export interface UniqueUrl {
  url: string;
  /** Ids of the Pack_Sources that carry this url, in pack order. */
  usedBy: string[];
  /** False when the scheme is not http or https, or the url is malformed. */
  fetchable: boolean;
}

export type LinkResult = "OK" | "REDIRECT" | "BROKEN" | "UNREACHABLE" | "NOT FETCHED";

/** What the HTTP layer observed for one GET request. */
export interface HttpOutcome {
  kind: "status" | "timeout" | "network-error";
  statusCode?: number;
  /** Every Location header received, in order. Display text only. */
  locationHeaderValues?: string[];
}

/** One row of the Links_Table. */
export interface LinkCheckRow {
  url: string;
  usedBy: string[];
  httpStatus: number | "none";
  result: LinkResult;
  /** "-" unless result is REDIRECT. */
  locationDisplay: string;
}

/** The result of the whole Link_Check. */
export interface LinkCheckOutcome {
  status: "ok" | `skipped: ${string}` | `failed: ${string}`;
  /**
   * Detail for a failed or skipped status, such as the expected Pack_File path and the
   * OS or parser message. Shown in the Links section. Absent when there is nothing to add.
   */
  detail?: string;
  rows: LinkCheckRow[];
  noOfficialPageIds: string[];
  counts: {
    OK: number;
    REDIRECT: number;
    BROKEN: number;
    UNREACHABLE: number;
    NOT_FETCHED: number;
  };
}

/** Links_Status values the Pack_File read can produce (Requirement 16.6, 16.7, 16.8, 16.9, 16.11). */
export type PackReadFailureStatus =
  | "failed: pack file not found"
  | "failed: pack file unreadable"
  | "failed: pack file not readable by the sandbox"
  | "failed: pack file invalid JSON"
  | "failed: no sources found";

/** Links_Status when the `packFile` setting is absolute, has `..`, or leaves the checkout. */
export const PACK_FILE_NOT_ALLOWED = "failed: pack file path not allowed" as const;

/** The result of reading the Pack_File for the Link_Check. */
export type PackReadResult =
  | { kind: "ok"; sources: PackSourceRef[] }
  | {
      kind: "failed";
      status: PackReadFailureStatus;
      /** Expected path, OS or parser message, as the report should show them. */
      detail: string;
    };
