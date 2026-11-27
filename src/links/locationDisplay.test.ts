import { describe, expect, it } from "vitest";
import { locationDisplay } from "./locationDisplay";

describe("locationDisplay", () => {
  it("shows a relative Location value as written, in inline code (Requirement 19.10)", () => {
    expect(locationDisplay("REDIRECT", ["/new/page"])).toBe("`/new/page`");
  });

  it("shows '-' for every result other than REDIRECT (Requirement 19.9)", () => {
    expect(locationDisplay("OK", ["/new/page"])).toBe("-");
    expect(locationDisplay("BROKEN", undefined)).toBe("-");
    expect(locationDisplay("UNREACHABLE", [])).toBe("-");
    expect(locationDisplay("NOT FETCHED", undefined)).toBe("-");
  });

  it("shows '(no Location header)' when the header is absent (Requirement 19.11)", () => {
    expect(locationDisplay("REDIRECT", undefined)).toBe("(no Location header)");
    expect(locationDisplay("REDIRECT", [])).toBe("(no Location header)");
  });

  it("shows '(empty Location header)' for an empty or whitespace-only value (Requirement 19.12)", () => {
    expect(locationDisplay("REDIRECT", [""])).toBe("(empty Location header)");
    expect(locationDisplay("REDIRECT", ["   "])).toBe("(empty Location header)");
  });

  it("shows only the first Location header when several are received (Requirement 19.13)", () => {
    expect(locationDisplay("REDIRECT", ["/first", "/second"])).toBe("`/first`");
  });

  it("shows a value of exactly 200 characters in full (Requirement 19.14)", () => {
    const value = "a".repeat(200);
    expect(locationDisplay("REDIRECT", [value])).toBe(`\`${value}\``);
  });

  it("truncates a 201-character value to 200 characters with the length suffix (Requirement 19.14)", () => {
    const value = "b".repeat(201);
    expect(locationDisplay("REDIRECT", [value])).toBe(
      `\`${"b".repeat(200)} ... (truncated, 201 characters)\``,
    );
  });

  it("escapes '|' as '\\|' so the row keeps its cell structure (Requirement 19.15)", () => {
    expect(locationDisplay("REDIRECT", ["/a|b"])).toBe("`/a\\|b`");
  });

  it("replaces backticks with apostrophes (Requirement 19.15)", () => {
    expect(locationDisplay("REDIRECT", ["/a`b`"])).toBe("`/a'b'`");
  });

  it("replaces control characters with '?' (Requirement 19.15)", () => {
    expect(locationDisplay("REDIRECT", ["/a\tb\r\nc\u007f"])).toBe("`/a?b??c?`");
  });

  it("does not change the value's content beyond the display rules (no resolution or normalization)", () => {
    expect(locationDisplay("REDIRECT", ["https://EXAMPLE.org/./x/../y"])).toBe(
      "`https://EXAMPLE.org/./x/../y`",
    );
  });

  it("returns the same text when called twice on the same input (Requirement 13.22)", () => {
    const input = ["/x|`\u0001".repeat(80)];
    expect(locationDisplay("REDIRECT", input)).toBe(locationDisplay("REDIRECT", input));
  });
});
