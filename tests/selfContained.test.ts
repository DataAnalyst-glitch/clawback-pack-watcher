import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildRun } from "../scripts/build";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const distFile = path.join(root, "dist", "run.mjs");

let tmp: string;
beforeEach(async () => {
  tmp = await mkdtemp(path.join(os.tmpdir(), "pw-dist-"));
});
afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

describe("self-contained run (task 6.10)", () => {
  it("dist/run.mjs is committed (exists and is not gitignored)", async () => {
    expect(existsSync(distFile)).toBe(true);
    const ignore = await readFile(path.join(root, ".gitignore"), "utf8");
    const lines = ignore.split(/\r?\n/).map((l) => l.trim());
    expect(lines).not.toContain("dist/");
    expect(lines).not.toContain("dist");
    expect(lines).not.toContain("dist/run.mjs");
  });

  it("a fresh build is byte-identical to the committed dist/run.mjs", async () => {
    const out = path.join(tmp, "fresh", "run.mjs");
    await buildRun(out);
    const [fresh, committed] = await Promise.all([readFile(out), readFile(distFile)]);
    expect(fresh.equals(committed)).toBe(true);
  }, 60_000);

  it("skill and agent use the installed dist command, not tsx", async () => {
    const cmd = 'node "$HOME/.kiro/crew/apps/clawback-pack-watcher/dist/run.mjs"';
    const skill = await readFile(path.join(root, "skills", "pack-watcher-run", "SKILL.md"), "utf8");
    const agent = JSON.parse(await readFile(path.join(root, "agents", "pack-watcher-agent.json"), "utf8"));
    expect(skill).toContain(cmd);
    expect(agent.prompt).toContain(cmd);
    expect(skill).not.toContain("scripts/run.ts");
    expect(agent.prompt).not.toContain("scripts/run.ts");
    // The final message must copy the [alert] line verbatim (Requirements 3.11, 3.12).
    for (const text of [skill, agent.prompt as string]) {
      expect(text).toContain("[alert]");
      expect(text).toContain("word for word");
      expect(text).toContain("Never reword the counts");
      expect(text).toContain("no alert line");
      expect(text).toContain("~/.kiro/crew/pack-watcher/reports/");
    }
  });

  it("runs from another cwd and writes only into the Report_Directory under the home", async () => {
    const appDir = path.join(tmp, "app");
    const elsewhere = path.join(tmp, "elsewhere");
    await mkdir(path.join(appDir, "dist"), { recursive: true });
    await mkdir(path.join(appDir, "reports"), { recursive: true });
    await mkdir(elsewhere, { recursive: true });
    await copyFile(distFile, path.join(appDir, "dist", "run.mjs"));

    const env = { ...process.env };
    delete env.CLAWBACK_HOUR_PATH;
    // Keep the run away from the real home directory's config file.
    env.HOME = elsewhere;
    env.USERPROFILE = elsewhere;
    // No app secret means the Gateway client makes no HTTP call, so the run never touches the network.
    env.KIROCREW_HOME = elsewhere;
    delete env.KIROCREW_PROXY_SECRET;
    delete env.KIROCREW_APP_NAME;
    const res = spawnSync(process.execPath, [path.join(appDir, "dist", "run.mjs")], {
      cwd: elsewhere,
      env,
      encoding: "utf8",
      timeout: 60_000,
    });

    // The injected home is the temporary folder; the real home is never touched.
    // checkout path not configured is a failed run (exit 1), but the Report is still written.
    expect(res.status).toBe(1);
    const alertLines = String(res.stdout).split(/\r?\n/).filter((l) => l.startsWith("[alert] "));
    expect(alertLines).toHaveLength(1);
    expect(String(res.stdout)).not.toContain("app secret not found");
    const reportDir = path.join(elsewhere, ".kiro", "crew", "pack-watcher", "reports");
    const reports = (await readdir(reportDir)).filter((f) => f.endsWith("-pack-watch.md"));
    expect(reports).toHaveLength(1);
    expect(String(res.stdout)).toContain(`~/.kiro/crew/pack-watcher/reports/${reports[0]}`);
    // Nothing is written to the app folder or the cwd.
    expect(await readdir(path.join(appDir, "reports"))).toEqual([]);
    expect(await readdir(elsewhere)).toEqual([".kiro"]);
  }, 90_000);
});
