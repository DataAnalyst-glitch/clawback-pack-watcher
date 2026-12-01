import fs from "node:fs";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import fc from "fast-check";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, describe, expect, it, vi } from "vitest";
import { BoardView, draftRedirectFix } from "../src/board/boardView";
import { parseReport } from "../src/board/reportParser";
import type { BoardData, BoardFreshnessRow, BoardLinkRow } from "../src/board/types";

vi.mock("@kirocrew/app-sdk", () => ({ useAppApi: () => ({ get: async () => ({ state: "no-report" }) }) }));
vi.mock("@kirocrew/app-sdk/ui", () => ({}));

const RUNS = 1000;
const sample = readFileSync(new URL("../reports/2026-11-28-pack-watch.md", import.meta.url), "utf8");

// ---- generators -----------------------------------------------------------------------------

const HOSTS = ["www.pib.gov.in", "a.example", "telemanas.mohfw.gov.in", "x.y.example:8443", "127.0.0.1"];
const arbPathTail = fc.string({ unit: fc.constantFrom(..."abcXYZ019/._-?=&%#~ "), maxLength: 16 });

const arbOldUrl = fc.oneof(
  fc.tuple(fc.constantFrom("http", "https", "HTTPS"), fc.constantFrom(...HOSTS), arbPathTail).map(([s, h, p]) => `${s}://${h}/${p}`),
  fc.tuple(fc.constantFrom("javascript", "data", "ftp", "file", "blob", "vbscript"), fc.constantFrom(...HOSTS), arbPathTail).map(([s, h, p]) => `${s}://${h}/${p}`),
  fc.constantFrom("javascript:alert(1)", "data:text/html,x", "//a.example/x", "/relative", "", "not a url"),
  fc.string({ maxLength: 24 }),
);

const arbLocation = fc.oneof(
  fc.string({ unit: fc.constantFrom(..."abcXYZ019/._-?=&%#~:"), maxLength: 20 }).map((p) => `/${p}`),
  fc.tuple(fc.constantFrom("http", "https", "HTTP"), fc.constantFrom(...HOSTS), arbPathTail).map(([s, h, p]) => `${s}://${h}/${p}`),
  fc.tuple(fc.constantFrom(...HOSTS), arbPathTail).map(([h, p]) => `//${h}/${p}`),
  fc.constantFrom("javascript:alert(1)", "JaVaScRiPt:alert(1)", "data:text/html;base64,AAAA", "DATA:x", " javascript:x", "/\tjavascript:x", "https://", "//", "/", "(no Location header)", "(empty Location header)", "relative/path", "/x ... (truncated, 300 characters)", "-"),
  fc.string({ maxLength: 30 }),
).chain((value) =>
  fc.constantFrom(value, `\`${value}\``, `  ${value} `, value.replace(/\|/g, "\\|")),
);

const arbUsedBy = fc.array(fc.constantFrom("steps[0].source", "contacts[1].source", "deadlines[0].source", "<script>x</script>"), { maxLength: 4 });

const arbRedirectRow: fc.Arbitrary<BoardLinkRow> = fc.record({
  url: arbOldUrl,
  httpStatus: fc.constantFrom("301", "302", "307", "308", "none"),
  result: fc.constant("REDIRECT"),
  locationDisplay: fc.oneof(arbLocation, fc.constant(null)),
  usedBy: arbUsedBy,
});

// ---- (a) the drafted new URL -----------------------------------------------------------------

/** The Location value as the drafted fix reads it: trimmed, without the code-span backticks, with \| turned back to |. */
function readLocation(row: BoardLinkRow): string {
  return (row.locationDisplay ?? "").trim().replace(/^`([\s\S]*)`$/, "$1").replace(/\\\|/g, "|");
}

