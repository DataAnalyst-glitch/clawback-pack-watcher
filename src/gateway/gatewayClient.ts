import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

/*
 * Small client for the local Kiro Crew Gateway. Endpoints and the cookie format were
 * confirmed against kirocrew_client/client.py: `_auth_cookie_name` and `_cookie_headers`
 * (cookie `mc_token_<port>=<token>`, port of the Gateway URL), `_read_app_secret`,
 * `_exchange_app_token` (POST /api/apps/<name>/token, header X-App-Secret, response
 * {"token"}), `get_app_config` (GET /api/apps/<name>/config) and `send_notification`
 * (POST /api/send-message, body {"text"}).
 *
 * Every error becomes "unavailable" plus one console line. Nothing here throws into the run.
 */

export const APP_NAME = "clawback-pack-watcher";
export const DEFAULT_GATEWAY_PORT = "5476";
export const GATEWAY_TIMEOUT_MS = 5_000;

export interface GatewayRequest {
  method: "GET" | "POST";
  url: string;
  headers: Record<string, string>;
  body?: string;
  timeoutMs: number;
}

export interface GatewayResponse {
  status: number;
  text: string;
}

/** Injected HTTP function. Tests pass a fake; the default uses Node `fetch`. */
export type GatewayHttp = (request: GatewayRequest) => Promise<GatewayResponse>;

/** The three app settings, each present only when the Gateway returned a string. */
export interface CrewAppConfig {
  clawbackHourPath?: string;
  packFile?: string;
  country?: string;
}

export interface GatewayDeps {
  http?: GatewayHttp;
  env?: Record<string, string | undefined>;
  /** Home directory. Defaults to os.homedir(). */
  homeDir?: string;
  readFile?: (file: string) => Promise<string>;
  /** One line per problem. Defaults to console.log. */
  log?: (line: string) => void;
}

export const realGatewayHttp: GatewayHttp = async (request) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), request.timeoutMs);
  try {
    const init: RequestInit = {
      method: request.method,
      headers: request.headers,
      signal: controller.signal,
    };
    if (request.body !== undefined) init.body = request.body;
    const res = await fetch(request.url, init);
    return { status: res.status, text: await res.text() };
  } finally {
    clearTimeout(timer);
  }
};

function describeError(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export class GatewayClient {
  private readonly http: GatewayHttp;
  private readonly env: Record<string, string | undefined>;
  private readonly homeDir: string;
  private readonly readFile: (file: string) => Promise<string>;
  private readonly log: (line: string) => void;
  private token: string | undefined;

  constructor(deps: GatewayDeps = {}) {
    this.http = deps.http ?? realGatewayHttp;
    this.env = deps.env ?? process.env;
    this.homeDir = deps.homeDir ?? os.homedir();
    this.readFile = deps.readFile ?? ((f) => fs.readFile(f, "utf8"));
    this.log = deps.log ?? ((line) => console.log(line));
  }

  /** Gateway port: KIROCREW_PORT when it is a valid port number, else 5476. */
  get port(): string {
    const p = this.env.KIROCREW_PORT?.trim();
    return p !== undefined && /^\d{1,5}$/.test(p) ? p : DEFAULT_GATEWAY_PORT;
  }

  get baseUrl(): string {
    return `http://localhost:${this.port}`;
  }

  private async readSecret(): Promise<string> {
    const fromEnv = this.env.KIROCREW_PROXY_SECRET?.trim();
    if (fromEnv && this.env.KIROCREW_APP_NAME === APP_NAME) return fromEnv;
    const crewHome = this.env.KIROCREW_HOME || path.join(this.homeDir, ".kiro", "crew");
    try {
      return (await this.readFile(path.join(crewHome, "apps", APP_NAME, ".app_secret"))).trim();
    } catch {
      return "";
    }
  }

  /** Exchanges the app secret for a token once. Returns undefined (with a console line) on any problem. */
  private async ensureToken(): Promise<string | undefined> {
    if (this.token !== undefined) return this.token;
    const secret = await this.readSecret();
    if (secret === "") {
      this.log("[gateway] app secret not found; Crew app config and notifications are unavailable");
      return undefined;
    }
    try {
      const res = await this.http({
        method: "POST",
        url: `${this.baseUrl}/api/apps/${encodeURIComponent(APP_NAME)}/token`,
        headers: { "X-App-Secret": secret, "Content-Type": "application/json" },
        timeoutMs: GATEWAY_TIMEOUT_MS,
      });
      if (res.status < 200 || res.status >= 300) {
        this.log(`[gateway] token exchange failed: HTTP ${res.status}`);
        return undefined;
      }
      const data: unknown = JSON.parse(res.text);
      const token =
        typeof data === "object" && data !== null ? (data as Record<string, unknown>).token : undefined;
      if (typeof token !== "string" || token === "") {
        this.log("[gateway] token exchange returned no token");
        return undefined;
      }
      this.token = token;
      return token;
    } catch (e) {
      this.log(`[gateway] token exchange failed: ${describeError(e)}`);
      return undefined;
    }
  }

  private async authed(method: "GET" | "POST", route: string, body?: unknown): Promise<GatewayResponse | undefined> {
    const token = await this.ensureToken();
    if (token === undefined) return undefined;
    const headers: Record<string, string> = { Cookie: `mc_token_${this.port}=${token}` };
    const request: GatewayRequest = { method, url: `${this.baseUrl}${route}`, headers, timeoutMs: GATEWAY_TIMEOUT_MS };
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
      request.body = JSON.stringify(body);
    }
    try {
      const res = await this.http(request);
      if (res.status < 200 || res.status >= 300) {
        this.log(`[gateway] ${method} ${route} failed: HTTP ${res.status}`);
        return undefined;
      }
      return res;
    } catch (e) {
      this.log(`[gateway] ${method} ${route} failed: ${describeError(e)}`);
      return undefined;
    }
  }

  /**
   * Reads the Crew app config. Accepts the object itself or `{config: {...}}`; any other
   * shape and any non-string value is ignored. Returns "unavailable" on any error.
   */
  async getAppConfig(): Promise<CrewAppConfig | "unavailable"> {
    const res = await this.authed("GET", `/api/apps/${encodeURIComponent(APP_NAME)}/config`);
    if (res === undefined) return "unavailable";
    let data: unknown;
    try {
      data = JSON.parse(res.text);
    } catch {
      this.log("[gateway] app config is not valid JSON");
      return "unavailable";
    }
    const isObject = (v: unknown): v is Record<string, unknown> =>
      typeof v === "object" && v !== null && !Array.isArray(v);
    if (!isObject(data)) {
      this.log("[gateway] app config has an unexpected shape");
      return "unavailable";
    }
    const source = isObject(data.config) ? data.config : data;
    const out: CrewAppConfig = {};
    for (const key of ["clawbackHourPath", "packFile", "country"] as const) {
      const v = source[key];
      if (typeof v === "string") out[key] = v;
    }
    return out;
  }

  /** Sends one notification. Returns false (with a console line) on any problem. */
  async sendNotification(text: string): Promise<boolean> {
    const res = await this.authed("POST", "/api/send-message", { text });
    return res !== undefined;
  }
}
