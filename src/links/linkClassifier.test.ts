import { describe, expect, it } from "vitest";
import { classifyOutcome, notFetchedClassification } from "./linkClassifier";

describe("classifyOutcome", () => {
  it("classifies 2xx as OK and keeps the status code", () => {
    expect(classifyOutcome({ kind: "status", statusCode: 200 })).toEqual({ httpStatus: 200, result: "OK" });
    expect(classifyOutcome({ kind: "status", statusCode: 299 })).toEqual({ httpStatus: 299, result: "OK" });
  });

  it("classifies 3xx as REDIRECT, never OK (Requirement 18.2)", () => {
    expect(classifyOutcome({ kind: "status", statusCode: 301 })).toEqual({ httpStatus: 301, result: "REDIRECT" });
    expect(classifyOutcome({ kind: "status", statusCode: 300 })).toEqual({ httpStatus: 300, result: "REDIRECT" });
    expect(classifyOutcome({ kind: "status", statusCode: 399 })).toEqual({ httpStatus: 399, result: "REDIRECT" });
  });

  it("classifies 4xx and 5xx as BROKEN", () => {
    expect(classifyOutcome({ kind: "status", statusCode: 404 })).toEqual({ httpStatus: 404, result: "BROKEN" });
    expect(classifyOutcome({ kind: "status", statusCode: 503 })).toEqual({ httpStatus: 503, result: "BROKEN" });
  });

  it("classifies any other status code as BROKEN (Requirement 18.4)", () => {
    expect(classifyOutcome({ kind: "status", statusCode: 100 })).toEqual({ httpStatus: 100, result: "BROKEN" });
    expect(classifyOutcome({ kind: "status", statusCode: 600 })).toEqual({ httpStatus: 600, result: "BROKEN" });
  });

  it("classifies a timeout as UNREACHABLE with HTTP status none (Requirement 18.5)", () => {
    expect(classifyOutcome({ kind: "timeout" })).toEqual({ httpStatus: "none", result: "UNREACHABLE" });
  });

  it("classifies a network error as UNREACHABLE with HTTP status none (Requirement 18.5)", () => {
    expect(classifyOutcome({ kind: "network-error" })).toEqual({ httpStatus: "none", result: "UNREACHABLE" });
  });

  it("throws for a status outcome with no status code, so the link checker can isolate it", () => {
    expect(() => classifyOutcome({ kind: "status" })).toThrow(/no integer status code/);
  });
});

describe("notFetchedClassification", () => {
  it("returns NOT FETCHED with HTTP status none (Requirement 17.9)", () => {
    expect(notFetchedClassification()).toEqual({ httpStatus: "none", result: "NOT FETCHED" });
  });
});
