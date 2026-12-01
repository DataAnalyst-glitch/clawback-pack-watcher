import { spawn, spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import http from "node:http";
import { createServer } from "node:net";
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildBoard, buildPage, buildRun, PAGE_EXTERNALS } from "../scripts/build";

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

const boardFile = path.join(root, "dist", "board.mjs");
const pageFile = path.join(root, "ui", "page.mjs");

/** Module specifiers of the static imports, dynamic imports and require calls in a bundle. */
function importSpecifiers(source: string): string[] {
  const found = new Set<string>();
  for (const match of source.matchAll(/(?:^|[\s;}])(?:import|export)\s[^"'`;]*?from\s*["']([^"']+)["']/g)) found.add(match[1] as string);
  for (const match of source.matchAll(/(?:^|[\s;}])import\s*["']([^"']+)["']/g)) found.add(match[1] as string);
  for (const match of source.matchAll(/\bimport\(\s*["']([^"']+)["']\s*\)/g)) found.add(match[1] as string);
  for (const match of source.matchAll(/\brequire\(\s*["']([^"']+)["']\s*\)/g)) found.add(match[1] as string);
  return [...found];
}

function listFilesRecursive(dir: string, found: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) listFilesRecursive(full, found);
    else found.push(full);
  }
  return found;
}

describe("board bundles (task 6.1)", () => {
  it("dist/board.mjs and ui/page.mjs exist and are not gitignored", async () => {
    expect(existsSync(boardFile)).toBe(true);
    expect(existsSync(pageFile)).toBe(true);
    const lines = (await readFile(path.join(root, ".gitignore"), "utf8")).split(/\r?\n/).map((l) => l.trim());
    for (const ignored of ["dist/", "dist", "dist/board.mjs", "ui/page.mjs", "ui", "ui/", "*.mjs"]) expect(lines).not.toContain(ignored);
  });

  it("a fresh build is byte-identical to the committed dist/board.mjs", async () => {
    const out = path.join(tmp, "fresh", "board.mjs");
    await buildBoard(out);
    expect((await readFile(out)).equals(await readFile(boardFile))).toBe(true);
  }, 60_000);

  it("a fresh build is byte-identical to the committed ui/page.mjs", async () => {
    const out = path.join(tmp, "fresh", "page.mjs");
    await buildPage(out);
    expect((await readFile(out)).equals(await readFile(pageFile))).toBe(true);
  }, 60_000);

  it("dist/board.mjs imports only Node built-ins", async () => {
    const specifiers = importSpecifiers(await readFile(boardFile, "utf8"));
    expect(specifiers.length).toBeGreaterThan(0);
    for (const specifier of specifiers) expect(specifier.startsWith("node:")).toBe(true);
  });

  it("ui/page.mjs imports only the five external modules", async () => {
    const specifiers = importSpecifiers(await readFile(pageFile, "utf8"));
    expect(specifiers).toContain("@kirocrew/app-sdk");
    for (const specifier of specifiers) expect(PAGE_EXTERNALS).toContain(specifier);
    expect(PAGE_EXTERNALS).toEqual(["react", "react-dom", "react-dom/client", "@kirocrew/app-sdk", "@kirocrew/app-sdk/ui"]);
  });

  it("has no package.json under dist/", () => {
    const names = listFilesRecursive(path.join(root, "dist")).map((file) => path.basename(file));
    expect(names).not.toContain("package.json");
  });

  it("dist/board.mjs started from another cwd answers /health", async () => {
    const port = await new Promise<number>((resolve) => {
      const probe = createServer();
      probe.listen(0, "127.0.0.1", () => {
        const { port: free } = probe.address() as { port: number };
        probe.close(() => resolve(free));
      });
    });
    const elsewhere = path.join(tmp, "elsewhere");
    await mkdir(elsewhere, { recursive: true });
    const env: NodeJS.ProcessEnv = { ...process.env, PORT: String(port), HOME: elsewhere, USERPROFILE: elsewhere };
    delete env.KIROCREW_PROXY_SECRET;
    const child = spawn(process.execPath, [boardFile], { cwd: elsewhere, env, stdio: "ignore" });
    try {
      let status = 0;
      let body = "";
      for (let attempt = 0; attempt < 100 && status === 0; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 100));
        await new Promise<void>((resolve) => {
          const req = http.get({ host: "127.0.0.1", port, path: "/health" }, (res) => {
            const chunks: Buffer[] = [];
            res.on("data", (c: Buffer) => chunks.push(c));
            res.on("end", () => {
              status = res.statusCode ?? 0;
              body = Buffer.concat(chunks).toString("utf8");
              resolve();
            });
          });
          req.on("error", () => resolve());
        });
      }
      expect(status).toBe(200);
      expect(JSON.parse(body)).toEqual({ status: "ok" });
    } finally {
      const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
      child.kill();
      await exited;
    }
  }, 30_000);
});