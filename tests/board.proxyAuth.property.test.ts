import { createHash, createHmac } from "node:crypto";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  createProxyVerifier,
  signV2,
  UNAUTHORIZED_BODY,
  type HeaderBag,
  type VerifyInput,
} from "../src/board/proxyAuth";

const SECRET = "test-secret-not-a-real-crew-secret";
const NOW_MS = 1_800_000_000_000;
const NOW_S = NOW_MS / 1000;
const NONCE_A = "0123456789abcdef0123456789abcdef";
const NONCE_B = "fedcba9876543210fedcba9876543210";
const NUM_RUNS = 100;

const clock = () => NOW_MS;

const arbHex32 = fc.stringMatching(/^[0-9a-f]{32}$/);
const arbSecret = fc.string({ minLength: 1, maxLength: 40 });
const arbMethod = fc.constantFrom("GET", "HEAD", "POST", "PUT", "DELETE", "PATCH", "OPTIONS");
const arbTarget = fc
  .string({ unit: fc.constantFrom(..."/abcxyz019?=&%._-"), minLength: 1, maxLength: 30 })
  .map((s) => `/${s}`);
const arbBody = fc.oneof(fc.constant(""), fc.string({ maxLength: 40 }));
const arbTimestamp = fc.integer({ min: -60, max: 60 }).map((delta) => NOW_S + delta);

interface Signed {
  secret: string;
  ts: number;
  nonce: string;
  method: string;
  target: string;
  body: string;
}

const arbSigned: fc.Arbitrary<Signed> = fc.record({
  secret: arbSecret,
  ts: arbTimestamp,
  nonce: arbHex32,
  method: arbMethod,
  target: arbTarget,
  body: arbBody,
});

function headersFor(s: Signed, overrides: Partial<{ ts: string; nonce: string; v2: string }> = {}): HeaderBag {
  const v2 = overrides.v2 ?? signV2(s.secret, overrides.ts ?? s.ts, s.nonce, s.method, s.target, s.body);
  return { "x-kirocrew-proxy-nonce": overrides.nonce ?? s.nonce, "x-kirocrew-proxy-v2": v2 };
}

function inputFor(s: Signed, headers: HeaderBag = headersFor(s)): VerifyInput {
  return { method: s.method, target: s.target, body: s.body, headers };
}

function freshVerifier(secret: string, capacity?: number) {
  return createProxyVerifier({ secret, now: clock, ...(capacity === undefined ? {} : { replayCapacity: capacity }) });
}

