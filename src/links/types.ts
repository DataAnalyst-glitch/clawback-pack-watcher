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
