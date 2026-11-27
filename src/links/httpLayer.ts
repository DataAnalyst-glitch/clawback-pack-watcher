import type { HttpOutcome } from "./types";

/** Maximum time for one GET request, from start to the end of the response headers (Requirement 17.10). */
export const LINK_REQUEST_TIMEOUT_MS = 15_000;

/** Maximum number of GET requests in flight at one time (Requirement 17.11). */
export const LINK_CONCURRENCY_LIMIT = 4;

/**
 * The fixed User-Agent sent on every Link_Check request (Requirement 17.3 and 17.4).
 * It names the app and says the request is a read-only weekly check.
 */
export const LINK_USER_AGENT =
  "Pack Watcher/1.0 (read-only weekly check of official links; GET only; no cookies)";

export interface HttpGetOptions {
  /** Maximum time for the response headers. The caller also enforces this limit. */
  timeoutMs: number;
}

/**
 * Sends one GET request and reports what came back. Implementations never follow
 * redirects, never read a response body, and never store cookies.
 */
export interface HttpLayer {
  get(url: string, opts: HttpGetOptions): Promise<HttpOutcome>;
}

/**
 * The real HTTP layer, built on Node's global `fetch`.
 *
 * - Method GET only, no request body, and no headers other than the fixed User-Agent.
 *   Node does not add cookies, Authorization, Proxy-Authorization or Referer.
 * - `redirect: "manual"` so a 3xx response is returned, not followed.
 * - Only the status code and the Location header are read. The body is cancelled,
 *   which closes the connection without downloading it. Set-Cookie is never read.
 * - The AbortController ends the request at `timeoutMs`, measured until headers arrive.
 *
 * Node's fetch joins repeated Location headers into one comma-separated value, so the
 * "first Location header" rule (Requirement 19.13) cannot be applied to repeats here.
 */
export function realHttpLayer(): HttpLayer {
  return {
    async get(url, opts) {
      const controller = new AbortController();
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, opts.timeoutMs);

      let response: Response | undefined;
      try {
        response = await fetch(url, {
          method: "GET",
          redirect: "manual",
          headers: { "User-Agent": LINK_USER_AGENT },
          signal: controller.signal,
        });
        const location = response.headers.get("location");
        const outcome: HttpOutcome = {
          kind: "status",
          statusCode: response.status,
        };
        if (location !== null) outcome.locationHeaderValues = [location];
        return outcome;
      } catch {
        return { kind: timedOut ? "timeout" : "network-error" };
      } finally {
        clearTimeout(timer);
        if (response?.body) {
          await response.body.cancel().catch(() => undefined);
        }
      }
    },
  };
}

/** One scripted reply for a URL in the fake layer. */
export interface ScriptedHttpResponse {
  /** What the request returns. Defaults to a 200 status. */
  outcome?: HttpOutcome;
  /** Simulated delay before the reply, in milliseconds. Defaults to 0. */
  delayMs?: number;
  /** When set, the request rejects with this error after the delay. */
  error?: Error;
}

export interface FakeHttpLayer extends HttpLayer {
  /** Every URL passed to `get`, in call order. Includes requests that later fail. */
  readonly requested: string[];
  /** The highest number of requests in flight at the same time. */
  readonly maxInFlight: number;
}

/**
 * A test double for HttpLayer. It makes no network call. Each URL gets its scripted
 * reply, or `defaultResponse` (a 200 status) when the URL has no script. A delay
 * longer than `timeoutMs` ends as a timeout after `timeoutMs`, as the real layer would.
 */
export function fakeHttpLayer(
  script: Readonly<Record<string, ScriptedHttpResponse>> = {},
  defaultResponse: ScriptedHttpResponse = { outcome: { kind: "status", statusCode: 200 } },
): FakeHttpLayer {
  const scripts = new Map(Object.entries(script));
  const requested: string[] = [];
  let inFlight = 0;
  let maxInFlight = 0;

  return {
    requested,
    get maxInFlight() {
      return maxInFlight;
    },
    async get(url, opts) {
      requested.push(url);
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      try {
        const reply = scripts.get(url) ?? defaultResponse;
        const delay = reply.delayMs ?? 0;
        if (delay > opts.timeoutMs) {
          await sleep(opts.timeoutMs);
          return { kind: "timeout" };
        }
        await sleep(delay);
        if (reply.error) throw reply.error;
        return reply.outcome ?? { kind: "status", statusCode: 200 };
      } finally {
        inFlight -= 1;
      }
    },
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
