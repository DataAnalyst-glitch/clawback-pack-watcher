import path from "node:path";
import { describe, expect, it } from "vitest";
import { pickBoardFile } from "./relatedTests";

const root = path.resolve("some", "checkout");

describe("pickBoardFile", () => {
  it("returns a relative path as given", () => {
    expect(pickBoardFile(JSON.stringify({ tool_input: { path: "src/board/boardView.tsx" } }), root)).toBe("src/board/boardView.tsx");
  });
  it("makes an absolute path relative to the working folder", () => {
    const abs = path.join(root, "src", "board", "reportParser.ts");
    expect(pickBoardFile(JSON.stringify({ file: abs }), root)).toBe(path.join("src", "board", "reportParser.ts"));
  });
  it("finds the path wherever it sits in the input", () => {
    expect(pickBoardFile(JSON.stringify({ a: [{ b: "x" }, { c: "src\\board\\types.ts" }] }), root)).toBe("src\\board\\types.ts");
  });
  it("ignores files outside src/board, other file types, and unusable input", () => {
    expect(pickBoardFile(JSON.stringify({ path: "src/links/linkChecker.ts" }), root)).toBeUndefined();
    expect(pickBoardFile(JSON.stringify({ path: "src/board/notes.md" }), root)).toBeUndefined();
    expect(pickBoardFile("not json", root)).toBeUndefined();
    expect(pickBoardFile("", root)).toBeUndefined();
  });
});