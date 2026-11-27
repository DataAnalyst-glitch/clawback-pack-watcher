import path from "node:path";
import { describe, expect, it } from "vitest";
import { checkoutConfigFile, resolveCheckoutPath } from "./checkoutPath";

const HOME = path.join("fake", "home");
const FILE = checkoutConfigFile(HOME);

function files(content: Record<string, string>) {
  return async (f: string) => {
    if (f in content) return content[f] as string;
    const err = new Error("not found") as NodeJS.ErrnoException;
    err.code = "ENOENT";
    throw err;
  };
}

describe("resolveCheckoutPath", () => {
  it("uses <home>/.kiro/crew/pack-watcher.json", () => {
    expect(FILE).toBe(path.join(HOME, ".kiro", "crew", "pack-watcher.json"));
  });

  it("env wins over the file", async () => {
    const r = await resolveCheckoutPath({
      env: { CLAWBACK_HOUR_PATH: "/from/env" },
      homeDir: HOME,
      readFile: files({ [FILE]: '{"clawbackHourPath":"/from/file"}' }),
    });
    expect(r).toEqual({ configured: true, path: "/from/env", source: "env" });
  });

  it("empty env falls through to the file", async () => {
    const r = await resolveCheckoutPath({
      env: { CLAWBACK_HOUR_PATH: "" },
      homeDir: HOME,
      readFile: files({ [FILE]: '{"clawbackHourPath":"/from/file"}' }),
    });
    expect(r).toEqual({ configured: true, path: "/from/file", source: "file" });
  });

  it("order: env, then Crew app config, then the file, then not configured", async () => {
    const readFile = files({ [FILE]: '{"clawbackHourPath":"/from/file"}' });
    const crewConfigPath = "/from/crew";
    expect(
      await resolveCheckoutPath({ env: { CLAWBACK_HOUR_PATH: "/from/env" }, crewConfigPath, homeDir: HOME, readFile }),
    ).toEqual({ configured: true, path: "/from/env", source: "env" });
    expect(await resolveCheckoutPath({ env: {}, crewConfigPath, homeDir: HOME, readFile })).toEqual({
      configured: true,
      path: "/from/crew",
      source: "crew-config",
    });
    expect(await resolveCheckoutPath({ env: {}, crewConfigPath: "  ", homeDir: HOME, readFile })).toEqual({
      configured: true,
      path: "/from/file",
      source: "file",
    });
    expect(await resolveCheckoutPath({ env: {}, homeDir: HOME, readFile: files({}) })).toEqual({
      configured: false,
      configFile: FILE,
    });
  });

  it("file only", async () => {
    const r = await resolveCheckoutPath({
      env: {},
      homeDir: HOME,
      readFile: files({ [FILE]: '{"clawbackHourPath":"/from/file"}' }),
    });
    expect(r).toEqual({ configured: true, path: "/from/file", source: "file" });
  });

  it("neither source gives not configured with the config file path", async () => {
    const r = await resolveCheckoutPath({ env: {}, homeDir: HOME, readFile: files({}) });
    expect(r).toEqual({ configured: false, configFile: FILE });
  });

  it.each([
    ["invalid JSON", "{not json", "not valid JSON"],
    ["non-string value", '{"clawbackHourPath": 42}', "not a string"],
    ["missing key", "{}", "not a string"],
    ["JSON null", "null", "not a string"],
  ])("%s gives not configured naming the file and the problem", async (_n, content, problem) => {
    const r = await resolveCheckoutPath({ env: {}, homeDir: HOME, readFile: files({ [FILE]: content }) });
    expect(r.configured).toBe(false);
    if (!r.configured) {
      expect(r.configFile).toBe(FILE);
      expect(r.problem).toContain(problem);
    }
  });

  it("unreadable file (not ENOENT) gives not configured with the problem", async () => {
    const r = await resolveCheckoutPath({
      env: {},
      homeDir: HOME,
      readFile: async () => {
        throw Object.assign(new Error("EACCES denied"), { code: "EACCES" });
      },
    });
    expect(r.configured).toBe(false);
    if (!r.configured) expect(r.problem).toContain("could not be read");
  });
});