function httpOrigin(url: string): string | undefined {
  return /^(https?:\/\/[^/?#]*)/i.exec(url)?.[1];
}

describe("Drafted fix: the new URL", () => {
  it("Property (a): keeps the old URL's origin unless Location is absolute, and is never javascript: or data:", () => {
    // Feature: freshness-board, Drafted fix: origin kept, no script or data URL
    fc.assert(
      fc.property(arbRedirectRow, (row) => {
        const fix = draftRedirectFix(row);
        expect(fix.oldUrl).toBe(row.url);
        expect(fix.usedBy).toEqual(row.usedBy);
        if (fix.newUrl === undefined) {
          expect(fix.snippet).toBeUndefined();
          return;
        }
        // Only an http or https URL is ever drafted, so never javascript: or data:.
        expect(fix.newUrl).toMatch(/^https?:\/\/[^\s/?#]+/i);
        expect(fix.newUrl).not.toMatch(/^\s*(?:javascript|data|vbscript|blob|file):/i);
        expect(fix.newUrl).not.toMatch(/\s/);
        const location = readLocation(row);
        if (/^https?:\/\/[^/?#\s]+/i.test(location)) {
          // An absolute Location is taken as it is.
          expect(fix.newUrl).toBe(location);
        } else if (/^\/\/[^/?#\s]+/.test(location)) {
          // Protocol-relative: the old scheme, the Location's own host.
          expect(fix.newUrl).toBe(`${/^[a-z][a-z0-9+.-]*:/i.exec(row.url)![0]}${location}`);
        } else {
          // A path on the same site: the old origin comes first and the path follows it unchanged.
          expect(location.startsWith("/")).toBe(true);
          expect(httpOrigin(row.url)).toBeDefined();
          expect(fix.newUrl).toBe(`${httpOrigin(row.url)}${location}`);
          expect(fix.newUrl.startsWith(httpOrigin(row.url)!)).toBe(true);
        }
        // The snippet is JSON that carries the same two URLs.
        expect(JSON.parse(fix.snippet!)).toEqual({ replace: { from: row.url, to: fix.newUrl }, fields: row.usedBy });
      }),
      { numRuns: RUNS },
    );
  });
});

// ---- (b) rendering never writes ----------------------------------------------------------------

const arbStatus = fc.constantFrom("OK", "REDIRECT", "BROKEN", "UNREACHABLE", "NOT FETCHED");
const arbLinkRow: fc.Arbitrary<BoardLinkRow> = fc.record({
  url: arbOldUrl,
  httpStatus: fc.constantFrom("200", "301", "302", "404", "none"),
  result: arbStatus,
  locationDisplay: fc.oneof(arbLocation, fc.constant(null)),
  usedBy: arbUsedBy,
});
const arbFreshRow: fc.Arbitrary<BoardFreshnessRow> = fc.record({
  kind: fc.constantFrom("meta", "deadline", "step", "contact"),
  id: fc.string({ maxLength: 12 }),
  asOf: fc.constantFrom("2026-11-26", "2026-01-01", "unreadable"),
  daysOld: fc.oneof(fc.integer({ min: 0, max: 400 }), fc.constant(null)),
  status: fc.constantFrom("fresh", "STALE"),
});

const arbOkData: fc.Arbitrary<BoardData> = fc
  .tuple(fc.array(arbLinkRow, { maxLength: 8 }), fc.array(arbFreshRow, { maxLength: 8 }), fc.array(fc.string({ maxLength: 8 }), { maxLength: 4 }))
  .map(([links, fresh, noPage]) => {
    const count = (result: string): number => links.filter((r) => r.result === result).length;
    return {
      state: "ok" as const,
      fileName: "2026-11-28-pack-watch.md",
      runDate: "2026-11-28",
      generatedAt: "2026-11-27T21:50:18.722Z",
      freshness: { status: "ok" as const, asOfDate: "2026-11-28", country: "IN", staleCount: fresh.filter((r) => r.status === "STALE").length, totalCount: fresh.length, rows: fresh },
      links: {
        status: "ok" as const,
        counts: { OK: count("OK"), REDIRECT: count("REDIRECT"), BROKEN: count("BROKEN"), UNREACHABLE: count("UNREACHABLE"), NOT_FETCHED: count("NOT FETCHED"), noOfficialPage: noPage.length },
        rows: links,
        noOfficialPageIds: noPage,
      },
    };
  });

/** A parsed report: the committed sample, with LF or CRLF line endings, as the backend would parse it. */
const arbParsedSample: fc.Arbitrary<BoardData> = fc.boolean().map((crlf) => {
  const parsed = parseReport(crlf ? sample.replace(/\r?\n/g, "\r\n") : sample);
  if (parsed.kind !== "ok") throw new Error("sample did not parse");
  return { state: "ok" as const, fileName: "2026-11-28-pack-watch.md", runDate: parsed.runDate, generatedAt: parsed.generatedAt, freshness: parsed.freshness, links: parsed.links };
});

const arbOtherData: fc.Arbitrary<BoardData> = fc.oneof(
  fc.constant<BoardData>({ state: "no-report" }),
  fc.string({ maxLength: 20 }).map((message): BoardData => ({ state: "error", message })),
  fc.string({ maxLength: 20 }).map((message): BoardData => ({
    state: "ok",
    fileName: "2026-11-28-pack-watch.md",
    runDate: "2026-11-28",
    generatedAt: "x",
    freshness: { status: "failed: tool error", message },
    links: { status: "skipped: checkout path not configured", message },
  })),
);

const WRITE_NAMES = [
  "writeFile", "writeFileSync", "appendFile", "appendFileSync", "createWriteStream", "mkdir", "mkdirSync", "mkdtemp", "mkdtempSync",
  "rename", "renameSync", "unlink", "unlinkSync", "rm", "rmSync", "rmdir", "rmdirSync", "copyFile", "copyFileSync", "cp", "cpSync",
  "truncate", "truncateSync", "ftruncate", "ftruncateSync", "chmod", "chmodSync", "symlink", "symlinkSync", "link", "linkSync", "write", "writeSync", "utimes", "utimesSync",
] as const;

/** Spies on every write function of node:fs and node:fs/promises. Returns the spies and a function that restores them. */
function spyOnWrites(): { calls: () => number; restore: () => void } {
  const spies: ReturnType<typeof vi.spyOn>[] = [];
  const targets: Record<string, unknown>[] = [fs as unknown as Record<string, unknown>, fs.promises as unknown as Record<string, unknown>];
  for (const target of targets) {
    for (const name of WRITE_NAMES) {
      if (typeof target[name] === "function") spies.push(vi.spyOn(target as never, name as never));
    }
  }
  return { calls: () => spies.reduce((sum, spy) => sum + spy.mock.calls.length, 0), restore: () => spies.forEach((spy) => spy.mockRestore()) };
}

interface Snapshot {
  [name: string]: string;
}
function snapshot(dir: string): Snapshot {
  const out: Snapshot = {};
  for (const name of readdirSync(dir).sort()) out[name] = readFileSync(path.join(dir, name), "base64");
  return out;
}

describe("Rendering the board writes nothing", () => {
  // The real path keeps the temporary folder in the same form as the paths compared with it (Windows 8.3 names).
  const tmp = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), "drafted-fix-")));
  const reportDir = path.join(tmp, "reports");
  const packDir = path.join(tmp, "pack");
  mkdirSync(reportDir);
  mkdirSync(packDir);
  writeFileSync(path.join(reportDir, "2026-11-28-pack-watch.md"), sample);
  writeFileSync(path.join(packDir, "in.json"), '{"steps":[{"source":"https://www.pib.gov.in/PressReleasePage.aspx?PRID=2226441"}]}\n');
  afterAll(() => rmSync(tmp, { recursive: true, force: true }));

  it("the spy sees a write, so a zero below means something", async () => {
    const spy = spyOnWrites();
    try {
      fs.writeFileSync(path.join(tmp, "control.txt"), "x");
      expect(spy.calls()).toBeGreaterThanOrEqual(1);
      const before = spy.calls();
      await fs.promises.writeFile(path.join(tmp, "control2.txt"), "x");
      expect(spy.calls()).toBeGreaterThan(before);
    } finally {
      spy.restore();
      rmSync(path.join(tmp, "control.txt"), { force: true });
      rmSync(path.join(tmp, "control2.txt"), { force: true });
    }
  });

  it("Property (b): for any parsed report, rendering calls no fs write and leaves the pack and report files as they were", () => {
    // Feature: freshness-board, Requirement 2: the Board_Page never writes
    const reportsBefore = snapshot(reportDir);
    const packBefore = snapshot(packDir);
    const spy = spyOnWrites();
    try {
      fc.assert(
        fc.property(fc.oneof(arbOkData, arbParsedSample, arbOtherData), (data) => {
          const markup = renderToStaticMarkup(<BoardView data={data} history={null} />);
          expect(markup.length).toBeGreaterThan(0);
          expect(spy.calls()).toBe(0);
        }),
        { numRuns: RUNS },
      );
    } finally {
      spy.restore();
    }
    expect(snapshot(reportDir)).toEqual(reportsBefore);
    expect(snapshot(packDir)).toEqual(packBefore);
    expect(readdirSync(tmp).sort()).toEqual(["pack", "reports"]);
  }, 120_000);
});