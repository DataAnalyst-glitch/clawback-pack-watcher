import { describe, expect, it } from "vitest";
import { fakeHttpLayer, type ScriptedHttpResponse } from "../src/links/httpLayer";
import { checkLinks } from "../src/links/linkChecker";
import type { LinkCheckOutcome, PackSourceRef } from "../src/links/types";
import { readPackSources, type ReadText } from "../src/links/urlCollector";
import { dedupeSources } from "../src/links/urlDedupe";
import type { ParsedOutput } from "../src/parser/types";
import { renderReport } from "../src/report/reportRenderer";

const RUN_DATE = "2026-06-01";
const GENERATED = "2026-06-01T03:30:12.000Z";

const A = "https://official.example.org/a";
const B = "https://official.example.org/b";
const C = "https://official.example.org/c";
const D = "https://official.example.org/d";
const E = "ftp://files.example.org/x";

const FRESHNESS: ParsedOutput = {
  kind: "parsed",
  country: "IN",
  asOfDate: "2026-06-01",
  rows: [
    { kind: "meta", id: "ncpi-overview", asOf: "2026-01-15", daysOld: 137, status: "STALE" },
    { kind: "deadline", id: "fy-filing", asOf: "2026-05-20", daysOld: 12, status: "fresh" },
  ],
  summary: { staleCount: 1, totalCount: 2 },
};

/** Sources in pack order. A and the ftp URL repeat or sit beside one needs-official-url source. */
const SOURCES: PackSourceRef[] = [
  { id: "steps[0].source", url: A },
  { id: "steps[1].source", url: B },
  { id: "contacts[0].source", url: C },
  { id: "contacts[1].source", url: D },
  { id: "deadlines[0].source", url: E },
  { id: "steps[2].source", url: A },
  { id: "scamScripts[0].source", status: "needs-official-url" },
];

const SCRIPT: Record<string, ScriptedHttpResponse> = {
  [A]: { outcome: { kind: "status", statusCode: 200 } },
  [B]: { outcome: { kind: "status", statusCode: 301, locationHeaderValues: ["/new/page"] } },
  [C]: { outcome: { kind: "status", statusCode: 404 } },
  [D]: { outcome: { kind: "timeout" } },
};

async function linksFor(
  sources: PackSourceRef[],
  script: Record<string, ScriptedHttpResponse> = {},
): Promise<{ outcome: LinkCheckOutcome; requested: string[] }> {
  const { uniqueUrls, noOfficialPageIds } = dedupeSources(sources);
  const http = fakeHttpLayer(script);
  const outcome = await checkLinks(uniqueUrls, noOfficialPageIds, http);
  return { outcome, requested: http.requested };
}

function render(links: LinkCheckOutcome): string {
  return renderReport({ runDate: RUN_DATE, generatedAt: GENERATED, freshness: FRESHNESS, links });
}

function tableRows(text: string): string[] {
  return text.split("\n").filter((line) => line.startsWith("| `"));
}

describe("Links section: completed check", () => {
  it("writes the summary line with one count per Link_Result and the No official page count", async () => {
    const { outcome } = await linksFor(SOURCES, SCRIPT);
    const text = render(outcome);
    expect(text).toContain(
      "Links: 1 OK, 1 REDIRECT, 1 BROKEN, 1 UNREACHABLE, 1 NOT FETCHED, 1 no official page.",
    );
    expect(text).toContain("Links_Status: ok");
  });

  it("writes one table row per Unique_URL in first-appearance order, with used by listing every source id", async () => {
    const { outcome } = await linksFor(SOURCES, SCRIPT);
    const text = render(outcome);
    expect(text).toContain("| URL | HTTP status | result | Location | used by |");
    expect(tableRows(text)).toEqual([
      "| `https://official.example.org/a` | 200 | OK | - | `steps[0].source`, `steps[2].source` |",
      "| `https://official.example.org/b` | 301 | REDIRECT | `/new/page` | `steps[1].source` |",
      "| `https://official.example.org/c` | 404 | BROKEN | - | `contacts[0].source` |",
      "| `https://official.example.org/d` | none | UNREACHABLE | - | `contacts[1].source` |",
      "| `ftp://files.example.org/x` | none | NOT FETCHED | - | `deadlines[0].source` |",
    ]);
  });

  it("shows a REDIRECT Location value as written, a relative value included", async () => {
    const { outcome } = await linksFor(SOURCES, SCRIPT);
    expect(render(outcome)).toContain("| `https://official.example.org/b` | 301 | REDIRECT | `/new/page` |");
  });

  it("shows (no Location header) for a REDIRECT with no Location header", async () => {
    const { outcome } = await linksFor([{ id: "s1", url: B }], {
      [B]: { outcome: { kind: "status", statusCode: 302 } },
    });
    expect(render(outcome)).toContain("| 302 | REDIRECT | (no Location header) |");
  });

  it("escapes a pipe in a Location value so the row keeps its five columns", async () => {
    const { outcome } = await linksFor([{ id: "s1", url: B }], {
      [B]: { outcome: { kind: "status", statusCode: 301, locationHeaderValues: ["/a|b"] } },
    });
    expect(tableRows(render(outcome))).toEqual([
      "| `https://official.example.org/b` | 301 | REDIRECT | `/a\\|b` | `s1` |",
    ]);
  });

  it("lists each No_Official_Page id under the No official page heading", async () => {
    const { outcome } = await linksFor(SOURCES, SCRIPT);
    const text = render(outcome);
    expect(text).toContain("### No official page\n\n- `scamScripts[0].source`");
  });

  it("writes None. under No official page when no source has that status", async () => {
    const { outcome } = await linksFor([{ id: "s1", url: A }], {});
    expect(render(outcome)).toContain("### No official page\n\nNone.");
  });

  it("states the one read-only GET per URL without following redirects, and the REDIRECT update advice", async () => {
    const { outcome } = await linksFor(SOURCES, SCRIPT);
    const text = render(outcome);
    expect(text).toContain(
      "Pack_Watcher sent one read-only GET request per Unique_URL and did not follow redirects.",
    );
    expect(text).toContain("A REDIRECT target is shown in the Location column and was not requested.");
    expect(text).toContain("The maintainer should update the pack URL for each REDIRECT row.");
  });

  it("keeps Links_Status ok when some links are BROKEN, UNREACHABLE or REDIRECT", async () => {
    const { outcome } = await linksFor(SOURCES, SCRIPT);
    expect(outcome.status).toBe("ok");
    expect(render(outcome)).toContain("Links_Status: ok");
  });
});

