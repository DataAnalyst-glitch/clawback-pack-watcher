import { existsSync, readFileSync } from "node:fs";
import fc from "fast-check";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { modeFrom, scrollToId, sdkEnabled } from "../src/board/crewSdk";
import { parseReport } from "../src/board/reportParser";
import type { BoardData, HistoryData } from "../src/board/types";
import {
  BAR_SCALE_DAYS,
  BOARD_CSS,
  BoardView,
  CREW_STRIP,
  DARK_PAGE_COLOURS,
  DARK_STATUS_COLOURS,
  ERROR_HEADING,
  GITHUB_BASE,
  HERO_SUBTITLE,
  MAX_CONTENT_WIDTH,
  NO_HISTORY_MESSAGE,
  NO_REPORT_MESSAGE,
  OLDER_REPORT_TITLE,
  PAGE_COLOURS,
  needDomId,
  rowDomId,
  stripHref,
  REPORT_PATH,
  STATUS_COLOURS,
  barPercent,
  draftRedirectFix,
  isLinkable,
  lanternState,
  nonOkCount,
  statusStyle,
} from "../src/board/boardView";

// The host's SDK, faked. The state is read at call time, so each test can pick the host it pretends to run on.
const host = vi.hoisted(() => ({
  level: undefined as number | undefined,
  mode: undefined as string | undefined,
  badgeHook: false,
  ui: true,
  badge: [] as number[],
}));
vi.mock("@kirocrew/app-sdk", () => ({
  useAppApi: () => ({ get: async () => ({ state: "no-report" }) }),
  get APP_SDK_LEVEL() {
    return host.level;
  },
  get useTheme() {
    return host.mode === undefined ? undefined : () => ({ mode: host.mode });
  },
  get useNavBadge() {
    return host.badgeHook ? () => (count: number) => void host.badge.push(count) : undefined;
  },
}));
vi.mock("@kirocrew/app-sdk/ui", async () => {
  const { createElement: h } = await import("react");
  type P = { label?: string; value?: string; accent?: boolean; title?: string; subtitle?: string; children?: unknown };
  return {
    get StatCard() {
      return host.ui ? (p: P) => h("div", { "data-stat": p.label, "data-accent": String(p.accent === true) }, `${p.label}: ${p.value}`) : undefined;
    },
    get Badge() {
      return host.ui ? (p: P) => h("span", { "data-badge": "" }, p.children as never) : undefined;
    },
    get EmptyState() {
      return host.ui ? (p: P) => h("div", { "data-empty": p.title }, p.subtitle) : undefined;
    },
  };
});
// Effects do not run in a server render. This runs them at once, so the sidebar badge call can be seen.
vi.mock("react", async (original) => {
  const actual = await original<typeof import("react")>();
  return {
    ...actual,
    useEffect: (effect: () => void) => {
      effect();
    },
  };
});
beforeEach(() => {
  host.level = undefined;
  host.mode = undefined;
  host.badgeHook = false;
  host.ui = true;
  host.badge = [];
});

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

function html(data: BoardData | null, loadError?: string, history?: HistoryData | null, historyError?: string): string {
  return renderToStaticMarkup(<BoardView data={data} loadError={loadError} history={history} historyError={historyError} />);
}

/** Every href value in some markup, as written. */
/** An href the page may contain: the report, the GitHub strip, an in-page anchor, or a URL from the sample report. */
function isAllowedHref(href: string): boolean {
  if (href === REPORT_PATH || href.startsWith("#") || href.startsWith(GITHUB_BASE + "/")) return true;
  const data = sampleData();
  if (data.links.status !== "ok" || !("rows" in data.links)) return false;
  const known = data.links.rows.flatMap((row) => [row.url, draftRedirectFix(row).newUrl ?? ""]);
  return known.includes(href);
}

function hrefs(markup: string): string[] {
  return [...markup.matchAll(/href="([^"]*)"/g)].map((m) => (m[1] as string).replace(/&amp;/g, "&"));
}

