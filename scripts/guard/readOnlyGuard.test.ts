import { mkdtempSync, mkdirSync, rmSync, symlinkSync, realpathSync } from "node:fs";
import { spawnSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { BLOCK_SENTENCE, WORKSPACE_ROOT, checkPath, evaluate, isInsideReportDirectory, isInsideWorkspaceRoot, reportDirectoryOf } from "./readOnlyGuard";

// The root is where this checkout is, so the tests run on any Windows path, a CI runner included.
const ROOT = WORKSPACE_ROOT;
const PARENT = path.dirname(ROOT);
const otherDrive = ROOT.charAt(0).toLowerCase() === "d" ? "e" : "d";
const input = (tool: string, toolInput: Record<string, unknown>) =>
  JSON.stringify({ tool_name: tool, tool_input: toolInput });

describe("isInsideWorkspaceRoot", () => {
  it.each([
    ".kiro\\specs\\pack-watcher\\tasks.md",
    "docs/kiro-journal.md",
    "reports\\2025-01-01.md",
    "app.json",
    ROOT.toUpperCase() + "\\src\\x.ts",
    "reports\\..\\docs\\a.md",
  ])("allows %s", (p) => {
    expect(isInsideWorkspaceRoot(p)).toBe(true);
  });

  it.each([
    ROOT + "-old\\x.md",
    "reports\\..\\..\\clawback-hour\\x.md",
    otherDrive + ":\\clawback-pack-watcher\\x.md",
    "\\\\server\\share\\x.md",
    "\\\\?\\" + ROOT + "\\x.md",
    "\\\\.\\c:\\x.md",
    "//server/share/x.md",
    "",
  ])("blocks %s", (p) => {
    expect(isInsideWorkspaceRoot(p)).toBe(false);
  });
});

describe("board files (freshness-board)", () => {
  it.each([
    "dist\\board.mjs",
    "dist\\page.mjs",
    "src\\board\\boardServer.ts",
    "scripts\\verifyBoard.ts",
    path.join(ROOT, "dist", "board.mjs"),
  ])("allows %s", (p) => {
    expect(isInsideWorkspaceRoot(p)).toBe(true);
    expect(checkPath(p).allow).toBe(true);
  });
  it.each([
    path.join(PARENT, "clawback-hour", "packages", "packs", "in.json"),
    "dist\\..\\..\\clawback-hour\\board.mjs",
    path.join(os.homedir(), ".kiro", "settings", "mcp.json"),
  ])("blocks %s, outside the Workspace_Root", (p) => {
    expect(isInsideWorkspaceRoot(p)).toBe(false);
    expect(checkPath(p).allow).toBe(false);
  });
});
describe("evaluate", () => {
  // os.tmpdir() can be an 8.3 short path (C:\Users\RUNNER~1) on a CI runner. The real path keeps root and the written paths in the same form.
  const tmp = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), "guard-")));
  const root = path.join(tmp, "root");
  const outside = path.join(tmp, "outside");
  mkdirSync(root);
  mkdirSync(outside);
  mkdirSync(path.join(root, "inside"));
  afterAll(() => rmSync(tmp, { recursive: true, force: true }));

  it("blocks a junction/symlink whose real target is outside the root", () => {
    symlinkSync(outside, path.join(root, "link"), "junction");
    const r = evaluate(input("fs_write", { path: path.join(root, "link", "x.md") }), realpathSync.native(root));
    expect(r.code).toBe(2);
  });

  it("allows a junction whose target is inside the root", () => {
    symlinkSync(path.join(root, "inside"), path.join(root, "ok"), "junction");
    const r = evaluate(input("fs_write", { path: path.join(root, "ok", "x.md") }), realpathSync.native(root));
    expect(r.code).toBe(0);
  });

  it("blocks unparseable input and input without a path", () => {
    expect(evaluate("not json").code).toBe(2);
    expect(evaluate(input("fs_write", {})).code).toBe(2);
  });

  it("blocks smart_relocate when one path is outside", () => {
    const r = evaluate(
      input("smart_relocate", { sourcePath: "src/a.ts", destinationPath: "..\\clawback-hour\\a.ts" }),
    );
    expect(r.code).toBe(2);
    expect(evaluate(input("smart_relocate", { sourcePath: "src/a.ts", destinationPath: "src/b.ts" })).code).toBe(0);
  });
});

