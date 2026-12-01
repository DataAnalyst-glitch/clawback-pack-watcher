import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const BOARD_SOURCE = /(?:^|[\\/])src[\\/]board[\\/][^\s"]+\.tsx?$/;

function strings(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) for (const item of value) strings(item, out);
  else if (typeof value === "object" && value !== null) for (const item of Object.values(value)) strings(item, out);
  return out;
}

/** The first saved file under src/board/ in the hook's JSON input, as a path relative to `cwd`. */
export function pickBoardFile(raw: string, cwd: string = process.cwd()): string | undefined {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return undefined;
  }
  const hit = strings(data).find((text) => BOARD_SOURCE.test(text));
  if (hit === undefined) return undefined;
  return path.isAbsolute(hit) ? path.relative(cwd, hit) : hit;
}

function main(): void {
  let raw = "";
  try {
    raw = readFileSync(0, "utf8");
  } catch {
    raw = "";
  }
  const file = pickBoardFile(raw);
  if (file === undefined) return;
  // A .cmd file needs a shell on Windows. The file name comes from the hook input and matched a fixed pattern.
  const result = spawnSync("npx.cmd", ["vitest", "related", "--run", JSON.stringify(file)], { stdio: "inherit", shell: true });
  process.exit(result.status ?? 1);
}

const isEntry = process.argv[1] !== undefined && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isEntry) main();