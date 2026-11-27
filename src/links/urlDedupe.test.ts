import { describe, expect, it } from "vitest";
import { dedupeSources, isFetchableUrl } from "./urlDedupe";

describe("dedupeSources", () => {
  it("keeps first-appearance order and lists every id that carries a url", () => {
    const result = dedupeSources([
      { id: "steps[0].source", url: "https://b.gov.in/" },
      { id: "steps[1].source", url: "https://a.gov.in/" },
      { id: "contacts[0].source", url: "https://b.gov.in/" },
    ]);
    expect(result.uniqueUrls).toEqual([
      { url: "https://b.gov.in/", usedBy: ["steps[0].source", "contacts[0].source"], fetchable: true },
      { url: "https://a.gov.in/", usedBy: ["steps[1].source"], fetchable: true },
    ]);
    expect(result.noOfficialPageIds).toEqual([]);
  });

  it("returns needs-official-url sources as No_Official_Page ids and never as URLs", () => {
    const result = dedupeSources([
      { id: "steps[0].source", status: "needs-official-url" },
      { id: "scamScripts[0].source", status: "needs-official-url" },
    ]);
    expect(result).toEqual({ uniqueUrls: [], noOfficialPageIds: ["steps[0].source", "scamScripts[0].source"] });
  });

  it("marks non-http(s) and malformed urls as not fetchable", () => {
    const result = dedupeSources([
      { id: "a", url: "ftp://files.gov.in/x" },
      { id: "b", url: "not a url" },
      { id: "c", url: "https://ok.gov.in/" },
    ]);
    expect(result.uniqueUrls.map((u) => [u.url, u.fetchable])).toEqual([
      ["ftp://files.gov.in/x", false],
      ["not a url", false],
      ["https://ok.gov.in/", true],
    ]);
  });

  it("returns empty results for no sources", () => {
    expect(dedupeSources([])).toEqual({ uniqueUrls: [], noOfficialPageIds: [] });
  });
});

describe("isFetchableUrl", () => {
  it.each([
    ["https://www.npci.org.in/product/myupi.html", true],
    ["http://example.gov.in/", true],
    ["javascript:alert(1)", false],
    ["https://", false],
    ["https://exa mple.gov.in/", false],
    ["", false],
  ])("%s -> %s", (url, expected) => {
    expect(isFetchableUrl(url)).toBe(expected);
  });
});
