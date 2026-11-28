import { createHash, createHmac, timingSafeEqual } from "node:crypto";

/** Window, in seconds, around the current time in which a signature timestamp is accepted. */
export const MAX_CLOCK_SKEW_SECONDS = 60;

/** Default number of nonces the replay cache accepts before it refuses new ones. */
export const DEFAULT_REPLAY_CAPACITY = 65_536;

const NONCE_PATTERN = /^[0-9a-f]{32}$/;
const V2_PATTERN = /^(\d{1,12}):([0-9a-fA-F]{64})$/;

/** The body of every 401 answer. It holds no Report data, secret, signature or header value. */
export const UNAUTHORIZED_BODY = JSON.stringify({ error: "unauthorized" });

export type HeaderBag = Record<string, string | string[] | undefined>;

export interface VerifyInput {
  method: string;
  /** The raw request target as received: path and query, with no `?` when the query is empty. */
  target: string;
  body: Uint8Array | string;
  /** Node lower-cases header names. Only the two version 2 headers are read. */
  headers: HeaderBag;
}

export type RejectReason =
  | "secret-missing"
  | "missing-header"
  | "malformed-header"
  | "stale-timestamp"
  | "bad-signature"
  | "replayed-nonce"
  | "cache-full";

export type VerifyResult = { ok: true } | { ok: false; reason: RejectReason };

export interface ProxyVerifierOptions {
  /** The value of KIROCREW_PROXY_SECRET. Missing or empty makes every verification fail. */
  secret: string | undefined;
  /** Current time in milliseconds. */
  now?: () => number;
  /** Nonces the replay cache holds before it refuses new ones. */
  replayCapacity?: number;
}

export interface ProxyVerifier {
  /** True when the secret is missing or empty, so the server can print one stderr line. */
  readonly secretMissing: boolean;
  verify(input: VerifyInput): VerifyResult;
}

function sha256Hex(body: Uint8Array | string): string {
  return createHash("sha256").update(body).digest("hex");
}

/** The version 2 signature value `<ts>:<hex>` for a request. Used by the verifier and by tests. */
export function signV2(
  secret: string,
  timestamp: number | string,
  nonce: string,
  method: string,
  target: string,
  body: Uint8Array | string = "",
): string {
  const message = `v2:${timestamp}:${nonce}:${method}:${target}:${sha256Hex(body)}`;
  return `${timestamp}:${createHmac("sha256", secret).update(message).digest("hex")}`;
}

function singleHeader(headers: HeaderBag, name: string): string | undefined | null {
  const value = headers[name];
  if (value === undefined) return undefined;
  if (typeof value !== "string") return null;
  return value;
}

/**
 * Builds a verifier for the version 2 Gateway signature. It fails closed on a missing secret and on
 * a missing or malformed header. The version 1 header `X-KiroCrew-Proxy` is never read. The replay
 * cache lives as long as the verifier, runs after the HMAC check and never evicts.
 */
export function createProxyVerifier(options: ProxyVerifierOptions): ProxyVerifier {
  const secret = options.secret;
  const now = options.now ?? Date.now;
  const capacity = options.replayCapacity ?? DEFAULT_REPLAY_CAPACITY;
  const seen = new Set<string>();
  const secretMissing = secret === undefined || secret === "";

  return {
    secretMissing,
    verify(input: VerifyInput): VerifyResult {
      if (secret === undefined || secret === "") return { ok: false, reason: "secret-missing" };

      const nonce = singleHeader(input.headers, "x-kirocrew-proxy-nonce");
      const v2 = singleHeader(input.headers, "x-kirocrew-proxy-v2");
      if (nonce === undefined || v2 === undefined) return { ok: false, reason: "missing-header" };
      if (nonce === null || v2 === null) return { ok: false, reason: "malformed-header" };
      if (!NONCE_PATTERN.test(nonce)) return { ok: false, reason: "malformed-header" };
      const parts = V2_PATTERN.exec(v2);
      if (parts === null) return { ok: false, reason: "malformed-header" };
      const timestamp = parts[1] as string;
      const provided = Buffer.from(parts[2] as string, "hex");

      if (Math.abs(now() / 1000 - Number(timestamp)) > MAX_CLOCK_SKEW_SECONDS) {
        return { ok: false, reason: "stale-timestamp" };
      }

      const expected = Buffer.from(
        signV2(secret, timestamp, nonce, input.method, input.target, input.body).split(":")[1] as string,
        "hex",
      );
      if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
        return { ok: false, reason: "bad-signature" };
      }

      // The replay check runs last, so an invalid signature never consumes a nonce.
      if (seen.has(nonce)) return { ok: false, reason: "replayed-nonce" };
      if (seen.size >= capacity) return { ok: false, reason: "cache-full" };
      seen.add(nonce);
      return { ok: true };
    },
  };
}