describe("Links section: failure statuses", () => {
  const ZERO = { OK: 0, REDIRECT: 0, BROKEN: 0, UNREACHABLE: 0, NOT_FETCHED: 0 };

  it.each([
    ["failed: pack file not found", "/checkout/packages/packs/in.json", "The Pack_File was not found."],
    ["failed: pack file unreadable", "/checkout/packages/packs/in.json: EIO: i/o error", "could not be read"],
    ["failed: pack file invalid JSON", "/checkout/packages/packs/in.json: Unexpected token", "is not valid JSON"],
    ["failed: no sources found", "no url or needs-official-url source", "has no source with a url"],
  ])("shows %s with its message, the detail, and the no-list sentence", (status, detail, message) => {
    const text = render({ status, detail, rows: [], noOfficialPageIds: [], counts: ZERO } as LinkCheckOutcome);
    expect(text).toContain(`Links_Status: ${status}`);
    expect(text).toContain(message);
    expect(text).toContain(detail);
    expect(text).toContain("No URL list was used because the Pack_File could not be read.");
    expect(text).not.toContain("| URL | HTTP status |");
  });

  it("shows the checkout path not configured message", () => {
    const text = render({
      status: "failed: checkout path not configured",
      rows: [],
      noOfficialPageIds: [],
      counts: ZERO,
    });
    expect(text).toContain("Links_Status: failed: checkout path not configured");
    expect(text).toContain("clawbackHourPath is not set");
  });

  it("shows the configured path for checkout path not found", () => {
    const path = "C:\\Users\\ADMIN\\clawback-hour";
    const text = render({
      status: "failed: checkout path not found",
      detail: path,
      rows: [],
      noOfficialPageIds: [],
      counts: ZERO,
    });
    expect(text).toContain("Links_Status: failed: checkout path not found");
    expect(text).toContain(path);
  });

  it("shows the permission denied message", () => {
    const text = render({
      status: "failed: permission denied",
      detail: "write outside reports/ refused",
      rows: [],
      noOfficialPageIds: [],
      counts: ZERO,
    });
    expect(text).toContain("Links_Status: failed: permission denied");
    expect(text).toContain("write outside reports/ refused");
  });
});

describe("Sandbox denial of the Pack_File", () => {
  it("sends no request, shows the sandbox status and denial, and still writes the Freshness section", async () => {
    const denied: ReadText = async (filePath) => {
      throw Object.assign(new Error(`EACCES: permission denied, open '${filePath}'`), { code: "EACCES" });
    };
    const http = fakeHttpLayer();

    const pack = await readPackSources("C:\\Users\\ADMIN\\clawback-hour", denied);
    if (pack.kind !== "failed") throw new Error("expected the sandbox denial to fail the pack read");
    expect(pack.status).toBe("failed: pack file not readable by the sandbox");
    expect(pack.detail).toContain("EACCES");
    expect(http.requested).toEqual([]);

    const links: LinkCheckOutcome = {
      status: pack.status,
      detail: pack.detail,
      rows: [],
      noOfficialPageIds: [],
      counts: { OK: 0, REDIRECT: 0, BROKEN: 0, UNREACHABLE: 0, NOT_FETCHED: 0 },
    };
    const text = render(links);

    expect(text).toContain("Links_Status: failed: pack file not readable by the sandbox");
    expect(text).toContain("No URL list was used because the Pack_File could not be read.");
    expect(text).toContain("EACCES");
    expect(text).toContain("## Freshness");
    expect(text).toContain("| meta | ncpi-overview | 2026-01-15 | 137 | STALE |");
    expect(text).toContain("| deadline | fy-filing | 2026-05-20 | 12 | fresh |");
    expect(http.requested).toEqual([]);
  });
});
