import { readFileSync } from "node:fs";
import fc from "fast-check";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { parseReport } from "../src/board/reportParser";
import type { BoardData } from "../src/board/types";
import {
  BoardView,
  ERROR_HEADING,
  NO_REPORT_MESSAGE,
  PAGE_COLOURS,
  REPORT_PATH,
  STATUS_COLOURS,
  statusStyle,
} from "../src/board/boardView";

vi.mock("@kirocrew/app-sdk", () => ({ useAppApi: () => ({ get: async () => ({ state: "no-report" }) }) }));

const sample = readFileSync(new URL("../reports/2026-11-28-pack-watch.md", import.meta.url), "utf8");

function sampleData(): Extract<BoardData, { state: "ok" }> {
  const parsed = parseReport(sample);
  if (parsed.kind !== "ok") throw new Error("sample did not parse");
  return {
    state: "ok",
    fileName: "2026-11-28-pack-watch.md",
    runDate: parsed.runDate,
    generatedAt: parsed.generatedAt,
    freshness: parsed.freshness,
    links: parsed.links,
  };
}

function html(data: BoardData | null, loadError?: string): string {
  return renderToStaticMarkup(<BoardView data={data} loadError={loadError} />);
}

/** WCAG 2.x relative luminance and contrast ratio. */
function luminance(hex: string): number {
  const channels = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const [r, g, b] = channels.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

describe("status labels and colours", () => {
  const expected: Record<string, string> = {
    fresh: "green",
    OK: "green",
    STALE: "red",
    BROKEN: "red",
    UNREACHABLE: "red",
    REDIRECT: "amber",
    "NOT FETCHED": "neutral",
  };
  const COLOUR_OF: Record<string, string> = {
    "#dcfce7": "green",
    "#fee2e2": "red",
    "#fef3c7": "amber",
    "#e5e7eb": "neutral",
  };

  it.each(Object.entries(expected))("%s is %s and keeps its text label", (label, colour) => {
    const style = statusStyle(label);
    expect(style.label).toBe(label);
    expect(COLOUR_OF[style.background]).toBe(colour);
  });

  it("every colour pair has a contrast ratio of at least 4.5:1", () => {
    for (const [label, pair] of Object.entries(STATUS_COLOURS)) {
      expect({ label, ratio: contrast(pair.color, pair.background) >= 4.5 }).toEqual({ label, ratio: true });
    }
    expect(contrast(PAGE_COLOURS.color, PAGE_COLOURS.background)).toBeGreaterThanOrEqual(4.5);
  });

  it("shows the label as text on every row of the sample", () => {
    const markup = html(sampleData());
    expect((markup.match(/data-status="fresh"/g) ?? []).length).toBe(10);
    expect((markup.match(/data-status="OK"/g) ?? []).length).toBe(3);
    expect((markup.match(/data-status="REDIRECT"/g) ?? []).length).toBe(1);
    expect((markup.match(/data-status="UNREACHABLE"/g) ?? []).length).toBe(1);
    expect(markup).toContain(">fresh</span>");
    expect(markup).toContain(">REDIRECT</span>");
  });

  it("copies the label of a STALE row", () => {
    const data = sampleData();
    if (data.freshness.status !== "ok" || !("rows" in data.freshness)) throw new Error("expected ok");
    data.freshness.rows[0] = { ...data.freshness.rows[0]!, status: "STALE" };
    expect(html(data)).toContain(">STALE</span>");
  });
});

describe("states", () => {
  it("shows run date, generation time, summary, counts and a link to the report route", () => {
    const markup = html(sampleData());
    expect(markup).toContain("Run date: 2026-11-28");
    expect(markup).toContain("Generated: 2026-11-27T21:50:18.722Z");
    expect(markup).toContain(`<a href="${REPORT_PATH}">2026-11-28-pack-watch.md</a>`);
    expect(REPORT_PATH).toBe("/apps/clawback-pack-watcher/api/board/report");
    expect(markup).toContain("0 of 10 sources are STALE");
    expect(markup).toContain("3 OK, 1 REDIRECT, 0 BROKEN, 1 UNREACHABLE,");
    expect(markup).toContain("10 no official page");
    expect(markup.indexOf("0 of 10 sources are STALE")).toBeLessThan(markup.indexOf("<table>"));
  });

  it("shows the no-report message", () => {
    expect(html({ state: "no-report" })).toContain(
      "No report yet. The first run is Monday 09:00, this computer&#x27;s local time.",
    );
    expect(NO_REPORT_MESSAGE).toBe("No report yet. The first run is Monday 09:00, this computer's local time.");
  });

  it("shows the error heading with the file name and the message", () => {
    const markup = html({ state: "error", fileName: "2026-11-28-pack-watch.md", message: "report file too large" });
    expect(markup).toContain(ERROR_HEADING);
    expect(markup).toContain("File: 2026-11-28-pack-watch.md");
    expect(markup).toContain("report file too large");
    expect(html({ state: "error", message: "oops" })).not.toContain("File:");
  });

  it("shows a failed section's status and message next to an ok section", () => {
    const data = sampleData();
    data.freshness = { status: "failed: tool error", message: "check_deadlines returned an error." };
    const markup = html(data);
    expect(markup).toContain("failed: tool error");
    expect(markup).toContain("check_deadlines returned an error.");
    expect(markup).not.toContain("sources are STALE");
    expect(markup).toContain("3 OK, 1 REDIRECT");
    expect(markup).toContain('data-status="UNREACHABLE"');

    const other = sampleData();
    other.links = { status: "skipped: checkout path not configured", message: "The Link_Check was skipped." };
    const second = html(other);
    expect(second).toContain("skipped: checkout path not configured");
    expect(second).toContain("0 of 10 sources are STALE");
  });

  it("shows the Location_Display and HTTP status as plain text, never as a link", () => {
    const markup = html(sampleData());
    expect(markup).toContain("/PressReleasePage.aspx?PRID=2226441&amp;reg=48&amp;lang=2");
    expect(markup).toContain(">302<");
    expect((markup.match(/<a /g) ?? []).length).toBe(1);
    expect(markup).not.toContain("href=\"https://");
    expect(markup).not.toContain("href=\"/PressReleasePage");
  });

  it("has no form, button, script, frame or external resource", () => {
    for (const data of [sampleData(), { state: "no-report" } as BoardData]) {
      const markup = html(data);
      for (const tag of ["<form", "<button", "<input", "<script", "<iframe", "<img", "<link", "<style", "<svg"]) {
        expect(markup).not.toContain(tag);
      }
      expect(markup).not.toMatch(/(?:src|href)="https?:/);
    }
  });
});

const PAYLOAD = `<script>alert("x")</script> 'q' & |`;

/** What React writes for a text child. */
function escapeText(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#x27;");
}

describe("text only", () => {
  it("Property: every Report-derived value is shown as escaped text and creates no element", () => {
    // Feature: freshness-board, Requirement 6.11 and 6.13: Report-derived values are text only
    const arbDecor = fc.tuple(fc.string({ maxLength: 4 }), fc.string({ maxLength: 4 })).map(([a, b]) => `${a}${PAYLOAD}${b}`);
    const arbText = fc.array(arbDecor, { minLength: 24, maxLength: 24 });
    fc.assert(
      fc.property(arbText, (t) => {
        const at = (i: number): string => t[i] as string;
        const okData: BoardData = {
          state: "ok",
          fileName: at(0),
          runDate: at(1),
          generatedAt: at(2),
          freshness: {
            status: "ok",
            asOfDate: at(3),
            country: at(4),
            staleCount: 1,
            totalCount: 1,
            rows: [{ kind: at(5), id: at(6), asOf: at(7), daysOld: 3, status: at(8) }],
          },
          links: {
            status: "ok",
            counts: { OK: 1, REDIRECT: 1, BROKEN: 0, UNREACHABLE: 0, NOT_FETCHED: 0, noOfficialPage: 1 },
            rows: [{ url: at(9), httpStatus: at(10), result: at(11), locationDisplay: at(12), usedBy: [at(13), at(14)] }],
            noOfficialPageIds: [at(15)],
          },
        };
        const failedData: BoardData = {
          state: "ok",
          fileName: at(16),
          runDate: at(17),
          generatedAt: at(18),
          freshness: { status: at(19), message: at(20) },
          links: { status: at(21), message: at(22) },
        };
        const errorData: BoardData = { state: "error", fileName: at(0), reportDirectory: at(23), message: at(1) };

        const checks: [BoardData, string[]][] = [
          [okData, t.slice(0, 16)],
          [failedData, t.slice(16, 23)],
          [errorData, [at(0), at(23), at(1)]],
        ];
        for (const [data, values] of checks) {
          const markup = html(data);
          for (const value of values) expect(markup).toContain(escapeText(value));
          // The raw payload never appears, so no element was created from it.
          expect(markup).not.toContain("<script");
          expect(markup).not.toContain("alert(\"x\")");
        }
        expect(html(null, at(0))).toContain(escapeText(at(0)));
      }),
      { numRuns: 100 },
    );
  });
});

describe("source checks", () => {
  const files = ["BoardPage.tsx", "boardView.tsx"].map((name) => ({
    name,
    text: readFileSync(new URL(`../src/board/${name}`, import.meta.url), "utf8"),
  }));

  it("uses no dangerouslySetInnerHTML, fetch or non-GET call", () => {
    for (const { name, text } of files) {
      expect({ name, hit: /dangerouslySetInnerHTML/.test(text) }).toEqual({ name, hit: false });
      expect({ name, hit: /(?<![.\w])fetch\s*\(/.test(text) }).toEqual({ name, hit: false });
      expect({ name, hit: /\.(post|put|patch|del|delete)\s*[<(]/.test(text) }).toEqual({ name, hit: false });
      expect({ name, hit: /XMLHttpRequest|sendBeacon|WebSocket|EventSource/.test(text) }).toEqual({ name, hit: false });
    }
  });

  it("makes exactly one request, a GET to the board path", () => {
    const page = files.find((f) => f.name === "BoardPage.tsx")!.text;
    expect(page.match(/\.get\s*[<(]/g)).toHaveLength(1);
    expect(page).toContain('BOARD_API_PATH = "/apps/clawback-pack-watcher/api/board"');
  });

  it("loads nothing from another host", () => {
    for (const { name, text } of files) {
      expect({ name, hit: /https?:\/\//.test(text) }).toEqual({ name, hit: false });
    }
  });
});

describe("BoardPage module", () => {
  it("exports both a default component and mount", async () => {
    const mod = await import("../src/board/BoardPage");
    expect(typeof mod.default).toBe("function");
    expect(typeof mod.mount).toBe("function");
  });
});
