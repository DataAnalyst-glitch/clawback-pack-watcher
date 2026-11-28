import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const boardDir = path.join(root, "src", "board");

const WRITE_NAMES = [
  "createWriteStream",
  "writeFile",
  "appendFile",
  "rename",
  "unlink",
  "rm",
  "mkdir",
  "copyFile",
  "truncate",
  "chmod",
];
// Each name also forbids its Sync form. The `fs/promises` and `.promises` forms use the same names.
const WRITE_PATTERN = new RegExp(`\\b(?:${WRITE_NAMES.join("|")})(?:Sync)?\\b`);

interface Rule {
  name: string;
  pattern: RegExp;
}

const FORBIDDEN: Rule[] = [
  { name: "Node write API", pattern: WRITE_PATTERN },
  { name: "child_process", pattern: /\bchild_process\b/ },
  { name: "http.request", pattern: /\bhttps?\s*\.\s*request\b/ },
  { name: "imported request from http or https", pattern: /import\s*\{[^}]*\brequest\b[^}]*\}\s*from\s*["'](?:node:)?https?["']/ },
  { name: "net.connect", pattern: /\bnet\s*\.\s*connect\b|import\s*\{[^}]*\bconnect\b[^}]*\}\s*from\s*["'](?:node:)?net["']/ },
  { name: "global fetch", pattern: /(?<![.\w])fetch\s*\(/ },
  { name: "dgram", pattern: /\bdgram\b/ },
];

/** Removes comments and string-free noise that cannot call an API, so that prose does not trigger a rule. */
export function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/[^\n]*/g, "$1");
}

export function findForbidden(source: string): string[] {
  const code = stripComments(source);
  return FORBIDDEN.filter((rule) => rule.pattern.test(code)).map((rule) => rule.name);
}

/** A console or stream-write call that mentions a header, the secret, a signature or a nonce. */
export function findLeakyLogging(source: string): boolean {
  const code = stripComments(source);
  return /(?:console\s*\.\s*\w+|std(?:out|err)\s*\.\s*write)\s*\([^;]*(?:headers?|secret|signature|nonce|authorization)/i.test(code);
}

export function findSetAppConfig(source: string): boolean {
  return /\bsetAppConfig\b/.test(stripComments(source));
}

function boardSources(): { file: string; text: string }[] {
  return readdirSync(boardDir, { recursive: true, encoding: "utf8" })
    .filter((file) => /\.(ts|tsx|mts)$/.test(file) && !/\.test\.(ts|tsx)$/.test(file))
    .map((file) => ({ file, text: readFileSync(path.join(boardDir, file), "utf8") }));
}

describe("Board_Backend source scan (Requirement 2.7)", () => {
  const sources = boardSources();

  it("finds the board source files", () => {
    const names = sources.map((s) => s.file);
    for (const expected of ["boardServer.ts", "proxyAuth.ts", "reportLocator.ts", "reportParser.ts", "boardEntry.ts"]) {
      expect(names).toContain(expected);
    }
  });

  it("uses no write API, child process or outbound network API", () => {
    for (const { file, text } of sources) {
      expect({ file, hits: findForbidden(text) }).toEqual({ file, hits: [] });
    }
  });

  it("prints no header, secret or signature", () => {
    for (const { file, text } of sources) {
      expect({ file, leaky: findLeakyLogging(text) }).toEqual({ file, leaky: false });
    }
  });

  it("does not use setAppConfig", () => {
    for (const { file, text } of sources) {
      expect({ file, uses: findSetAppConfig(text) }).toEqual({ file, uses: false });
    }
  });
});

describe("the scan detects what it forbids", () => {
  const samples: [string, string][] = [
    ["Node write API", 'import { writeFile } from "node:fs/promises";'],
    ["Node write API", 'import fs from "node:fs"; fs.appendFileSync(p, "x");'],
    ["Node write API", "await fsp.rename(a, b);"],
    ["Node write API", "fs.createWriteStream(p);"],
    ["Node write API", "fs.rmSync(p, { recursive: true });"],
    ["Node write API", "await mkdir(dir);"],
    ["Node write API", "fs.copyFile(a, b, cb);"],
    ["Node write API", "fs.truncate(p, 0, cb);"],
    ["Node write API", "fs.chmodSync(p, 0o600);"],
    ["Node write API", "fs.unlink(p, cb);"],
    ["child_process", 'import { spawn } from "node:child_process";'],
    ["http.request", 'import http from "node:http"; http.request(url);'],
    ["http.request", "https.request(url, cb);"],
    ["imported request from http or https", 'import { request } from "node:https";'],
    ["net.connect", 'import net from "node:net"; net.connect(80);'],
    ["global fetch", 'const r = await fetch("https://example.org");'],
    ["dgram", 'import dgram from "node:dgram";'],
  ];

  it.each(samples)("flags %s in %s", (rule, sample) => {
    expect(findForbidden(sample)).toContain(rule);
  });

  it("does not flag read APIs or prose in comments", () => {
    expect(findForbidden('import { readdir, stat, readFile } from "node:fs/promises"; // never writeFile')).toEqual([]);
    expect(findForbidden("/* mkdir and fetch( are forbidden */ const x = 1;")).toEqual([]);
  });

  it("flags a log call that prints a header, the secret or a signature", () => {
    expect(findLeakyLogging("console.log(req.headers);")).toBe(true);
    expect(findLeakyLogging("console.error(`secret ${secret}`);")).toBe(true);
    expect(findLeakyLogging("process.stderr.write(signature);")).toBe(true);
    expect(findLeakyLogging('console.log("started");')).toBe(false);
  });

  it("flags setAppConfig", () => {
    expect(findSetAppConfig("await api.setAppConfig({});")).toBe(true);
    expect(findSetAppConfig("const x = 1;")).toBe(false);
  });
});
