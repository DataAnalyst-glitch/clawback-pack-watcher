import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  GatewayClient,
  type GatewayHttp,
  type GatewayRequest,
  type GatewayResponse,
} from "./gatewayClient";
import { buildNotification } from "./notification";

const HOME = path.join("fake", "home");
const SECRET_FILE = path.join(HOME, ".kiro", "crew", "apps", "clawback-pack-watcher", ".app_secret");
const SECRET = "s3cret-value";

type Handler = (req: GatewayRequest) => GatewayResponse | Promise<GatewayResponse>;

function setup(opts: {
  handler?: Handler;
  env?: Record<string, string | undefined>;
  files?: Record<string, string>;
} = {}) {
  const requests: GatewayRequest[] = [];
  const logs: string[] = [];
  const handler: Handler =
    opts.handler ??
    ((req) => {
      if (req.url.endsWith("/token")) return { status: 200, text: JSON.stringify({ token: "tok123" }) };
      if (req.url.endsWith("/config")) return { status: 200, text: JSON.stringify({ clawbackHourPath: "C:\\x" }) };
      return { status: 200, text: "{}" };
    });
  const http: GatewayHttp = async (req) => {
    requests.push(req);
    return handler(req);
  };
  const files = opts.files ?? { [SECRET_FILE]: `${SECRET}\n` };
  const client = new GatewayClient({
    http,
    env: opts.env ?? {},
    homeDir: HOME,
    readFile: async (f) => {
      if (f in files) return files[f] as string;
      throw Object.assign(new Error("not found"), { code: "ENOENT" });
    },
    log: (l) => logs.push(l),
  });
  return { client, requests, logs };
}

describe("GatewayClient", () => {
  it("exchanges the secret from the file, then sends the cookie mc_token_<port>", async () => {
    const { client, requests } = setup();
    const cfg = await client.getAppConfig();
    expect(cfg).toEqual({ clawbackHourPath: "C:\\x" });
    expect(requests[0]).toMatchObject({
      method: "POST",
      url: "http://localhost:5476/api/apps/clawback-pack-watcher/token",
      timeoutMs: 5000,
    });
    expect(requests[0]!.headers["X-App-Secret"]).toBe(SECRET);
    expect(requests[1]).toMatchObject({
      method: "GET",
      url: "http://localhost:5476/api/apps/clawback-pack-watcher/config",
    });
    expect(requests[1]!.headers.Cookie).toBe("mc_token_5476=tok123");
    expect(requests[1]!.timeoutMs).toBe(5000);
  });

  it("uses KIROCREW_PORT for the URL and the cookie name", async () => {
    const { client, requests } = setup({
      env: { KIROCREW_PORT: "6001" },
    });
    await client.getAppConfig();
    expect(requests[1]!.url).toBe("http://localhost:6001/api/apps/clawback-pack-watcher/config");
    expect(requests[1]!.headers.Cookie).toBe("mc_token_6001=tok123");
  });

  it("prefers KIROCREW_PROXY_SECRET when KIROCREW_APP_NAME matches", async () => {
    const { client, requests } = setup({
      env: { KIROCREW_PROXY_SECRET: "env-secret", KIROCREW_APP_NAME: "clawback-pack-watcher" },
      files: {},
    });
    await client.getAppConfig();
    expect(requests[0]!.headers["X-App-Secret"]).toBe("env-secret");
  });

  it("ignores KIROCREW_PROXY_SECRET for another app name and reads KIROCREW_HOME", async () => {
    const crewHome = path.join("other", "crew");
    const file = path.join(crewHome, "apps", "clawback-pack-watcher", ".app_secret");
    const { client, requests } = setup({
      env: { KIROCREW_PROXY_SECRET: "env-secret", KIROCREW_APP_NAME: "someone-else", KIROCREW_HOME: crewHome },
      files: { [file]: "file-secret" },
    });
    await client.getAppConfig();
    expect(requests[0]!.headers["X-App-Secret"]).toBe("file-secret");
  });

  it("reuses the token for several calls", async () => {
    const { client, requests } = setup();
    await client.getAppConfig();
    await client.sendNotification("hi");
    expect(requests.filter((r) => r.url.endsWith("/token"))).toHaveLength(1);
  });

  it("reads the {config: {...}} shape and ignores non-string values", async () => {
    const { client } = setup({
      handler: (req) =>
        req.url.endsWith("/token")
          ? { status: 200, text: '{"token":"t"}' }
          : { status: 200, text: JSON.stringify({ config: { clawbackHourPath: "P", packFile: 5, country: "US", extra: "x" } }) },
    });
    expect(await client.getAppConfig()).toEqual({ clawbackHourPath: "P", country: "US" });
  });

  it.each([
    ["an array", "[1]"],
    ["a string", '"x"'],
    ["null", "null"],
    ["invalid JSON", "{nope"],
  ])("a bad config shape (%s) is unavailable", async (_n, text) => {
    const { client, logs } = setup({
      handler: (req) => (req.url.endsWith("/token") ? { status: 200, text: '{"token":"t"}' } : { status: 200, text }),
    });
    expect(await client.getAppConfig()).toBe("unavailable");
    expect(logs).toHaveLength(1);
  });

  it("sends the notification as POST /api/send-message with {text}", async () => {
    const { client, requests } = setup();
    expect(await client.sendNotification("hello")).toBe(true);
    const req = requests[1]!;
    expect(req).toMatchObject({ method: "POST", url: "http://localhost:5476/api/send-message" });
    expect(JSON.parse(req.body!)).toEqual({ text: "hello" });
    expect(req.headers.Cookie).toBe("mc_token_5476=tok123");
  });

  describe("error paths never throw and log one line", () => {
    it("secret missing: no HTTP call", async () => {
      const { client, requests, logs } = setup({ files: {} });
      expect(await client.getAppConfig()).toBe("unavailable");
      expect(await client.sendNotification("x")).toBe(false);
      expect(requests).toEqual([]);
      expect(logs.length).toBeGreaterThan(0);
    });

    it("gateway down (connection refused)", async () => {
      const { client, logs } = setup({
        handler: () => {
          throw new Error("ECONNREFUSED");
        },
      });
      expect(await client.getAppConfig()).toBe("unavailable");
      expect(await client.sendNotification("x")).toBe(false);
      expect(logs[0]).toContain("ECONNREFUSED");
    });

    it("token exchange returns 401", async () => {
      const { client, requests, logs } = setup({ handler: () => ({ status: 401, text: "no" }) });
      expect(await client.getAppConfig()).toBe("unavailable");
      expect(requests).toHaveLength(1);
      expect(logs[0]).toContain("401");
    });

    it("token exchange returns bad JSON or no token", async () => {
      for (const text of ["{bad", "{}", '{"token": 3}']) {
        const { client } = setup({ handler: () => ({ status: 200, text }) });
        expect(await client.getAppConfig()).toBe("unavailable");
      }
    });

    it("config call returns 401 or 500", async () => {
      for (const status of [401, 500]) {
        const { client } = setup({
          handler: (req) => (req.url.endsWith("/token") ? { status: 200, text: '{"token":"t"}' } : { status, text: "" }),
        });
        expect(await client.getAppConfig()).toBe("unavailable");
      }
    });

    it("timeout (the HTTP function rejects)", async () => {
      const { client } = setup({
        handler: () => Promise.reject(new Error("The operation was aborted")),
      });
      expect(await client.sendNotification("x")).toBe(false);
    });

    it("notification call fails after a good exchange", async () => {
      const { client, logs } = setup({
        handler: (req) => (req.url.endsWith("/token") ? { status: 200, text: '{"token":"t"}' } : { status: 503, text: "" }),
      });
      expect(await client.sendNotification("x")).toBe(false);
      expect(logs.join("\n")).toContain("503");
    });
  });
});

