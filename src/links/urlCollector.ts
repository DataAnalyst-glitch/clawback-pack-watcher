import { readFile } from "node:fs/promises";
import path from "node:path";
import type { PackReadResult, PackSourceRef } from "./types";

/*
 * Pack_File location, confirmed against the real India pack
 * (clawback-hour/packages/packs/in.json, read only):
 * the file is a JSON object with no top-level `sources` array. Pack_Sources sit in
 * `source` objects inside the `steps`, `contacts`, `deadlines`, and `scamScripts`
 * arrays, and in the top-level object `packetFieldsSource`. Each Pack_Source has a
 * `url` string or `"status": "needs-official-url"`. collectPackSources walks the whole
 * document, so it finds those entries wherever they sit.
 */
export const PACK_FILE_SEGMENTS = ["packages", "packs", "in.json"] as const;

export type ReadText = (filePath: string) => Promise<string>;

/** Default `packFile` setting, relative to the checkout. */
export const DEFAULT_PACK_FILE = PACK_FILE_SEGMENTS.join("/");

/**
 * True when `packFile` is a relative path that stays inside the checkout. Rejects an empty
 * value, a drive letter, a UNC or leading separator, a `..` segment, a NUL character, and
 * anything that resolves outside the checkout. The string checks run before any file access.
 */
export function isPackFileAllowed(packFile: string, checkoutPath: string): boolean {
  if (packFile.trim() === "" || packFile.includes("\0")) return false;
  if (/^[A-Za-z]:/.test(packFile) || /^[\\/]/.test(packFile)) return false;
  const segments = packFile.split(/[\\/]+/);
  if (segments.includes("..")) return false;
  const root = path.resolve(checkoutPath);
  const resolved = path.resolve(root, ...segments);
  const rel = path.relative(root, resolved);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

/** Builds the Pack_File path from the Checkout_Path with node:path. */
export function packFilePath(checkoutPath: string, packFile: string = DEFAULT_PACK_FILE): string {
  return path.join(checkoutPath, ...packFile.split(/[\\/]+/).filter((s) => s !== ""));
}

const readUtf8: ReadText = (filePath) => readFile(filePath, { encoding: "utf8", flag: "r" });

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Returns every Pack_Source in a parsed pack document. An object with a string `url`
 * is a source with that url. An object with status `needs-official-url` and no url
 * is a No_Official_Page source. The id is the JSON path of that object, such as
 * `steps[2].source`.
 */
export function collectPackSources(pack: unknown): PackSourceRef[] {
  const sources: PackSourceRef[] = [];
  const visit = (node: unknown, id: string): void => {
    if (Array.isArray(node)) {
      node.forEach((item, index) => visit(item, `${id}[${index}]`));
      return;
    }
    if (!isPlainObject(node)) {
      return;
    }
    if (typeof node.url === "string") {
      sources.push({ id, url: node.url });
      return;
    }
    if (node.status === "needs-official-url") {
      sources.push({ id, status: "needs-official-url" });
      return;
    }
    for (const [key, value] of Object.entries(node)) {
      visit(value, id === "" ? key : `${id}.${key}`);
    }
  };
  visit(pack, "");
  return sources;
}

/**
 * Reads the Pack_File read-only and returns its Pack_Sources, or the Links_Status
 * failure with its detail. Makes no write and no network request.
 *
 * Mapping of read errors: ENOENT is "pack file not found". EACCES and EPERM are
 * "pack file not readable by the sandbox", because the sandbox denial surfaces as an
 * OS permission error. Other read errors are "pack file unreadable".
 * `readText` is injectable so tests can simulate a sandbox denial.
 */
export async function readPackSources(
  checkoutPath: string,
  readText: ReadText = readUtf8,
  packFile: string = DEFAULT_PACK_FILE,
): Promise<PackReadResult> {
  const filePath = packFilePath(checkoutPath, packFile);

  let text: string;
  try {
    text = await readText(filePath);
  } catch (error) {
    const err = error as NodeJS.ErrnoException;
    const message = err.message ?? String(error);
    if (err.code === "ENOENT") {
      return { kind: "failed", status: "failed: pack file not found", detail: `expected at ${filePath}` };
    }
    if (err.code === "EACCES" || err.code === "EPERM") {
      return {
        kind: "failed",
        status: "failed: pack file not readable by the sandbox",
        detail: `${filePath}: ${message}`,
      };
    }
    return { kind: "failed", status: "failed: pack file unreadable", detail: `${filePath}: ${message}` };
  }

  let pack: unknown;
  try {
    // A leading byte order mark from a Windows editor is not JSON syntax.
    pack = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { kind: "failed", status: "failed: pack file invalid JSON", detail: `${filePath}: ${message}` };
  }

  const sources = collectPackSources(pack);
  if (sources.length === 0) {
    return {
      kind: "failed",
      status: "failed: no sources found",
      detail: `no url or needs-official-url source in ${filePath}`,
    };
  }
  return { kind: "ok", sources };
}
