import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

export const UNFILLED_WARNING = "minKiroCrewVersion: not filled";

export interface VersionCheck {
  /** The field is acceptable for the unit-level check (UNFILLED passes with a warning). */
  ok: boolean;
  /** True when the value is a dotted numeric version. */
  filled: boolean;
  /** Warning line to print, if any. */
  warning?: string;
  /** Failure message naming the field and the value. */
  message?: string;
}

export function checkMinKiroCrewVersion(value: unknown): VersionCheck {
  if (value === "UNFILLED") {
    return { ok: true, filled: false, warning: UNFILLED_WARNING };
  }
  if (typeof value === "string" && /^\d+\.\d+\.\d+$/.test(value)) {
    return { ok: true, filled: true };
  }
  return {
    ok: false,
    filled: false,
    message: `minKiroCrewVersion: invalid value ${JSON.stringify(value)}; expected UNFILLED or <major>.<minor>.<patch>`,
  };
}

/** Release gate: only a filled, valid version passes. Returns the exit code. */
export function runCheckRelease(
  appJsonText: string,
  out: (line: string) => void = console.log,
  err: (line: string) => void = console.error,
): number {
  let value: unknown;
  try {
    value = (JSON.parse(appJsonText) as { minKiroCrewVersion?: unknown }).minKiroCrewVersion;
  } catch (e) {
    err(`app.json could not be parsed: ${(e as Error).message}`);
    return 1;
  }
  const result = checkMinKiroCrewVersion(value);
  if (result.message) {
    err(result.message);
    return 1;
  }
  if (result.warning) {
    out(result.warning);
    return 1;
  }
  return 0;
}

const isMain =
  process.argv[1] !== undefined &&
  fileURLToPath(import.meta.url) === process.argv[1];

if (isMain) {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  process.exitCode = runCheckRelease(readFileSync(join(root, "app.json"), "utf8"));
}
