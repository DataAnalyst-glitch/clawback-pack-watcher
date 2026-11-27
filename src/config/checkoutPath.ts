import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

export const CHECKOUT_ENV_VAR = "CLAWBACK_HOUR_PATH";

export type CheckoutPathResolution =
  | { configured: true; path: string; source: "env" | "crew-config" | "file" }
  | {
      configured: false;
      /** Full path of the Checkout_Config_File that was consulted. */
      configFile: string;
      /** Set when the file exists but cannot be used. */
      problem?: string;
    };

export interface ResolveCheckoutDeps {
  env?: Record<string, string | undefined>;
  /** `clawbackHourPath` from the Crew app config, when the Gateway returned one. Tried after env. */
  crewConfigPath?: string;
  /** Home directory. Defaults to os.homedir(), never the cwd. */
  homeDir?: string;
  readFile?: (file: string) => Promise<string>;
}

/** `<home>/.kiro/crew/pack-watcher.json`, outside the installed app folder. */
export function checkoutConfigFile(homeDir: string): string {
  return path.join(homeDir, ".kiro", "crew", "pack-watcher.json");
}

/**
 * Resolves the Checkout_Path: env CLAWBACK_HOUR_PATH (non-empty), then the Crew app config
 * value, then the config file,
 * else not configured. Never throws.
 */
export async function resolveCheckoutPath(deps: ResolveCheckoutDeps = {}): Promise<CheckoutPathResolution> {
  const env = deps.env ?? process.env;
  const fromEnv = env[CHECKOUT_ENV_VAR];
  if (fromEnv !== undefined && fromEnv !== "") {
    return { configured: true, path: fromEnv, source: "env" };
  }

  if (deps.crewConfigPath !== undefined && deps.crewConfigPath.trim() !== "") {
    return { configured: true, path: deps.crewConfigPath, source: "crew-config" };
  }

  const configFile = checkoutConfigFile(deps.homeDir ?? os.homedir());
  const read = deps.readFile ?? ((f: string) => fs.readFile(f, "utf8"));

  let text: string;
  try {
    text = await read(configFile);
  } catch (e) {
    if ((e as NodeJS.ErrnoException)?.code === "ENOENT") return { configured: false, configFile };
    return {
      configured: false,
      configFile,
      problem: `the file could not be read: ${e instanceof Error ? e.message : String(e)}`,
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (e) {
    return {
      configured: false,
      configFile,
      problem: `the file is not valid JSON: ${e instanceof Error ? e.message : String(e)}`,
    };
  }

  const value =
    typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>).clawbackHourPath
      : undefined;
  if (typeof value !== "string") {
    return { configured: false, configFile, problem: 'the value of "clawbackHourPath" is missing or not a string' };
  }
  if (value.trim() === "") {
    return { configured: false, configFile, problem: 'the value of "clawbackHourPath" is empty' };
  }
  return { configured: true, path: value, source: "file" };
}
