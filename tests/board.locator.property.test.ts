import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { selectLatestReport } from "../src/board/reportLocator";
import type { ReportEntry } from "../src/board/types";

const arbRunDate = fc
  .tuple(fc.integer({ min: 2000, max: 2099 }), fc.integer({ min: 1, max: 12 }), fc.integer({ min: 1, max: 28 }))
  .map(([y, m, d]) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`);

/** A suffix without leading zeros, so no two different names compare equal. Includes values beyond 2^53. */
const arbSuffix = fc.oneof(
  fc.integer({ min: 0, max: 40 }).map(String),
  fc.bigInt({ min: 1n, max: 10n ** 30n }).map(String),
);

interface Candidate {
  name: string;
  runDate: string;
  suffix: bigint | null;
}

const arbCandidate: fc.Arbitrary<Candidate> = fc
  .tuple(arbRunDate, fc.option(arbSuffix, { nil: null }))
  .map(([runDate, suffix]) => ({
    name: suffix === null ? `${runDate}-pack-watch.md` : `${runDate}-pack-watch-${suffix}.md`,
    runDate,
    suffix: suffix === null ? null : BigInt(suffix),
  }));

const NON_MATCHING_NAMES = [
  ".gitkeep",
  "notes.txt",
  "2026-01-01-pack-watch.md.bak",
  "2026-1-1-pack-watch.md",
  "x2026-01-01-pack-watch.md",
  "2026-01-01-pack-watch-.md",
  "2026-01-01-pack-watch-a.md",
  "2026-01-01-pack-watch.MD",
];

const arbNonCandidate: fc.Arbitrary<ReportEntry> = fc.oneof(
  fc.constantFrom(...NON_MATCHING_NAMES).map((name) => ({ name, isFile: true })),
  // A folder, a symbolic link or any other non-file named exactly like a Report.
  arbCandidate.map((c) => ({ name: c.name, isFile: false })),
);

/** The expected winner, found by sorting on (Run_Date, suffix with the bare name lowest). */
function oracle(candidates: Candidate[]): string | null {
  if (candidates.length === 0) return null;
  const sorted = [...candidates].sort((a, b) => {
    if (a.runDate !== b.runDate) return a.runDate < b.runDate ? -1 : 1;
    const sa = a.suffix === null ? -1n : a.suffix;
    const sb = b.suffix === null ? -1n : b.suffix;
    return sa < sb ? -1 : sa > sb ? 1 : 0;
  });
  return sorted[sorted.length - 1]!.name;
}

describe("newest report selection", () => {
  it("Property 6: Newest-report selection picks the true maximum, ignoring non-candidates", () => {
    // Feature: freshness-board, Property 6: Newest-report selection picks the true maximum, ignoring non-candidates
    fc.assert(
      fc.property(
        fc.uniqueArray(arbCandidate, { selector: (c) => c.name, maxLength: 12 }),
        fc.array(arbNonCandidate, { maxLength: 12 }),
        fc.infiniteStream(fc.nat()),
        (candidates, others, order) => {
          // A non-file entry may share a name with a candidate. Only keep those whose name is not a file candidate.
          const fileNames = new Set(candidates.map((c) => c.name));
          const ignorable = others.filter((e) => !(e.isFile && fileNames.has(e.name)));
          const entries: ReportEntry[] = [
            ...candidates.map((c) => ({ name: c.name, isFile: true })),
            ...ignorable,
          ];
          // Shuffle with the generated stream so the order of entries is arbitrary.
          const keyed = entries.map((entry) => ({ entry, key: order.next().value as number }));
          keyed.sort((a, b) => a.key - b.key);
          const shuffled = keyed.map((k) => k.entry);

          expect(selectLatestReport(shuffled)).toBe(oracle(candidates));
          expect(selectLatestReport(entries)).toBe(oracle(candidates));
        },
      ),
      { numRuns: 200 },
    );
  });

  it("returns null when there are no candidates, whatever else is listed", () => {
    expect(selectLatestReport([])).toBeNull();
    expect(selectLatestReport(NON_MATCHING_NAMES.map((name) => ({ name, isFile: true })))).toBeNull();
  });

  it("ranks a -0 suffix above the bare name", () => {
    expect(
      selectLatestReport([
        { name: "2026-01-01-pack-watch-0.md", isFile: true },
        { name: "2026-01-01-pack-watch.md", isFile: true },
      ]),
    ).toBe("2026-01-01-pack-watch-0.md");
  });
});