const HISTORY: HistoryData = {
  state: "ok",
  reports: [
    { fileName: "2026-11-28-pack-watch.md", runDate: "2026-11-28", state: "ok", staleCount: 0, counts: { OK: 3, REDIRECT: 1, BROKEN: 0, UNREACHABLE: 1 } },
    { fileName: "2026-11-21-pack-watch.md", runDate: "2026-11-21", state: "ok", staleCount: 2, counts: null },
    { fileName: "2026-11-14-pack-watch.md", runDate: "2026-11-14", state: "unreadable", staleCount: null, counts: null, note: "report file too large" },
  ],
};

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
    for (const [label, pair] of Object.entries(DARK_STATUS_COLOURS)) {
      expect({ label, ratio: contrast(pair.color, pair.background) >= 4.5 }).toEqual({ label, ratio: true });
    }
    expect(Object.keys(DARK_STATUS_COLOURS).sort()).toEqual(Object.keys(STATUS_COLOURS).sort());
    expect(contrast(PAGE_COLOURS.color, PAGE_COLOURS.background)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(DARK_PAGE_COLOURS.color, DARK_PAGE_COLOURS.background)).toBeGreaterThanOrEqual(4.5);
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
    expect(markup).toContain("Last run 2026-11-28");
    expect(markup).toContain("Generated: 2026-11-27T21:50:18.722Z");
    expect(markup).toContain(`<a href="${REPORT_PATH}">2026-11-28-pack-watch.md</a>`);
    expect(REPORT_PATH).toBe("/apps/clawback-pack-watcher/api/board/report");
    expect(markup).toContain("0 of 10 sources are STALE");
    expect(markup).toContain("3 OK, 1 REDIRECT, 0 BROKEN, 1 UNREACHABLE,");
    expect(markup).toContain("10 no official page");
    expect(markup.indexOf("0 of 10 sources are STALE")).toBeLessThan(markup.indexOf("<table>"));
    expect(markup.indexOf("Needs a look")).toBeLessThan(markup.indexOf("<table>"));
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
    // The Location value is a table cell of text. Only the drafted new URL is a link, and it is absolute.
    expect(markup).toContain("<td>/PressReleasePage.aspx?PRID=2226441&amp;reg=48&amp;lang=2</td>");
    expect(markup).not.toContain("href=\"/PressReleasePage");
    expect(hrefs(markup).filter((h) => !isAllowedHref(h))).toEqual([]);
  });

  it("has no form, button, script, frame or external resource", () => {
    for (const data of [sampleData(), { state: "no-report" } as BoardData]) {
      const markup = html(data);
      for (const tag of ["<form", "<button", "<input", "<script", "<iframe", "<img", "<link", "<image", "<use", "<foreignObject"]) {
        expect(markup).not.toContain(tag);
      }
      expect(markup).not.toMatch(/src="https?:/);
      expect(hrefs(markup).filter((h) => !isAllowedHref(h))).toEqual([]);
      expect(markup).not.toMatch(/url\(|@import|xlink:href/);
    }
  });
});