describe("v2 proxy verifier properties", () => {
  it("Property 11: Valid v2 signatures are accepted and any single-field tamper is rejected", () => {
    // Feature: freshness-board, Property 11: Valid v2 signatures are accepted and any single-field tamper is rejected
    const arbTamper = fc.oneof(
      fc.constant({ field: "ts-near" as const }),
      fc.constant({ field: "ts-far" as const }),
      fc.constantFrom("", "abc", "1234567890123", "-5", "1.5").map((bad) => ({ field: "ts-bad" as const, bad })),
      fc.record({ field: fc.constant("nonce" as const), other: arbHex32 }),
      fc.constant({ field: "method" as const }),
      fc.constant({ field: "target" as const }),
      fc.constant({ field: "body" as const }),
      fc.record({ field: fc.constant("hmac" as const), at: fc.nat(63) }),
    );
    fc.assert(
      fc.property(arbSigned, arbTamper, (s, tamper) => {
        // The valid request is accepted.
        expect(freshVerifier(s.secret).verify(inputFor(s))).toEqual({ ok: true });

        let input = inputFor(s);
        switch (tamper.field) {
          case "ts-near": {
            // A different timestamp inside the window keeps the header well formed but changes the signed text.
            const v2 = signV2(s.secret, s.ts, s.nonce, s.method, s.target, s.body).replace(/^\d+/, String(s.ts + 1));
            input = inputFor(s, headersFor(s, { v2 }));
            break;
          }
          case "ts-far": {
            const far = NOW_S + 61 + (s.ts % 1000);
            input = inputFor(s, headersFor(s, { v2: signV2(s.secret, far, s.nonce, s.method, s.target, s.body) }));
            break;
          }
          case "ts-bad": {
            const mac = signV2(s.secret, s.ts, s.nonce, s.method, s.target, s.body).split(":")[1];
            input = inputFor(s, headersFor(s, { v2: `${tamper.bad}:${mac}` }));
            break;
          }
          case "nonce": {
            if (tamper.other === s.nonce) return;
            input = inputFor(s, headersFor(s, { nonce: tamper.other }));
            break;
          }
          case "method":
            input = { ...inputFor(s), method: s.method === "GET" ? "POST" : "GET" };
            break;
          case "target":
            input = { ...inputFor(s), target: `${s.target}x` };
            break;
          case "body":
            input = { ...inputFor(s), body: `${s.body}x` };
            break;
          case "hmac": {
            const [ts, mac] = signV2(s.secret, s.ts, s.nonce, s.method, s.target, s.body).split(":") as [string, string];
            const flipped = mac[tamper.at] === "0" ? "1" : "0";
            const bad = `${mac.slice(0, tamper.at)}${flipped}${mac.slice(tamper.at + 1)}`;
            input = inputFor(s, headersFor(s, { v2: `${ts}:${bad}` }));
            break;
          }
        }
        expect(freshVerifier(s.secret).verify(input).ok).toBe(false);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it("Property 12: A nonce is accepted once; replaying it always fails", () => {
    // Feature: freshness-board, Property 12: A nonce is accepted once; replaying it always fails
    fc.assert(
      fc.property(arbSigned, fc.array(arbHex32, { maxLength: 6 }), (s, others) => {
        const verifier = freshVerifier(s.secret);
        // An invalid signature does not consume the nonce.
        const forged = headersFor(s, { v2: `${s.ts}:${"0".repeat(64)}` });
        expect(verifier.verify(inputFor(s, forged)).ok).toBe(false);

        expect(verifier.verify(inputFor(s))).toEqual({ ok: true });
        for (const nonce of others) {
          if (nonce === s.nonce) continue;
          const other = { ...s, nonce };
          verifier.verify(inputFor(other));
        }
        expect(verifier.verify(inputFor(s))).toEqual({ ok: false, reason: "replayed-nonce" });
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it("Property 14: Missing or malformed nonce or v2 header is always rejected", () => {
    // Feature: freshness-board, Property 14: Missing or malformed nonce or v2 header is always rejected
    const arbBadNonce = fc.oneof(
      fc.constant(undefined),
      fc.string({ maxLength: 40 }).filter((n) => !/^[0-9a-f]{32}$/.test(n)),
      fc.stringMatching(/^[0-9A-F]{32}$/).filter((n) => !/^[0-9a-f]{32}$/.test(n)),
      fc.stringMatching(/^[0-9a-f]{31}$/),
      fc.stringMatching(/^[0-9a-f]{33}$/),
    );
    const arbBadV2 = fc.oneof(
      fc.constant(undefined),
      fc.string({ maxLength: 90 }).filter((v) => !/^\d{1,12}:[0-9a-fA-F]{64}$/.test(v)),
      fc.stringMatching(/^\d{13,15}:[0-9a-f]{64}$/),
      fc.stringMatching(/^\d{1,12}:[0-9a-f]{0,63}$/),
    );
    fc.assert(
      fc.property(arbSigned, arbBadNonce, arbBadV2, fc.constantFrom("nonce", "v2", "both"), (s, badNonce, badV2, which) => {
        const good = headersFor(s);
        const headers: HeaderBag = { ...good };
        if (which === "nonce" || which === "both") {
          if (badNonce === undefined) delete headers["x-kirocrew-proxy-nonce"];
          else headers["x-kirocrew-proxy-nonce"] = badNonce;
        }
        if (which === "v2" || which === "both") {
          if (badV2 === undefined) delete headers["x-kirocrew-proxy-v2"];
          else headers["x-kirocrew-proxy-v2"] = badV2;
        }
        // Skip the case where the generated "bad" value left both headers unchanged and valid.
        if (headers["x-kirocrew-proxy-nonce"] === good["x-kirocrew-proxy-nonce"] && headers["x-kirocrew-proxy-v2"] === good["x-kirocrew-proxy-v2"]) {
          return;
        }
        expect(freshVerifier(s.secret).verify(inputFor(s, headers)).ok).toBe(false);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it("Property 15: A full replay cache refuses new nonces and never evicts", () => {
    // Feature: freshness-board, Property 15: A full replay cache refuses new nonces and never evicts
    fc.assert(
      fc.property(
        arbSigned,
        fc.integer({ min: 1, max: 6 }),
        fc.uniqueArray(arbHex32, { minLength: 7, maxLength: 7 }),
        (s, capacity, nonces) => {
          const verifier = freshVerifier(s.secret, capacity);
          const accepted = nonces.slice(0, capacity);
          for (const nonce of accepted) {
            expect(verifier.verify(inputFor({ ...s, nonce }))).toEqual({ ok: true });
          }
          const fresh = nonces[capacity] as string;
          expect(verifier.verify(inputFor({ ...s, nonce: fresh }))).toEqual({ ok: false, reason: "cache-full" });
          // Every accepted nonce is still remembered, so none was evicted to make room.
          for (const nonce of accepted) {
            expect(verifier.verify(inputFor({ ...s, nonce }))).toEqual({ ok: false, reason: "replayed-nonce" });
          }
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });
});

describe("v2 proxy verifier examples", () => {
  const base: Signed = { secret: SECRET, ts: NOW_S, nonce: NONCE_A, method: "GET", target: "/api/board", body: "" };

  it("accepts a valid v2 signature", () => {
    expect(freshVerifier(SECRET).verify(inputFor(base))).toEqual({ ok: true });
  });

  it("rejects a missing v2 header", () => {
    const headers = headersFor(base);
    delete headers["x-kirocrew-proxy-v2"];
    expect(freshVerifier(SECRET).verify(inputFor(base, headers))).toEqual({ ok: false, reason: "missing-header" });
  });

  it("rejects a missing nonce", () => {
    const headers = headersFor(base);
    delete headers["x-kirocrew-proxy-nonce"];
    expect(freshVerifier(SECRET).verify(inputFor(base, headers))).toEqual({ ok: false, reason: "missing-header" });
  });

  it("rejects malformed headers", () => {
    const verifier = freshVerifier(SECRET);
    const good = headersFor(base);
    expect(verifier.verify(inputFor(base, { ...good, "x-kirocrew-proxy-nonce": "ABC" })).ok).toBe(false);
    expect(verifier.verify(inputFor(base, { ...good, "x-kirocrew-proxy-v2": "nocolon" })).ok).toBe(false);
    expect(verifier.verify(inputFor(base, { ...good, "x-kirocrew-proxy-v2": [String(good["x-kirocrew-proxy-v2"]), "x"] })).ok).toBe(false);
  });

  it("rejects a stale timestamp", () => {
    const stale = { ...base, ts: NOW_S - 61 };
    expect(freshVerifier(SECRET).verify(inputFor(stale))).toEqual({ ok: false, reason: "stale-timestamp" });
    const edge = { ...base, ts: NOW_S - 60, nonce: NONCE_B };
    expect(freshVerifier(SECRET).verify(inputFor(edge))).toEqual({ ok: true });
  });

  it("rejects a tampered Request_Target", () => {
    expect(freshVerifier(SECRET).verify({ ...inputFor(base), target: "/api/board?x=1" })).toEqual({
      ok: false,
      reason: "bad-signature",
    });
  });

  it("rejects a tampered body hash", () => {
    expect(freshVerifier(SECRET).verify({ ...inputFor(base), body: "changed" })).toEqual({
      ok: false,
      reason: "bad-signature",
    });
  });

  it("rejects a replayed nonce", () => {
    const verifier = freshVerifier(SECRET);
    expect(verifier.verify(inputFor(base))).toEqual({ ok: true });
    expect(verifier.verify(inputFor(base))).toEqual({ ok: false, reason: "replayed-nonce" });
  });

  it("refuses a new nonce when the cache is full", () => {
    const verifier = freshVerifier(SECRET, 1);
    expect(verifier.verify(inputFor(base))).toEqual({ ok: true });
    expect(verifier.verify(inputFor({ ...base, nonce: NONCE_B }))).toEqual({ ok: false, reason: "cache-full" });
  });

  it("rejects a valid v1 header with no v2 headers", () => {
    const ts = String(NOW_S);
    const bodyHash = createHash("sha256").update("").digest("hex");
    const mac = createHmac("sha256", SECRET).update(`${ts}:GET:/api/board:${bodyHash}`).digest("hex");
    const headers: HeaderBag = { "x-kirocrew-proxy": `${ts}:${mac}` };
    expect(freshVerifier(SECRET).verify(inputFor(base, headers))).toEqual({ ok: false, reason: "missing-header" });
  });

  it("rejects every request when the secret is missing or empty", () => {
    const missing = createProxyVerifier({ secret: undefined, now: clock });
    const empty = createProxyVerifier({ secret: "", now: clock });
    expect(missing.secretMissing).toBe(true);
    expect(empty.secretMissing).toBe(true);
    expect(missing.verify(inputFor(base))).toEqual({ ok: false, reason: "secret-missing" });
    expect(empty.verify(inputFor(base))).toEqual({ ok: false, reason: "secret-missing" });
    expect(freshVerifier(SECRET).secretMissing).toBe(false);
  });

  it("a rejected request has a body with no Report data, secret, signature or header value", () => {
    expect(JSON.parse(UNAUTHORIZED_BODY)).toEqual({ error: "unauthorized" });
    expect(UNAUTHORIZED_BODY).not.toContain(SECRET);
    expect(UNAUTHORIZED_BODY).not.toContain(NONCE_A);
    expect(UNAUTHORIZED_BODY).not.toMatch(/Pack Watcher|Freshness|state/);
  });
});
