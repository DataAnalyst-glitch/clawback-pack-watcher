import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { collectPackSources, isPackFileAllowed, packFilePath, readPackSources } from "./urlCollector";

let root: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "pack-watcher-urls-"));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function writePackFile(content: string): Promise<void> {
  const dir = path.join(root, "packages", "packs");
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, "in.json"), content, "utf8");
}

describe("packFilePath", () => {
  it("builds packages/packs/in.json under the checkout with node:path", () => {
    expect(packFilePath(root)).toBe(path.join(root, "packages", "packs", "in.json"));
  });
});

describe("readPackSources: failure statuses", () => {
  it("reports a missing Pack_File with the expected path", async () => {
    const result = await readPackSources(root);
    expect(result).toEqual({
      kind: "failed",
      status: "failed: pack file not found",
      detail: `expected at ${packFilePath(root)}`,
    });
  });

  it("reports an unreadable Pack_File with the OS error message", async () => {
    // A directory at the Pack_File path exists but cannot be read as a file.
    await mkdir(path.join(root, "packages", "packs", "in.json"), { recursive: true });
    const result = await readPackSources(root);
    expect(result.kind).toBe("failed");
    if (result.kind !== "failed") return;
    expect(result.status).toBe("failed: pack file unreadable");
    expect(result.detail).toContain(packFilePath(root));
    expect(result.detail.length).toBeGreaterThan(packFilePath(root).length);
  });

  it("reports a sandbox-denied Pack_File with the path and the denial message", async () => {
    const denied = Object.assign(new Error("EACCES: permission denied, open 'in.json'"), { code: "EACCES" });
    const result = await readPackSources(root, async () => {
      throw denied;
    });
    expect(result).toEqual({
      kind: "failed",
      status: "failed: pack file not readable by the sandbox",
      detail: `${packFilePath(root)}: ${denied.message}`,
    });
  });

  it("reports invalid JSON with the parser error message", async () => {
    await writePackFile("{ not json");
    const result = await readPackSources(root);
    expect(result.kind).toBe("failed");
    if (result.kind !== "failed") return;
    expect(result.status).toBe("failed: pack file invalid JSON");
    expect(result.detail).toContain(packFilePath(root));
  });

  it("reports an empty pack as no sources found", async () => {
    await writePackFile("{}");
    expect(await readPackSources(root)).toEqual({
      kind: "failed",
      status: "failed: no sources found",
      detail: `no url or needs-official-url source in ${packFilePath(root)}`,
    });
  });

  it("reports a pack whose only entries have no url and no needs-official-url status as no sources found", async () => {
    await writePackFile(JSON.stringify({ meta: { status: "ready" }, steps: [] }));
    const result = await readPackSources(root);
    expect(result.kind === "failed" && result.status).toBe("failed: no sources found");
  });
});

describe("readPackSources: success", () => {
  it("returns the Pack_Sources of a pack shaped like the India pack", async () => {
    await writePackFile(
      JSON.stringify({
        meta: { status: "ready" },
        steps: [
          { source: { status: "needs-official-url" } },
          { source: { url: "https://www.pib.gov.in/a" } },
        ],
        contacts: [{ source: { url: "https://www.pib.gov.in/a" } }],
        packetFieldsSource: { status: "needs-official-url" },
      }),
    );
    const result = await readPackSources(root);
    expect(result).toEqual({
      kind: "ok",
      sources: [
        { id: "steps[0].source", status: "needs-official-url" },
        { id: "steps[1].source", url: "https://www.pib.gov.in/a" },
        { id: "contacts[0].source", url: "https://www.pib.gov.in/a" },
        { id: "packetFieldsSource", status: "needs-official-url" },
      ],
    });
  });

  it("accepts a leading byte order mark", async () => {
    await writePackFile("\uFEFF" + JSON.stringify({ steps: [{ source: { url: "https://a.gov.in/" } }] }));
    const result = await readPackSources(root);
    expect(result).toEqual({
      kind: "ok",
      sources: [{ id: "steps[0].source", url: "https://a.gov.in/" }],
    });
  });
});

describe("collectPackSources", () => {
  it("ignores status values other than needs-official-url", () => {
    expect(collectPackSources({ meta: { status: "ready" } })).toEqual([]);
  });
});

describe("packFile setting (task 7.3)", () => {
  it("builds a custom relative path under the checkout", () => {
    expect(packFilePath(root, "data/other.json")).toBe(path.join(root, "data", "other.json"));
  });

  it("reads the custom file", async () => {
    await mkdir(path.join(root, "data"), { recursive: true });
    await writeFile(path.join(root, "data", "other.json"), JSON.stringify({ steps: [{ source: { url: "https://x.gov.in/" } }] }));
    const result = await readPackSources(root, undefined, "data/other.json");
    expect(result).toEqual({ kind: "ok", sources: [{ id: "steps[0].source", url: "https://x.gov.in/" }] });
  });

  it.each(["packages/packs/in.json", "a\\b.json", "./a/b.json", "a/b/../b.json".replace("..", "x")])(
    "allows %s",
    (value) => {
      expect(isPackFileAllowed(value, root)).toBe(true);
    },
  );

  it.each([
    "",
    "   ",
    "C:\\x\\in.json",
    "c:in.json",
    "\\\\server\\share\\in.json",
    "/etc/passwd",
    "\\windows\\x.json",
    "../in.json",
    "a/../../in.json",
    "a\\..\\in.json",
    "..",
    "a\0b",
  ])("rejects %j", (value) => {
    expect(isPackFileAllowed(value, root)).toBe(false);
  });
});
