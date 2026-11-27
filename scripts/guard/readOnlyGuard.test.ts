import { mkdtempSync, mkdirSync, rmSync, symlinkSync, realpathSync } from "node:fs";
import { spawnSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { BLOCK_SENTENCE, WORKSPACE_ROOT, evaluate, isInsideWorkspaceRoot } from "./readOnlyGuard";

const input = (tool: string, toolInput: Record<string, unknown>) =>
  JSON.stringify({ tool_name: tool, tool_input: toolInput });

describe("isInsideWorkspaceRoot", () => {
  it.each([
    ".kiro\\specs\\pack-watcher\\tasks.md",
    "docs/kiro-journal.md",
    "reports\\2025-01-01.md",
    "app.json",
    "C:\\USERS\\admin\\documents\\Clawback-Pack-Watcher\\src\\x.ts",
    "reports\\..\\docs\\a.md",
  ])("allows %s", (p) => {
    expect(isInsideWorkspaceRoot(p)).toBe(true);
  });

  it.each([
    "c:\\Users\\ADMIN\\Documents\\clawback-pack-watcher-old\\x.md",
    "reports\\..\\..\\clawback-hour\\x.md",
    "d:\\clawback-pack-watcher\\x.md",
    "\\\\server\\share\\x.md",
    "\\\\?\\c:\\Users\\ADMIN\\Documents\\clawback-pack-watcher\\x.md",
    "\\\\.\\c:\\x.md",
    "//server/share/x.md",
    "",
  ])("blocks %s", (p) => {
    expect(isInsideWorkspaceRoot(p)).toBe(false);
  });
});

describe("evaluate", () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), "guard-"));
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
  const run = (stdin: string) =>
    spawnSync("node", ["--import", "tsx", "scripts/guard/readOnlyGuard.ts"], {
      cwd: WORKSPACE_ROOT,
      input: stdin,
      encoding: "utf8",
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
    expect(r.stderr.toLowerCase()).toContain("users/admin/documents/clawback-hour/x.md");
  });
});
