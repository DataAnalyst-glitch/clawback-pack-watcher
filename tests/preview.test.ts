import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { parse } from "yaml";
import { buildPreview } from "../scripts/buildPreview";

const dir = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), "pw-preview-")));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("Pages preview", () => {
  it("builds a site with the banner and the real report of 28 Nov 2026", async () => {
    await buildPreview(dir);
    const html = readFileSync(path.join(dir, "index.html"), "utf8");
    expect(html).toContain("Preview outside Kiro Crew \u00b7 real report of 28 Nov 2026 \u00b7 read-only");
    expect(existsSync(path.join(dir, "main.js"))).toBe(true);
    const js = readFileSync(path.join(dir, "main.js"), "utf8");
    expect(js).toContain("2026-11-28-pack-watch.md");
    expect(js).toContain("/apps/clawback-pack-watcher/api/board");
    expect(js).not.toContain("@kirocrew/app-sdk");
  });

  it("deploys with actions/deploy-pages on push to main", () => {
    const wf = parse(readFileSync(path.join(process.cwd(), ".github", "workflows", "pages.yml"), "utf8")) as {
      on: { push: { branches: string[] } };
      jobs: Record<string, { steps: Array<{ uses?: string }> }>;
    };
    expect(wf.on.push.branches).toEqual(["main"]);
    const uses = Object.values(wf.jobs).flatMap((j) => j.steps.map((s) => s.uses ?? ""));
    expect(uses.some((u) => u.startsWith("actions/deploy-pages@"))).toBe(true);
  });
});