describe("lanterns, cards and summary lines", () => {
  const SAMPLE_URLS = (): { url: string; result: string }[] => {
    const links = sampleData().links;
    if (links.status !== "ok" || !("rows" in links)) throw new Error("expected ok");
    return links.rows;
  };

  it("maps results to lantern states", () => {
    expect(lanternState("OK")).toBe("lit");
    expect(lanternState("REDIRECT")).toBe("flicker");
    expect(lanternState("UNREACHABLE")).toBe("out");
    expect(lanternState("BROKEN")).toBe("out");
    expect(lanternState("NOT FETCHED")).toBeUndefined();
  });

  it("draws one lantern per checked link with a visible label and an aria-label", () => {
    const markup = html(sampleData());
    const rows = SAMPLE_URLS();
    expect((markup.match(/data-lantern="lit"/g) ?? []).length).toBe(3);
    expect((markup.match(/data-lantern="flicker"/g) ?? []).length).toBe(1);
    expect((markup.match(/data-lantern="out"/g) ?? []).length).toBe(1);
    expect((markup.match(/<li class="lantern /g) ?? []).length).toBe(rows.filter((r) => lanternState(r.result)).length);
    expect((markup.match(/role="img" aria-label="/g) ?? []).length).toBe(5);
    expect(markup).toContain(">UNREACHABLE</div>");
    expect(markup).toContain(">REDIRECT</div>");
    expect(markup).toMatch(/aria-label="OK, lantern lit: [^"]+"/);
    expect(markup).toMatch(/aria-label="UNREACHABLE, lantern out: [^"]+"/);
    expect(markup).toMatch(/aria-label="REDIRECT, lantern flickering: [^"]+"/);
    expect(markup.indexOf("lanterns")).toBeLessThan(markup.indexOf("class=\"cards\""));
  });

  it("shows the four summary cards", () => {
    const markup = html(sampleData());
    expect(markup).toContain(">10/10</div><div class=\"cap\">sources fresh<");
    expect(markup).toContain(">3</div><div class=\"cap\">links OK<");
    expect(markup).toContain(">1</div><div class=\"cap\">redirect<");
    expect(markup).toContain(">1</div><div class=\"cap\">unreachable<");
  });

  it("draws one Needs a look card per non-OK link, with the URL as text", () => {
    const markup = html(sampleData());
    const bad = SAMPLE_URLS().filter((r) => r.result !== "OK");
    expect(bad.length).toBe(2);
    expect((markup.match(/<article [^>]*class="nl-card/g) ?? []).length).toBe(2);
    const section = /<h2>Needs a look<\/h2>([\s\S]*?)<\/section>/.exec(markup)?.[1] ?? "";
    for (const row of bad) expect(section).toContain(`>${row.url.replace(/&/g, "&amp;")}</a></p>`);
    for (const row of SAMPLE_URLS().filter((r) => r.result === "OK")) expect(section).not.toContain(row.url);
  });

  it("gives the REDIRECT card a drafted fix and the UNREACHABLE card a check-by-hand note", () => {
    const markup = html(sampleData());
    const redirect = /<article [^>]*class="nl-card nl-flicker"[\s\S]*?<\/article>/.exec(markup)?.[0] ?? "";
    const out = /<article [^>]*class="nl-card nl-out"[\s\S]*?<\/article>/.exec(markup)?.[0] ?? "";
    expect(redirect).toContain("Drafted fix");
    expect(hrefs(redirect)).toEqual([
      "https://www.pib.gov.in/PressReleasePage.aspx?PRID=2226441",
      "https://www.pib.gov.in/PressReleasePage.aspx?PRID=2226441",
      "https://www.pib.gov.in/PressReleasePage.aspx?PRID=2226441&reg=48&lang=2",
    ]);
    expect(redirect).toContain("</a></code> → <code><a ");
    expect(redirect).toContain("Used by: steps[2].source, steps[5].source, contacts[0].source, contacts[1].source");
    expect(redirect).toContain("Owner decides · this board never edits the pack");
    expect(redirect).toContain('<pre class="snippet"');
    expect(redirect).not.toContain("Check by hand");
    expect(out).toContain("Check by hand, keep the old link until confirmed");
    expect(out).not.toContain("Drafted fix");
    expect(markup.match(/Owner decides/g)).toHaveLength(1);
  });

  it("drafts a fix from origin plus Location, and a snippet that parses", () => {
    const base = { url: "https://a.example/old?x=1", httpStatus: "301", result: "REDIRECT", usedBy: ["steps[0].source", "contacts[1].source"] };
    const rel = draftRedirectFix({ ...base, locationDisplay: "/new/path?y=2" });
    expect(rel.newUrl).toBe("https://a.example/new/path?y=2");
    expect(JSON.parse(rel.snippet!)).toEqual({
      replace: { from: "https://a.example/old?x=1", to: "https://a.example/new/path?y=2" },
      fields: ["steps[0].source", "contacts[1].source"],
    });
    expect(draftRedirectFix({ ...base, locationDisplay: "`https://b.example/z`" }).newUrl).toBe("https://b.example/z");
    expect(draftRedirectFix({ ...base, locationDisplay: "//c.example/q" }).newUrl).toBe("https://c.example/q");
    for (const bad of ["(no Location header)", "(empty Location header)", "relative/path", "/x ... (truncated, 300 characters)", null, "-"]) {
      const fix = draftRedirectFix({ ...base, locationDisplay: bad });
      expect({ bad, url: fix.newUrl, snippet: fix.snippet }).toEqual({ bad, url: undefined, snippet: undefined });
    }
  });

  it("puts the hero first, with title, subtitle, one string and a max content width", () => {
    const markup = html(sampleData());
    expect(markup.indexOf('<header class="hero"')).toBeLessThan(markup.indexOf('class="cards"'));
    expect(markup).toContain("<h1>Freshness board</h1>");
    expect(markup).toContain(HERO_SUBTITLE);
    expect(HERO_SUBTITLE).toBe("Pack Watcher · India pack · read-only");
    expect((markup.match(/<ul class="lanterns"/g) ?? []).length).toBe(1);
    expect(markup.indexOf('<ul class="lanterns"')).toBeGreaterThan(markup.indexOf('<header class="hero"'));
    expect(markup.indexOf('<ul class="lanterns"')).toBeLessThan(markup.indexOf("</header>"));
    expect(MAX_CONTENT_WIDTH).toBe(1100);
    expect(BOARD_CSS).toContain("max-width:1100px;margin:0 auto");
  });

  it("colours the summary cards green, green, amber, red and gives each an icon", () => {
    const markup = html(sampleData());
    const cards = [...markup.matchAll(/<div class="card c-(\w+)"><svg class="ico"/g)].map((m) => m[1]);
    expect(cards).toEqual(["green", "green", "amber", "red"]);
  });

  it("shows No official page as a chip grid", () => {
    const markup = html(sampleData());
    expect((markup.match(/<li class="chip">/g) ?? []).length).toBe(10);
    expect(markup).toContain('<ul class="chips">');
  });
  it("says nothing needs a look when every link is OK", () => {
    const data = sampleData();
    if (data.links.status !== "ok" || !("rows" in data.links)) throw new Error("expected ok");
    data.links.rows = data.links.rows.map((r) => ({ ...r, result: "OK" }));
    expect(html(data)).toContain("Needs a look: nothing");
  });

  it("shows the last run, the next run from the cron, and read-only", () => {
    const markup = html(sampleData());
    expect(markup).toContain("Last run 2026-11-28 · next run Mon 09:00 IST (from app.json cron) · read-only");
    const app = JSON.parse(readFileSync(new URL("../app.json", import.meta.url), "utf8")) as { crons: { cron_expr: string }[] };
    expect(app.crons[0]!.cron_expr).toBe("0 9 * * 1");
  });

  it("draws a days-old bar for each source with a number", () => {
    const markup = html(sampleData());
    expect((markup.match(/class="bar"/g) ?? []).length).toBe(10);
    expect(barPercent(0)).toBe(0);
    expect(barPercent(BAR_SCALE_DAYS / 2)).toBe(50);
    expect(barPercent(500)).toBe(100);
    expect(barPercent(Number.NaN)).toBe(0);
  });

  it("falls back to n/a cards when a section failed", () => {
    const data = sampleData();
    data.freshness = { status: "failed: x", message: "m" };
    data.links = { status: "skipped: y", message: "m" };
    const markup = html(data);
    expect(markup).toContain(">n/a</div><div class=\"cap\">sources fresh<");
    expect(markup).not.toContain("data-lantern");
    expect(markup).toContain("link results are not available");
  });
});

describe("run history and the Kiro Crew strip", () => {
  it("shows the history as a timeline under the summary cards, newest first", () => {
    const markup = html(sampleData(), undefined, HISTORY);
    expect(markup.indexOf('class="cards"')).toBeLessThan(markup.indexOf('class="timeline"'));
    expect(markup.indexOf('class="timeline"')).toBeLessThan(markup.indexOf("<h2>Needs a look</h2>"));
    expect((markup.match(/<li class="tl-item/g) ?? []).length).toBe(3);
    expect(markup.indexOf("2026-11-28</span>")).toBeLessThan(markup.indexOf("2026-11-21</span>"));
    expect(markup).toContain("<span>0 stale</span><span>OK 3</span><span>REDIRECT 1</span><span>BROKEN 0</span><span>UNREACHABLE 1</span>");
    expect(markup).toContain("<span>2 stale</span><span>links n/a</span>");
    expect(markup).toContain("Could not be read: report file too large");
    // Only the latest report is served, so only it opens. Older entries say why they do not.
    expect(markup).toContain(`<a class="tl-file" href="${REPORT_PATH}" target="_blank" rel="noopener noreferrer">2026-11-28-pack-watch.md</a>`);
    expect((markup.match(/<span class="tl-file" title="/g) ?? []).length).toBe(2);
    expect(markup).toContain(escapeText(OLDER_REPORT_TITLE));
  });

  it("shows an empty state, a loading state and an error state", () => {
    expect(html(sampleData(), undefined, { state: "ok", reports: [] })).toContain(escapeText(NO_HISTORY_MESSAGE));
    expect(html(sampleData(), undefined, null)).toContain("Loading run history");
    expect(html(sampleData(), undefined, undefined, "boom")).toContain("Run history could not be loaded: boom");
    expect(html(sampleData(), undefined, { state: "error", message: "EACCES" })).toContain("Run history could not be loaded: EACCES");
    expect(html({ state: "no-report" }, undefined, { state: "ok", reports: [] })).toContain(escapeText(NO_HISTORY_MESSAGE));
  });

  it("escapes history text", () => {
    const entry = { fileName: PAYLOAD, runDate: PAYLOAD, state: "unreadable" as const, staleCount: null, counts: null, note: PAYLOAD };
    const markup = html(sampleData(), undefined, { state: "ok", reports: [entry] });
    expect(markup).toContain(escapeText(PAYLOAD));
    expect(markup).not.toContain("<script");
  });

  it("shows the strip with six links to files in the project repository", () => {
    for (const data of [sampleData(), { state: "no-report" } as BoardData, null]) {
      const markup = html(data);
      expect(markup).toContain("<footer");
      expect(markup).toContain("Built on Kiro Crew");
      const strip = /<footer[\s\S]*<\/footer>/.exec(markup)?.[0] ?? "";
      expect(hrefs(strip)).toEqual([
        `${GITHUB_BASE}/blob/main/agents/pack-watcher-agent.json`,
        `${GITHUB_BASE}/blob/main/skills/pack-watcher-run/SKILL.md`,
        `${GITHUB_BASE}/blob/main/app.json`,
        `${GITHUB_BASE}/blob/main/src/board/boardServer.ts`,
        `${GITHUB_BASE}/blob/main/src/board/BoardPage.tsx`,
        `${GITHUB_BASE}/tree/main/.kiro/specs/freshness-board`,
      ]);
    }
    expect(CREW_STRIP.map((i) => i.label)).toEqual(["agent", "skill", "cron", "backend", "this page", "spec"]);
    expect(stripHref(CREW_STRIP[0]!)).toBe(`${GITHUB_BASE}/blob/main/agents/pack-watcher-agent.json`);
    const markup = html(sampleData());
    expect(markup).toContain(">agent · pack-watcher-agent</a>");
    expect(markup).toContain(">cron · Mon 09:00 IST</a>");
    expect(markup).toContain(">spec · freshness-board</a>");
    expect((/<footer[\s\S]*<\/footer>/.exec(markup)?.[0].match(/rel="noopener noreferrer"/g) ?? []).length).toBe(6);
  });

  it("points every strip item at a file that exists", () => {
    for (const item of CREW_STRIP) {
      expect({ path: item.path, exists: existsSync(new URL(`../${item.path}`, import.meta.url)) }).toEqual({ path: item.path, exists: true });
    }
  });

  it("styles the timeline and strip for light and dark, without external resources", () => {
    expect(BOARD_CSS).toContain(".fb .timeline");
    expect(BOARD_CSS).toContain(".fb .built");
    expect(BOARD_CSS).not.toMatch(/url\(|@import|https?:/);
  });
});
describe("Crew SDK", () => {
  const dark = (): string => html(sampleData());

  it("falls back to the page's own rendering when the host has no APP_SDK_LEVEL", () => {
    host.mode = "dark";
    host.badgeHook = true;
    expect(sdkEnabled()).toBe(false);
    const markup = dark();
    expect(markup).toContain('data-theme="auto"');
    expect(markup).not.toContain("data-sdk");
    expect(markup).not.toContain("data-badge");
    expect(markup).toContain('<div class="num">10/10</div><div class="cap">sources fresh</div>');
    expect(host.badge).toEqual([]);
  });

  it("ignores a host below the minimum level", () => {
    host.level = 0;
    host.mode = "dark";
    host.badgeHook = true;
    expect(sdkEnabled()).toBe(false);
    expect(dark()).toContain('data-theme="auto"');
    expect(host.badge).toEqual([]);
  });

  it("follows Crew's mode with useTheme", () => {
    host.level = 1;
    for (const [mode, expected] of [["dark", "dark"], ["light", "light"], ["system", "auto"], [undefined, "auto"]] as const) {
      host.mode = mode;
      expect(dark()).toContain(`data-theme="${expected}"`);
    }
    expect(modeFrom({ mode: "dark" })).toBe("dark");
    expect(modeFrom(null)).toBe("auto");
    expect(modeFrom({ mode: 3 })).toBe("auto");
  });

  it("scopes the dark colours to the Crew mode, and to the browser only in auto mode", () => {
    expect(BOARD_CSS).toContain(".fb[data-theme=dark]{");
    expect(BOARD_CSS).toContain("@media (prefers-color-scheme: dark){.fb[data-theme=auto]{");
    expect(BOARD_CSS).not.toContain("@media (prefers-color-scheme: dark){.fb{");
  });

  it("sets the sidebar badge to the number of non-OK links", () => {
    host.level = 1;
    host.badgeHook = true;
    html(sampleData());
    expect(host.badge).toEqual([2]);
    html(null);
    html({ state: "no-report" });
    expect(host.badge).toEqual([2, 0, 0]);
    const data = sampleData();
    data.links = { status: "failed: x", message: "m" };
    expect(nonOkCount(data)).toBe(0);
    expect(nonOkCount(sampleData())).toBe(2);
    expect(nonOkCount(null)).toBe(0);
  });

  it("does not call useNavBadge when the host lacks it", () => {
    host.level = 1;
    host.badgeHook = false;
    expect(() => html(sampleData())).not.toThrow();
    expect(host.badge).toEqual([]);
  });

  it("uses the host's StatCard, Badge and EmptyState when they exist", () => {
    host.level = 1;
    const markup = html(sampleData(), undefined, HISTORY);
    expect([...markup.matchAll(/data-stat="([^"]+)" data-accent="(\w+)"/g)].map((m) => [m[1], m[2]])).toEqual([
      ["sources fresh", "false"],
      ["links OK", "false"],
      ["redirect", "true"],
      ["unreachable", "true"],
    ]);
    expect(markup).toContain("10/10");
    expect((markup.match(/data-sdk="StatCard"/g) ?? []).length).toBe(4);
    expect((markup.match(/<span data-badge="">/g) ?? []).length).toBe(5 + 2);
    expect(html(sampleData(), undefined, { state: "ok", reports: [] })).toContain('data-empty="No runs yet"');
    const allOk = sampleData();
    if (allOk.links.status !== "ok" || !("rows" in allOk.links)) throw new Error("expected ok");
    allOk.links.rows = allOk.links.rows.map((r) => ({ ...r, result: "OK" }));
    expect(html(allOk)).toContain('data-empty="Nothing needs a look"');
  });

  it("keeps the fallback for any component the host does not export", () => {
    host.level = 1;
    host.ui = false;
    const markup = html(sampleData(), undefined, { state: "ok", reports: [] });
    expect(markup).not.toContain("data-sdk");
    expect(markup).toContain('<div class="num">10/10</div>');
    expect(markup).toContain(escapeText(NO_HISTORY_MESSAGE));
  });

  it("leaves both SDK modules external and reads them through namespace imports", () => {
    const view = readFileSync(new URL("../src/board/crewSdk.ts", import.meta.url), "utf8");
    expect(view).toContain('import * as sdk from "@kirocrew/app-sdk";');
    expect(view).toContain('import * as sdkUi from "@kirocrew/app-sdk/ui";');
    for (const { name, text } of ["BoardPage.tsx", "boardView.tsx", "crewSdk.ts"].map((n) => ({ name: n, text: readFileSync(new URL(`../src/board/${n}`, import.meta.url), "utf8") }))) {
      const named = /import\s*\{[^}]*\b(useTheme|useNavBadge|APP_SDK_LEVEL|StatCard|Badge|EmptyState)\b[^}]*\}\s*from\s*["']@kirocrew/.test(text);
      expect({ name, named }).toEqual({ name, named: false });
    }
    const build = readFileSync(new URL("../scripts/build.ts", import.meta.url), "utf8");
    expect(build).toContain('"@kirocrew/app-sdk/ui"');
  });
});

describe("clickable URLs", () => {
  it("links only http and https URLs", () => {
    for (const ok of ["https://a.example/x?y=1", "http://a.example", "HTTPS://A.EXAMPLE/"]) expect(isLinkable(ok)).toBe(true);
    for (const bad of ["javascript:alert(1)", "data:text/html,x", "ftp://a.example", "//a.example", "/relative", "https://", "https:// x", "", "see https://a.example"]) {
      expect({ bad, linkable: isLinkable(bad) }).toEqual({ bad, linkable: false });
    }
  });

  it("opens every URL in a new tab: lantern label, Needs a look card, table, drafted fix", () => {
    const markup = html(sampleData());
    const anchors = [...markup.matchAll(/<a ([^>]*)>/g)].map((m) => m[1] as string).filter((a) => /href="https?:/.test(a) && !a.includes(GITHUB_BASE));
    // 5 lantern labels + 2 cards + 2 drafted-fix URLs + 5 table cells
    expect(anchors).toHaveLength(14);
    for (const a of anchors) expect(a).toMatch(/target="_blank" rel="noopener noreferrer"/);
    expect(markup).toMatch(/<a class="host" href="https:\/\/telemanas\.mohfw\.gov\.in\/home" target="_blank" rel="noopener noreferrer">telemanas\.mohfw\.gov\.in<\/a>/);
    const table = /<h2>Links<\/h2>[\s\S]*<\/table>/.exec(markup)?.[0] ?? "";
    expect(hrefs(table).filter((h) => h.startsWith("https://"))).toHaveLength(5);
  });

  it("never links a URL that is not http or https, and escapes it", () => {
    const data = sampleData();
    if (data.links.status !== "ok" || !("rows" in data.links)) throw new Error("expected ok");
    data.links.rows = [
      { url: "javascript:alert(1)", httpStatus: "none", result: "UNREACHABLE", locationDisplay: null, usedBy: [] },
      { url: "javascript:alert(2)", httpStatus: "302", result: "REDIRECT", locationDisplay: "/x", usedBy: ["a"] },
      { url: PAYLOAD, httpStatus: "200", result: "OK", locationDisplay: null, usedBy: [] },
    ];
    const markup = html(data);
    expect(markup).not.toMatch(/href="javascript/i);
    expect(markup).not.toContain("<script");
    expect(markup).toContain("javascript:alert(1)");
    expect(hrefs(markup).filter((h) => /^https?:/.test(h) && !h.startsWith(GITHUB_BASE))).toEqual([]);
  });

  it("points each lantern at its card or row, and that element exists", () => {
    const markup = html(sampleData());
    const targets = [...markup.matchAll(/<a class="lan-go" href="#([^"]+)"/g)].map((m) => m[1] as string);
    expect(targets).toEqual([needDomId(0), rowDomId(1), rowDomId(2), rowDomId(3), needDomId(4)]);
    for (const id of targets) expect(markup).toContain(`id="${id}"`);
    expect(markup).toContain(`<article id="${needDomId(0)}" tabindex="-1"`);
    expect(markup).toContain(`<tr id="${rowDomId(1)}" tabindex="-1">`);
  });

  it("scrolls smoothly, or at once when the viewer prefers reduced motion, and reports a missing target", () => {
    const calls: unknown[] = [];
    const element = { scrollIntoView: (o: unknown) => calls.push(o), focus: (o: unknown) => calls.push(["focus", o]) };
    const g = globalThis as Record<string, unknown>;
    const saved = { document: g.document, matchMedia: g.matchMedia };
    try {
      g.document = { getElementById: (id: string) => (id === "pw-need-0" ? element : null) };
      g.matchMedia = () => ({ matches: false });
      expect(scrollToId("pw-need-0")).toBe(true);
      expect(calls[0]).toEqual({ behavior: "smooth", block: "center" });
      expect(calls[1]).toEqual(["focus", { preventScroll: true }]);
      g.matchMedia = () => ({ matches: true });
      expect(scrollToId("pw-need-0")).toBe(true);
      expect(calls[2]).toEqual({ behavior: "auto", block: "center" });
      expect(scrollToId("nope")).toBe(false);
      g.document = undefined;
      expect(scrollToId("pw-need-0")).toBe(false);
    } finally {
      g.document = saved.document;
      g.matchMedia = saved.matchMedia;
    }
  });

  it("opens only the latest history entry, through the existing report endpoint", () => {
    const markup = html(sampleData(), undefined, HISTORY);
    const entries = [...markup.matchAll(/<li class="tl-item[^>]*>[\s\S]*?<\/li>/g)].map((m) => m[0]);
    expect(entries).toHaveLength(3);
    expect(hrefs(entries[0]!)).toEqual([REPORT_PATH]);
    expect(hrefs(entries[1]!)).toEqual([]);
    expect(hrefs(entries[2]!)).toEqual([]);
    expect(html({ state: "no-report" }, undefined, HISTORY)).not.toContain(`href="${REPORT_PATH}"`);
  });
});
describe("theme and motion", () => {
  it("has light and dark colours and animates only when motion is allowed", () => {
    expect(BOARD_CSS).toContain("prefers-color-scheme: dark");
    expect(BOARD_CSS).toContain("prefers-reduced-motion: no-preference");
    const outside = BOARD_CSS.replace(/@media \(prefers-reduced-motion: no-preference\)\{.*\}\}/, "");
    expect(outside).not.toMatch(/animation:/);
    expect(BOARD_CSS).not.toMatch(/url\(|@import|https?:/);
  });

  it("puts the CSS in the markup without escaping damage", () => {
    const markup = html(sampleData());
    expect(markup).toContain("<style>");
    const css = /<style>([\s\S]*?)<\/style>/.exec(markup)?.[1] ?? "";
    expect(css).toBe(BOARD_CSS);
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

  it("makes exactly two requests, both GET: the board and its history", () => {
    const page = files.find((f) => f.name === "BoardPage.tsx")!.text;
    expect(page.match(/\.get\s*[<(]/g)).toHaveLength(2);
    expect(page).toContain('BOARD_API_PATH = "/apps/clawback-pack-watcher/api/board"');
    expect(page).toContain('HISTORY_API_PATH = "/apps/clawback-pack-watcher/api/board/history"');
  });

  it("names no other host than the GitHub project link", () => {
    for (const { name, text } of files) {
      const stray = (text.match(/https?:\/\/[^\s"`'<>)]*/g) ?? []).filter((u) => !u.startsWith("https://github.com/DataAnalyst-glitch/clawback-pack-watcher"));
      expect({ name, stray }).toEqual({ name, stray: [] });
    }
    expect(GITHUB_BASE).toBe("https://github.com/DataAnalyst-glitch/clawback-pack-watcher");
  });
});

describe("drafted fix text", () => {
  it("escapes hostile text in a drafted fix", () => {
    const data = sampleData();
    if (data.links.status !== "ok" || !("rows" in data.links)) throw new Error("expected ok");
    data.links.rows = [
      { url: "https://h.example/a", httpStatus: "302", result: "REDIRECT", locationDisplay: `/p<script>alert("x")</script>`, usedBy: [PAYLOAD] },
      { url: PAYLOAD, httpStatus: "none", result: "UNREACHABLE", locationDisplay: null, usedBy: [] },
    ];
    const markup = html(data);
    expect(markup).not.toContain("<script");
    expect(markup).toContain(escapeText(PAYLOAD));
  });
});

describe("BoardPage module", () => {
  it("exports both a default component and mount", async () => {
    const mod = await import("../src/board/BoardPage");
    expect(typeof mod.default).toBe("function");
    expect(typeof mod.mount).toBe("function");
  });
});