describe("script process", () => {
  // The child resolves os.homedir() from USERPROFILE, so a temporary home keeps the real one out of the test.
  const fakeHome = mkdtempSync(path.join(os.tmpdir(), "guard-home-"));
  afterAll(() => rmSync(fakeHome, { recursive: true, force: true }));
  const run = (stdin: string) =>
    spawnSync("node", ["--import", "tsx", "scripts/guard/readOnlyGuard.ts"], {
      cwd: WORKSPACE_ROOT,
      input: stdin,
      encoding: "utf8",
      env: { ...process.env, USERPROFILE: fakeHome, HOME: fakeHome },
    });

  it("allows the Report_Directory of the injected home and blocks a sibling", () => {
    const inside = path.join(reportDirectoryOf(fakeHome), "2026-03-02-pack-watch.md");
    expect(run(input("fs_write", { path: inside })).status).toBe(0);
    const sibling = path.join(fakeHome, ".kiro", "crew", "pack-watcher", "reports-old", "x.md");
    expect(run(input("fs_write", { path: sibling })).status).toBe(2);
  });

  it("exits 0 with empty stdout on allow", () => {
    const r = run(input("fs_write", { path: "docs/x.md" }));
    expect(r.status).toBe(0);
    expect(r.stdout).toBe("");
  });

  it("exits 2 with the required stderr message on block", () => {
    const r = run(input("fs_write", { path: "reports\\..\\..\\clawback-hour\\x.md" }));
    expect(r.status).toBe(2);
    expect(r.stderr).toContain(BLOCK_SENTENCE);
    expect(r.stderr).toContain(WORKSPACE_ROOT);
    expect(r.stderr.toLowerCase()).toContain(path.join(PARENT, "clawback-hour", "x.md").replace(/\\/g, "/").toLowerCase());
  });
});

describe("Report_Directory (injected home)", () => {
  const home = mkdtempSync(path.join(os.tmpdir(), "guard-rd-"));
  const dirPath = reportDirectoryOf(home);
  afterAll(() => rmSync(home, { recursive: true, force: true }));
  const w = (p: string) => evaluate(input("fs_write", { path: p }), WORKSPACE_ROOT, home).code;

  it("allows files inside the folder, even when it does not exist yet", () => {
    expect(isInsideReportDirectory(path.join(dirPath, "a.md"), home)).toBe(true);
    expect(w(path.join(dirPath, "a.md"))).toBe(0);
    expect(w(dirPath.replace(/\\/g, "/") + "/sub/b.md")).toBe(0);
  });

  it("still allows the workspace", () => {
    expect(w("docs/x.md")).toBe(0);
  });

  it.each([
    ["sibling folder", (d: string) => d + "-old\\x.md"],
    ["parent folder", (d: string) => path.join(path.dirname(d), "x.md")],
    ["`..` escape", (d: string) => path.join(d, "..", "x.md")],
    ["`..` escape past the home", (d: string) => path.join(d, "..", "..", "..", "..", "..", "x.md")],
    ["UNC prefix", () => "\\\\server\\share\\x.md"],
    ["extended-length prefix", (d: string) => "\\\\?\\" + path.join(d, "x.md")],
    ["alternate data stream", (d: string) => path.join(d, "x.md") + ":evil"],
  ])("blocks %s", (_n, make) => {
    expect(w(make(dirPath))).toBe(2);
  });

  it("blocks a real-home report path when the injected home differs", () => {
    expect(w(path.join(reportDirectoryOf(os.homedir()), "x.md"))).toBe(2);
  });

  it("blocks a junction inside the folder that points outside it", () => {
    const outside = mkdtempSync(path.join(os.tmpdir(), "guard-out-"));
    try {
      mkdirSync(dirPath, { recursive: true });
      symlinkSync(outside, path.join(dirPath, "link"), "junction");
      expect(w(path.join(dirPath, "link", "x.md"))).toBe(2);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });
});
