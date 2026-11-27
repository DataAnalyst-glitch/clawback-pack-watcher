import { classifyOutcome, notFetchedClassification } from "./linkClassifier";
import {
  LINK_CONCURRENCY_LIMIT,
  LINK_REQUEST_TIMEOUT_MS,
  type HttpLayer,
} from "./httpLayer";
import { locationDisplay } from "./locationDisplay";
import type { LinkCheckOutcome, LinkCheckRow, UniqueUrl } from "./types";

export interface LinkCheckOptions {
  /** Per-request limit in milliseconds. Defaults to the Link_Request_Timeout (15 s). */
  timeoutMs?: number;
  /** Maximum requests in flight. Defaults to the Link_Concurrency_Limit (4). */
  concurrency?: number;
}

/**
 * Checks every Unique_URL with one GET request each (Requirements 17 and 20).
 *
 * - Only the URLs in `uniqueUrls` are ever passed to `http.get`. A Location value
 *   or any other URL found during the check is never requested.
 * - A URL that is not fetchable gets NOT FETCHED with HTTP status `none` and no request.
 * - At most `concurrency` requests run at once.
 * - A request that exceeds `timeoutMs`, rejects, or returns an outcome that cannot be
 *   classified becomes UNREACHABLE with HTTP status `none`. The other URLs continue.
 *
 * Rows keep the order of `uniqueUrls`, which is the first-appearance order in the Pack_File.
 */
export async function checkLinks(
  uniqueUrls: readonly UniqueUrl[],
  noOfficialPageIds: readonly string[],
  http: HttpLayer,
  options: LinkCheckOptions = {},
): Promise<LinkCheckOutcome> {
  const timeoutMs = options.timeoutMs ?? LINK_REQUEST_TIMEOUT_MS;
  const concurrency = options.concurrency ?? LINK_CONCURRENCY_LIMIT;

  const rows: LinkCheckRow[] = new Array<LinkCheckRow>(uniqueUrls.length);
  let next = 0;

  const worker = async (): Promise<void> => {
    while (next < uniqueUrls.length) {
      const index = next;
      next += 1;
      const unique = uniqueUrls[index];
      if (unique === undefined) continue;
      rows[index] = await checkOne(unique, http, timeoutMs);
    }
  };

  const workerCount = Math.max(1, Math.min(concurrency, uniqueUrls.length));
  await Promise.all(Array.from({ length: workerCount }, () => worker()));

  return {
    status: "ok",
    rows,
    noOfficialPageIds: [...noOfficialPageIds],
    counts: countResults(rows),
  };
}

async function checkOne(
  unique: UniqueUrl,
  http: HttpLayer,
  timeoutMs: number,
): Promise<LinkCheckRow> {
  const base = { url: unique.url, usedBy: [...unique.usedBy] };

  if (!unique.fetchable) {
    const { httpStatus, result } = notFetchedClassification();
    return { ...base, httpStatus, result, locationDisplay: locationDisplay(result) };
  }

  try {
    const outcome = await withTimeout(http.get(unique.url, { timeoutMs }), timeoutMs);
    const { httpStatus, result } = classifyOutcome(outcome);
    return {
      ...base,
      httpStatus,
      result,
      locationDisplay: locationDisplay(result, outcome.locationHeaderValues),
    };
  } catch {
    return { ...base, httpStatus: "none", result: "UNREACHABLE", locationDisplay: "-" };
  }
}

/** Rejects with a timeout error when `promise` has not settled within `ms`. */
function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no response within ${ms} ms`)), ms);
  });
  return Promise.race([promise, expired]).finally(() => clearTimeout(timer));
}

function countResults(rows: readonly LinkCheckRow[]): LinkCheckOutcome["counts"] {
  const counts: LinkCheckOutcome["counts"] = {
    OK: 0,
    REDIRECT: 0,
    BROKEN: 0,
    UNREACHABLE: 0,
    NOT_FETCHED: 0,
  };
  for (const row of rows) {
    if (row.result === "NOT FETCHED") counts.NOT_FETCHED += 1;
    else counts[row.result] += 1;
  }
  return counts;
}
