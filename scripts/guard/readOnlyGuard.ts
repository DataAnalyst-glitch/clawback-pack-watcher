import { lstatSync, realpathSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Root of this repository (Requirement 11, Workspace_Root): two folders above this file, wherever the repository is checked out. */
export const WORKSPACE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

export const BLOCK_SENTENCE = "Pack Watcher guard: writes outside this repository are blocked.";

const win = path.win32;

/**
 * Resolves a path against the root, converts separators, removes `.` and `..`.
 * Returns null when the path is rejected outright (empty, UNC, device or
 * extended-length prefix, another drive, drive-relative, rooted without drive,
 * or a `:` past the drive letter).
 * The result uses forward slashes and keeps the original letter case.
 */
export function normalizePath(input: string, root: string = WORKSPACE_ROOT): string | null {
  if (typeof input !== "string" || input.trim() === "" || input.includes("\0")) return null;
  const s = input.replace(/\//g, "\\");
  // UNC, \\?\ and \\.\ all start with two backslashes.
  if (s.startsWith("\\\\")) return null;
  const rootDrive = root.slice(0, 2).toLowerCase();
  let absolute: string;
  const drive = /^[a-zA-Z]:/.exec(s);
  if (drive) {
    if (drive[0].toLowerCase() !== rootDrive) return null;
    if (s.charAt(2) !== "\\") return null; // drive-relative such as c:foo
    absolute = s;
  } else if (s.startsWith("\\")) {
    return null; // rooted on the current drive, not anchored to the root
  } else {
    absolute = win.join(root, s);
  }
  if (absolute.slice(2).includes(":")) return null; // alternate data streams
  return win.resolve(absolute).replace(/\\/g, "/");
}

function segments(p: string): string[] {
  return p.replace(/\\/g, "/").split("/").filter((x) => x !== "").map((x) => x.toLowerCase());
}

function segmentsInside(candidate: string, root: string): boolean {
  const c = segments(candidate);
  const r = segments(root);
  if (c.length < r.length) return false;
  return r.every((seg, i) => c[i] === seg);
}

/** Pure check: does the path resolve inside the root, comparing whole segments case-insensitively? */
export function isInsideWorkspaceRoot(p: string, root: string = WORKSPACE_ROOT): boolean {
  const n = normalizePath(p, root);
  if (n === null) return false;
  return segmentsInside(n, root);
}

export type Decision = { allow: true } | { allow: false; normalized: string };

/**
 * Walks the existing ancestors of a normalized path. Blocks any symlink or
 * junction whose real target is outside the root, and any ancestor whose real
 * path cannot be determined.
 */
export function ancestorsStayInside(normalized: string, root: string = WORKSPACE_ROOT): boolean {
  let realRoot: string;
  try {
    realRoot = realpathSync.native(root);
  } catch {
    return false;
  }
  let current = win.normalize(normalized);
  for (;;) {
    let linkOrNot: "missing" | "link" | "plain";
    try {
      linkOrNot = lstatSync(current).isSymbolicLink() ? "link" : "plain";
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT" || (e as NodeJS.ErrnoException).code === "ENOTDIR") {
        linkOrNot = "missing";
      } else {
        return false;
      }
    }
    if (linkOrNot === "link") {
      try {
        if (!segmentsInside(realpathSync.native(current), realRoot)) return false;
      } catch {
        return false;
      }
    }
    if (segments(current).length <= segments(root).length) break;
    const parent = win.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return true;
}

/** The Report_Directory under a home directory: `<home>/.kiro/crew/pack-watcher/reports`. */
export function reportDirectoryOf(home: string): string {
  return win.join(home, ".kiro", "crew", "pack-watcher", "reports");
}

/**
 * Does the path resolve inside the Report_Directory of `home`? Relative paths
 * resolve against the Workspace_Root. UNC, device and extended-length prefixes,
 * drive-relative paths and `:` past the drive letter are rejected.
 * Whole segments are compared case-insensitively, so `..` escapes and sibling
 * folders such as `reports-old` do not match.
 */
export function isInsideReportDirectory(p: string, home: string = os.homedir(), root: string = WORKSPACE_ROOT): boolean {
  const n = resolveForReportDirectory(p, root);
  if (n === null) return false;
  return segmentsInside(n, reportDirectoryOf(home));
}

function resolveForReportDirectory(input: string, root: string): string | null {
  if (typeof input !== "string" || input.trim() === "" || input.includes("\0")) return null;
  const s = input.replace(/\//g, "\\");
  if (s.startsWith("\\\\")) return null;
  let absolute: string;
  if (/^[a-zA-Z]:/.test(s)) {
    if (s.charAt(2) !== "\\") return null;
    absolute = s;
  } else if (s.startsWith("\\")) {
    return null;
  } else {
    absolute = win.join(root, s);
  }
  if (absolute.slice(2).includes(":")) return null;
  return win.resolve(absolute).replace(/\\/g, "/");
}

/** Symlink check for the Report_Directory. A missing directory has nothing to follow. */
function reportDirectoryLinksStayInside(n: string, home: string): boolean {
  const dir = reportDirectoryOf(home);
  try {
    realpathSync.native(dir);
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "ENOENT";
  }
  return ancestorsStayInside(n, dir);
}

export function checkPath(p: string, root: string = WORKSPACE_ROOT, home: string = os.homedir()): Decision {
  const n = normalizePath(p, root);
  if (n !== null && segmentsInside(n, root)) {
    return ancestorsStayInside(n, root) ? { allow: true } : { allow: false, normalized: n };
  }
  if (isInsideReportDirectory(p, home, root)) {
    const r = resolveForReportDirectory(p, root)!;
    return reportDirectoryLinksStayInside(r, home) ? { allow: true } : { allow: false, normalized: r };
  }
  return { allow: false, normalized: n ?? p.replace(/\\/g, "/") };
}

const PATH_KEYS = ["path", "targetFile", "sourcePath", "destinationPath"];

/** Extracts target paths from the hook JSON, or null if the input is unusable. */
export function extractPaths(raw: string): string[] | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null) return null;
  const rec = data as Record<string, unknown>;
  const toolName = rec.tool_name ?? rec.toolName;
  const toolInput = rec.tool_input ?? rec.toolInput;
  if (typeof toolInput !== "object" || toolInput === null) return null;
  const input = toolInput as Record<string, unknown>;
  const paths: string[] = [];
  for (const key of PATH_KEYS) {
    const v = input[key];
    if (v === undefined) continue;
    if (typeof v !== "string" || v.trim() === "") return null;
    paths.push(v);
  }
  if (toolName === "smart_relocate") {
    if (typeof input.sourcePath !== "string" || typeof input.destinationPath !== "string") return null;
  }
  return paths.length > 0 ? paths : null;
}

export function blockMessage(normalized: string, root: string = WORKSPACE_ROOT): string {
  return `${BLOCK_SENTENCE} Path: ${normalized} Workspace_Root: ${root}\n`;
}

/** Returns the exit code and the stderr text for a raw hook input. */
export function evaluate(
  raw: string,
  root: string = WORKSPACE_ROOT,
  home: string = os.homedir(),
): { code: 0 | 2; stderr: string } {
  const paths = extractPaths(raw);
  if (paths === null) {
    return { code: 2, stderr: blockMessage("(no usable target path in hook input)", root) };
  }
  for (const p of paths) {
    const d = checkPath(p, root, home);
    if (!d.allow) return { code: 2, stderr: blockMessage(d.normalized, root) };
  }
  return { code: 0, stderr: "" };
}

function main(): void {
  let raw = "";
  try {
    raw = readFileSync(0, "utf8");
  } catch {
    raw = "";
  }
  const { code, stderr } = evaluate(raw);
  if (stderr) process.stderr.write(stderr);
  process.exit(code);
}

const isEntry = process.argv[1] !== undefined && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isEntry) main();
