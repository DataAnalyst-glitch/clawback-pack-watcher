import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  checkMinKiroCrewVersion,
  runCheckRelease,
} from "../scripts/checkRelease";

const appText = readFileSync(new URL("../app.json", import.meta.url), "utf8");
const app = JSON.parse(appText);

describe("app.json (Form B)", () => {
  it("has the weekly cron at 0 9 * * 1 without timezone", () => {
    expect(app.crons).toHaveLength(1);
    const cron = app.crons[0];
    expect(cron.name).toBe("weekly-pack-watch");
    expect(cron.cron_expr).toBe("0 9 * * 1");
    expect(app.highlights[0]).toBe("Runs every Monday at 09:00, this computer's local time.");
    expect(cron).not.toHaveProperty("timezone");
    expect(cron.agent).toBe("pack-watcher-agent");
  });

  it("declares exactly the pack-watcher-run skill", () => {
    expect(app.skills).toEqual(["skills/pack-watcher-run"]);
  });

  it("limits permissions", () => {
    expect(app.permissions.mcpTools).toEqual(["check_deadlines"]);
    expect(app.permissions.network).toBe(true);
    expect(app.permissions.api).toEqual(["/apps/clawback-pack-watcher/api"]);
    expect(app.permissions).not.toHaveProperty("events");
    expect(app).not.toHaveProperty("api");
    expect(app).not.toHaveProperty("events");
  });

  it("declares clawbackHourPath without a default", () => {
    const prop = app.setup.configSchema.properties.clawbackHourPath;
    expect(prop).toBeDefined();
    expect(prop).not.toHaveProperty("default");
  });
  it("declares packFile and country with their defaults", () => {
    const props = app.setup.configSchema.properties;
    expect(props.packFile).toMatchObject({ type: "string", default: "packages/packs/in.json" });
    expect(props.country).toMatchObject({ type: "string", default: "IN" });
  });
});

describe("store listing text", () => {
  it("has a single-line description mentioning Monday and 90 days", () => {
    expect(typeof app.description).toBe("string");
    expect(app.description.length).toBeGreaterThan(0);
    expect(app.description).not.toMatch(/[\r\n]/);
    expect(app.description).toContain("Monday");
    expect(app.description).toContain("90 days");
  });

  it("has 3 or 4 non-empty highlights", () => {
    expect(Array.isArray(app.highlights)).toBe(true);
    expect(app.highlights.length).toBeGreaterThanOrEqual(3);
    expect(app.highlights.length).toBeLessThanOrEqual(4);
    for (const h of app.highlights) {
      expect(typeof h).toBe("string");
      expect(h.trim().length).toBeGreaterThan(0);
    }
  });

  it("has author, license and tags", () => {
    expect(app.author).toBe("the owner");
    expect(app.license).toBe("MIT");
    expect(Array.isArray(app.tags)).toBe(true);
    expect(app.tags.length).toBeGreaterThan(0);
    for (const t of app.tags) expect(typeof t).toBe("string");
  });
});

describe("app icon", () => {
  it("iconPath points to a square PNG of at least 256x256", () => {
    expect(app.iconPath).toBe("assets/icon/logo.png");
    const url = new URL(`../${app.iconPath}`, import.meta.url);
    expect(existsSync(url)).toBe(true);
    const buf = readFileSync(url);
    const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    expect([...buf.subarray(0, 8)]).toEqual(signature);
    expect(buf.subarray(12, 16).toString("ascii")).toBe("IHDR");
    const width = buf.readUInt32BE(16);
    const height = buf.readUInt32BE(20);
    expect(width).toBe(height);
    expect(width).toBeGreaterThanOrEqual(256);
  });
});

describe("minKiroCrewVersion", () => {
  it("passes UNFILLED with the warning line", () => {
    const r = checkMinKiroCrewVersion("UNFILLED");
    expect(r.ok).toBe(true);
    expect(r.warning).toBe("minKiroCrewVersion: not filled");
  });

  it("passes a dotted numeric version", () => {
    expect(checkMinKiroCrewVersion("1.22.3")).toMatchObject({ ok: true, filled: true });
  });

  it.each(["1.2", "v1.2.3", "1.2.3-beta", "", "unfilled", 123, undefined])(
    "fails %s with a message naming the field and value",
    (value) => {
      const r = checkMinKiroCrewVersion(value);
      expect(r.ok).toBe(false);
      expect(r.message).toContain("minKiroCrewVersion");
      expect(r.message).toContain(JSON.stringify(value) ?? "undefined");
    },
  );

  it("app.json holds UNFILLED or a dotted numeric version only", () => {
    expect(checkMinKiroCrewVersion(app.minKiroCrewVersion).ok).toBe(true);
  });
});

describe("runCheckRelease", () => {
  const withVersion = (v: string) => JSON.stringify({ minKiroCrewVersion: v });

  it("prints the warning and exits non-zero for UNFILLED", () => {
    const out: string[] = [];
    expect(runCheckRelease(withVersion("UNFILLED"), (l) => out.push(l))).not.toBe(0);
    expect(out).toEqual(["minKiroCrewVersion: not filled"]);
  });

  it("exits 0 for a dotted numeric version", () => {
    expect(runCheckRelease(withVersion("2.0.1"))).toBe(0);
  });

  it("exits non-zero for an invalid value", () => {
    const err: string[] = [];
    expect(runCheckRelease(withVersion("abc"), () => {}, (l) => err.push(l))).not.toBe(0);
    expect(err[0]).toContain("minKiroCrewVersion");
  });
});

describe("board backend and page", () => {
  const DOCUMENTED_PAGE_FIELDS = ["route", "label", "icon", "iconUrl", "iconInactiveUrl", "entryPoint", "mountFunction"];

  it("declares the node backend with its entry point only", () => {
    expect(app.backend).toEqual({ type: "node", entryPoint: "dist/board.mjs" });
    for (const key of ["port", "healthCheck", "routes", "webOrigin", "signedPrincipal"]) {
      expect(app.backend).not.toHaveProperty(key);
    }
  });

  it("declares ui.entry and exactly one ui page for page.mjs with documented fields only", () => {
    expect(app.ui.pages).toHaveLength(1);
    const page = app.ui.pages[0];
    expect(app.ui.entry).toBe("page.mjs");
    expect(page.entryPoint).toBe("page.mjs");
    expect(page.route).toBe("/board");
    expect(page.label).toBe("Freshness board");
    expect(page).not.toHaveProperty("mountFunction");
    for (const key of Object.keys(page)) expect(DOCUMENTED_PAGE_FIELDS).toContain(key);
    expect(Object.keys(app.ui).sort()).toEqual(["entry", "pages"]);
  });

  it("lists only the board proxy path in permissions.api", () => {
    expect(app.permissions.api).toEqual(["/apps/clawback-pack-watcher/api"]);
  });

  it("leaves network, storage, cron and mcpTools as pack-watcher declared them", () => {
    expect(app.permissions.network).toBe(true);
    expect(app.permissions.storage).toBe(true);
    expect(app.permissions.cron).toBe(true);
    expect(app.permissions.mcpTools).toEqual(["check_deadlines"]);
    expect(Object.keys(app.permissions).sort()).toEqual(["api", "cron", "mcpTools", "network", "storage"]);
  });

  it("points at files that the build produces", () => {
    expect(existsSync(new URL("../dist/board.mjs", import.meta.url))).toBe(true);
    expect(existsSync(new URL("../ui/page.mjs", import.meta.url))).toBe(true);
  });
});