import type { PackSourceRef, UniqueUrl } from "./types";

export interface DedupeResult {
  /** One entry per distinct url string, in order of first appearance. */
  uniqueUrls: UniqueUrl[];
  /** Ids of the needs-official-url sources, in pack order. They are never fetched. */
  noOfficialPageIds: string[];
}

/**
 * True only for an absolute http or https URL with a host, written without
 * whitespace or control characters. The URL string is never normalized here.
 */
export function isFetchableUrl(url: string): boolean {
  if (/[\s\u0000-\u001f\u007f]/.test(url)) {
    return false;
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return false;
  }
  return parsed.hostname !== "";
}

/**
 * Reduces Pack_Sources to Unique_URLs. Two urls are the same when their strings are
 * identical. Each Unique_URL lists the ids of every source that carries it. Sources
 * with no url and the needs-official-url status become No_Official_Page ids.
 */
export function dedupeSources(sources: readonly PackSourceRef[]): DedupeResult {
  const byUrl = new Map<string, UniqueUrl>();
  const noOfficialPageIds: string[] = [];

  for (const source of sources) {
    if (typeof source.url === "string") {
      const existing = byUrl.get(source.url);
      if (existing) {
        existing.usedBy.push(source.id);
      } else {
        byUrl.set(source.url, {
          url: source.url,
          usedBy: [source.id],
          fetchable: isFetchableUrl(source.url),
        });
      }
    } else if (source.status === "needs-official-url") {
      noOfficialPageIds.push(source.id);
    }
  }

  return { uniqueUrls: [...byUrl.values()], noOfficialPageIds };
}
