import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { selectReportFilename, writeReport } from "../src/report/reportWriter";
import { isInsideWorkspaceRoot, WORKSPACE_ROOT } from "../scripts/guard/readOnlyGuard";

/**
 * Writes are safe (theme e): reports are never overwritten, and the guard
 * allows a path only when it is inside the Workspace_Root.
 * Requirements 8.2, 8.7, 8.8, 11.3, 11.4, 11.6, 11.7, 11.8, 11.9.
 */

const NUM_RUNS = 100;

const dateArb: fc.Arbitrary<string> = fc
  .tuple(
    fc.integer({ min: 2000, max: 2099 }),
    fc.integer({ min: 1, max: 12 }),
    fc.integer({ min: 1, max: 28 }),
  )
  .map(([y, m, d]) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`);

/** Pre-existing names for a date: a random subset of the bare name and -2..-8, plus unrelated noise. */
function existingArb(date: string): fc.Arbitrary<string[]> {
  const candidates = [
    `${date}-pack-watch.md`,
    ...[2, 3, 4, 5, 6, 7, 8].map((n) => `${date}-pack-watch-${n}.md`),
  ];
  return fc.tuple(
    fc.subarray(candidates),
    fc.array(fc.constantFrom("notes.md", "2000-01-01-pack-watch.md", `${date}-pack-watch-1.md`, `${date}-pack-watch.txt`), { maxLength: 3 }),
  ).map(([a, b]) => [...a, ...b]);
}

describe("Feature: pack-watcher, Property 11: Report filename never collides with an existing file", () => {
  // **Validates: Requirements 8.2, 8.7**
  it("selectReportFilename returns the bare name if absent, else the lowest free n >= 2", () => {
    fc.assert(
      fc.property(
        dateArb.chain((d) => fc.tuple(fc.constant(d), existingArb(d))),
        ([date, existing]) => {
          const name = selectReportFilename(date, existing);
          expect(existing).not.toContain(name);
          const set = new Set(existing);
          const bare = `${date}-pack-watch.md`;
          if (!set.has(bare)) {
            expect(name).toBe(bare);
          } else {
            let n = 2;
            while (set.has(`${date}-pack-watch-${n}.md`)) n++;
            expect(name).toBe(`${date}-pack-watch-${n}.md`);
          }
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  // **Validates: Requirements 8.7, 8.8**
  it("writeReport leaves every existing file untouched and creates a new file", async () => {
    await fc.assert(
      fc.asyncProperty(
        dateArb.chain((d) => fc.tuple(fc.constant(d), existingArb(d))),
        async ([date, existing]) => {
          const dir = await fs.mkdtemp(path.join(os.tmpdir(), "pw-writes-"));
          try {
            const unique = [...new Set(existing)];
            for (const f of unique) await fs.writeFile(path.join(dir, f), `old:${f}`, "utf8");
            const res = await writeReport(dir, date, "NEW");
            expect(res.ok).toBe(true);
            if (!res.ok) return;
            expect(unique).not.toContain(res.fileName);
            expect(await fs.readFile(res.filePath, "utf8")).toBe("NEW");
            for (const f of unique) {
              expect(await fs.readFile(path.join(dir, f), "utf8")).toBe(`old:${f}`);
            }
          } finally {
            await fs.rm(dir, { recursive: true, force: true });
          }
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });
});

// ---- Property 25 ----

const ROOT_SEGMENTS = WORKSPACE_ROOT.split("\\").slice(1).map((s) => s.toLowerCase());
const ROOT_DRIVE = WORKSPACE_ROOT.slice(0, 2);

const nameArb = fc.oneof(
  fc.stringMatching(/^[a-zA-Z0-9_-]{1,8}$/),
  fc.constantFrom(
    "clawback-pack-watcher2",
    "clawback-pack-watche",
    "CLAWBACK-PACK-WATCHER",
    "src",
    "Users",
    "ADMIN",
    "Documents",
  ),
);
const stepArb = fc.oneof(
  { weight: 3, arbitrary: nameArb },
  { weight: 2, arbitrary: fc.constant("..") },
  { weight: 1, arbitrary: fc.constant(".") },
);
const sepArb = fc.constantFrom("/", "\\");

function randomCase(s: string): fc.Arbitrary<string> {
  return fc
    .array(fc.boolean(), { minLength: s.length, maxLength: s.length })
    .map((flags) => [...s].map((ch, i) => (flags[i] ? ch.toUpperCase() : ch.toLowerCase())).join(""));
}

/** Join steps with random separators. */
function joinArb(steps: string[]): fc.Arbitrary<string> {
  return fc
    .array(sepArb, { minLength: steps.length, maxLength: steps.length })
    .map((seps) => steps.map((s, i) => (i === 0 ? s : seps[i] + s)).join(""));
}

/** Independent oracle: apply steps to a segment stack, then check the root prefix. */
function oracleInside(start: string[], steps: string[]): boolean {
  const stack = [...start];
  for (const s of steps) {
    if (s === ".") continue;
    if (s === "..") stack.pop();
    else stack.push(s.toLowerCase());
  }
  if (stack.length < ROOT_SEGMENTS.length) return false;
  return ROOT_SEGMENTS.every((seg, i) => stack[i] === seg);
}

const stepsArb = fc.array(stepArb, { maxLength: 8 });

describe("Feature: pack-watcher, Property 25: Guard path containment is sound", () => {
  // **Validates: Requirements 11.3, 11.4, 11.6, 11.7**
  it("relative paths are allowed iff they resolve inside the Workspace_Root", () => {
    fc.assert(
      fc.property(
        stepsArb.filter((s) => s.length > 0).chain((steps) => fc.tuple(fc.constant(steps), joinArb(steps))),
        ([steps, p]) => {
          expect(isInsideWorkspaceRoot(p)).toBe(oracleInside(ROOT_SEGMENTS, steps));
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  // **Validates: Requirements 11.4, 11.6, 11.8**
  it("absolute paths on the root drive, with mixed case and separators, are allowed iff inside", () => {
    const rootNamesArb = fc.tuple(...WORKSPACE_ROOT.split("\\").slice(1).map(randomCase));
    fc.assert(
      fc.property(
        stepsArb,
        randomCase(ROOT_DRIVE),
        rootNamesArb,
        fc.array(sepArb, { minLength: 4, maxLength: 4 }),
        fc.array(sepArb, { minLength: 8, maxLength: 8 }),
        (steps, drive, rootNames, rootSeps, tailSeps) => {
          const rootPart = drive + "\\" + rootNames.map((n, i) => (i === 0 ? n : rootSeps[i] + n)).join("");
          const p = rootPart + steps.map((s, i) => tailSeps[i] + s).join("");
          expect(isInsideWorkspaceRoot(p)).toBe(oracleInside(ROOT_SEGMENTS, steps));
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  // **Validates: Requirements 11.6, 11.9**
  it("UNC, extended-length, device, other-drive and rooted-without-drive paths are never allowed", () => {
    const otherDrive = fc.constantFrom("D:", "E:", "z:", "A:").filter((d) => d.toLowerCase() !== ROOT_DRIVE.toLowerCase());
    const prefixArb = fc.oneof(
      fc.tuple(fc.constantFrom("\\\\", "//", "\\/", "/\\"), nameArb, nameArb).map(([a, h, s]) => `${a}${h}\\${s}`),
      fc.constantFrom("\\\\?\\", "\\\\.\\", "//?/", "//./").map((a) => `${a}${WORKSPACE_ROOT}`),
      fc.constantFrom("\\\\?\\", "\\\\?\\UNC\\").map((a) => `${a}server\\share`),
      otherDrive.map((d) => `${d}\\`),
      fc.constant("\\"),
      fc.constant("/"),
    );
    fc.assert(
      fc.property(prefixArb, stepsArb, (prefix, steps) => {
        const p = prefix + (prefix.endsWith("\\") || prefix.endsWith("/") ? "" : "\\") + steps.join("\\");
        expect(isInsideWorkspaceRoot(p)).toBe(false);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
