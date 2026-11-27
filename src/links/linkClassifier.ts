import type { HttpOutcome, LinkResult } from "./types";

/** The HTTP status column and the result for one Unique_URL. */
export interface LinkClassification {
  httpStatus: number | "none";
  result: LinkResult;
}

/**
 * Maps the outcome of one GET request to a Link_Result (Requirements 18.1 to 18.5).
 * 200 to 299 is OK, 300 to 399 is REDIRECT, every other status code is BROKEN,
 * and a timeout or network error is UNREACHABLE with no HTTP status.
 *
 * Throws when a "status" outcome carries no status code. The link checker turns that
 * into UNREACHABLE for the URL (Requirement 20.3), so one bad outcome never stops the run.
 */
export function classifyOutcome(outcome: HttpOutcome): LinkClassification {
  if (outcome.kind === "timeout" || outcome.kind === "network-error") {
    return { httpStatus: "none", result: "UNREACHABLE" };
  }
  const code = outcome.statusCode;
  if (code === undefined || !Number.isInteger(code)) {
    throw new Error(`HTTP outcome of kind "status" has no integer status code: ${String(code)}`);
  }
  if (code >= 200 && code <= 299) return { httpStatus: code, result: "OK" };
  if (code >= 300 && code <= 399) return { httpStatus: code, result: "REDIRECT" };
  return { httpStatus: code, result: "BROKEN" };
}

/** The classification for a Unique_URL that is never requested (Requirement 17.9). */
export function notFetchedClassification(): LinkClassification {
  return { httpStatus: "none", result: "NOT FETCHED" };
}
