import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  checkMinKiroCrewVersion,
  runCheckRelease,
} from "../scripts/checkRelease";

const appText = readFileSync(new URL("../app.json", import.meta.url), "utf8");
const app = JSON.parse(appText);

describe("app.json (Form B)", () => {
  it("has the weekly cron at 30 3 * * 1 without timezone", () => {
    expect(app.crons).toHaveLength(1);
    const cron = app.crons[0];
    expect(cron.name).toBe("weekly-pack-watch");
    expect(cron.cron_expr).toBe("30 3 * * 1");
    expect(cron).not.toHaveProperty("timezone");
    expect(cron.agent).toBe("pack-watcher-agent");
  });

  it("declares exactly the pack-watcher-run skill", () => {
    expect(app.skills).toEqual(["skills/pack-watcher-run"]);
  });

  it("limits permissions", () => {
    expect(app.permissions.mcpTools).toEqual(["check_deadlines"]);
    expect(app.permissions.network).toBe(true);
    expect(app.permissions).not.toHaveProperty("api");
    expect(app.permissions).not.toHaveProperty("events");
    expect(app).not.toHaveProperty("api");
    expect(app).not.toHaveProperty("events");
  });

  it("declares clawbackHourPath without a default", () => {
    const prop = app.setup.configSchema.properties.clawbackHourPath;
    expect(prop).toBeDefined();
    expect(prop).not.toHaveProperty("default");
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