describe("buildNotification", () => {
  const counts = { OK: 0, REDIRECT: 0, BROKEN: 0, UNREACHABLE: 0, NOT_FETCHED: 0 };
  const links = (over: Partial<typeof counts> = {}, status: string = "ok") =>
    ({ status, rows: [], noOfficialPageIds: [], counts: { ...counts, ...over } }) as never;
  const row = (status: "fresh" | "STALE") => ({ kind: "step", id: "s", asOf: "2026-01-01", daysOld: 1, status }) as const;

  it("is undefined when everything is fine", () => {
    expect(
      buildNotification({ runDate: "2026-03-02", reportFileName: "r.md", rows: [row("fresh")], freshnessStatus: "ok", links: links({ OK: 3 }) }),
    ).toBeUndefined();
  });

  it("states the counts and the report path", () => {
    const text = buildNotification({
      runDate: "2026-03-02",
      reportFileName: "2026-03-02-pack-watch.md",
      rows: [row("STALE"), row("STALE"), row("fresh")],
      freshnessStatus: "ok",
      links: links({ BROKEN: 1, UNREACHABLE: 2, REDIRECT: 3 }),
    });
    expect(text).toBe(
      "Pack Watcher 2026-03-02: 2 STALE, 1 BROKEN, 2 UNREACHABLE, 3 REDIRECT. Report: ~/.kiro/crew/pack-watcher/reports/2026-03-02-pack-watch.md",
    );
  });

  it("each trigger alone sends one", () => {
    const base = { runDate: "d", reportFileName: "r.md", rows: [row("fresh")], freshnessStatus: "ok" };
    expect(buildNotification({ ...base, rows: [row("STALE")], links: links() })).toBeDefined();
    expect(buildNotification({ ...base, links: links({ BROKEN: 1 }) })).toBeDefined();
    expect(buildNotification({ ...base, links: links({ UNREACHABLE: 1 }) })).toBeDefined();
    expect(buildNotification({ ...base, links: links({ REDIRECT: 1 }) })).toBeDefined();
    expect(buildNotification({ ...base, freshnessStatus: "failed: tool unavailable", links: links() })).toContain(
      "Failed: Freshness failed: tool unavailable.",
    );
    expect(buildNotification({ ...base, links: links({}, "failed: pack file not found") })).toContain(
      "Failed: Links failed: pack file not found.",
    );
  });

  it("is one line, under 500 characters, and holds no URL", () => {
    const text = buildNotification({
      runDate: "2026-03-02",
      reportFileName: "x".repeat(2000) + "\n.md",
      rows: [],
      freshnessStatus: "failed: tool error",
      links: links({ BROKEN: 1 }),
    })!;
    expect(text.length).toBeLessThan(500);
    expect(text).not.toMatch(/[\r\n]/);
    expect(text).not.toMatch(/https?:/);
  });
});
