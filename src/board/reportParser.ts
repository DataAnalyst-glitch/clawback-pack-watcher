import type {
  BoardFreshnessRow,
  BoardLinkRow,
  FreshnessSection,
  LinksSection,
  ParseResult,
} from "./types";

const FRESHNESS_LABELS = new Set(["fresh", "STALE"]);
const LINK_LABELS = new Set(["OK", "REDIRECT", "BROKEN", "UNREACHABLE", "NOT FETCHED"]);

const FRESHNESS_HEADER = "| kind | id | asOf | days old | status |";
const LINKS_HEADER = "| URL | HTTP status | result | Location | used by |";
const SEPARATOR_5 = "| --- | --- | --- | --- | --- |";

const HEADING = /^# Pack Watcher report: (\d{4}-\d{2}-\d{2})$/;
const AS_OF = /^The tool reported data as of (\d{4}-\d{2}-\d{2}) for country (.*)\.$/;
const SUMMARY = /^Summary: (\d+) of (\d+) sources are STALE\.$/;
const LINKS_SUMMARY =
  /^Links: (\d+) OK, (\d+) REDIRECT, (\d+) BROKEN, (\d+) UNREACHABLE, (\d+) NOT FETCHED, (\d+) no official page\.$/;
const FENCE_LINE = /^`{3,}$/;

type Failure = Extract<ParseResult, { kind: "parse-failure" }>;

class ParseAbort extends Error {
  constructor(readonly failure: Failure) {
    super(failure.reason);
  }
}

/** Throws a parse failure that names the line number and the line text. */
function fail(reason: string, lineNumber: number, line: string): never {
  throw new ParseAbort({
    kind: "parse-failure",
    reason: `${reason} (line ${lineNumber}: ${line})`,
    offendingLine: line,
  });
}

/**
 * Splits one Markdown table row into cells. A pipe ends a cell unless it follows a backslash
 * (`\|`, which is the renderer's escape for a literal pipe). One space of padding is removed from
 * each side of a cell. Returns null when the line is not a row.
 */
function splitRow(line: string): string[] | null {
  if (!line.startsWith("|")) return null;
  const cells: string[] = [];
  let current = "";
  for (let i = 1; i < line.length; i += 1) {
    const ch = line[i] as string;
    if (ch === "\\" && line[i + 1] === "|") {
      current += "|";
      i += 1;
    } else if (ch === "|") {
      cells.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  if (current !== "") return null;
  return cells.map((cell) => {
    let out = cell;
    if (out.startsWith(" ")) out = out.slice(1);
    if (out.endsWith(" ")) out = out.slice(0, -1);
    return out;
  });
}

/**
 * Reads an inline code span that starts at `start`. The opening run of backticks sets the marker,
 * and the first run of exactly that length closes it. A span the renderer padded (because the text
 * starts or ends with a backtick) loses one space on each side.
 */
function readCodeSpan(text: string, start: number): { value: string; end: number } | null {
  let marker = 0;
  while (text[start + marker] === "`") marker += 1;
  if (marker === 0) return null;
  let i = start + marker;
  while (i < text.length) {
    if (text[i] !== "`") {
      i += 1;
      continue;
    }
    let run = 0;
    while (text[i + run] === "`") run += 1;
    if (run === marker) {
      let body = text.slice(start + marker, i);
      if (body.length >= 2 && body.startsWith(" ") && body.endsWith(" ")) {
        const inner = body.slice(1, -1);
        if (inner.startsWith("`") || inner.endsWith("`")) body = inner;
      }
      return { value: body, end: i + run };
    }
    i += run;
  }
  return null;
}

/** The text of a cell that holds exactly one code span, or the cell text when it holds none. */
function stripCodeSpan(cell: string): string {
  const span = readCodeSpan(cell, 0);
  return span !== null && span.end === cell.length ? span.value : cell;
}

/** The values of a cell that holds code spans separated by ", ". */
function readCodeSpanList(cell: string): string[] {
  const values: string[] = [];
  let pos = 0;
  while (pos < cell.length) {
    const span = readCodeSpan(cell, pos);
    if (span === null) {
      values.push(cell.slice(pos));
      break;
    }
    values.push(span.value);
    pos = span.end;
    if (cell.startsWith(", ", pos)) pos += 2;
  }
  return values;
}

/** Removes the fence lines of fenced blocks and trims blank lines from both ends. */
function sectionMessage(lines: string[]): string {
  const kept: string[] = [];
  let marker: string | null = null;
  for (const line of lines) {
    if (marker === null) {
      if (FENCE_LINE.test(line)) {
        marker = line;
        continue;
      }
    } else if (line === marker) {
      marker = null;
      continue;
    }
    kept.push(line);
  }
  let from = 0;
  let to = kept.length;
  while (from < to && kept[from] === "") from += 1;
  while (to > from && kept[to - 1] === "") to -= 1;
  return kept.slice(from, to).join("\n");
}

/** Index of the first line equal to `target` outside a fenced block, from `from`, or -1. */
function findOutsideFence(lines: string[], from: number, target: string): number {
  let marker: string | null = null;
  for (let i = from; i < lines.length; i += 1) {
    const line = lines[i] as string;
    if (marker === null) {
      if (line === target) return i;
      if (FENCE_LINE.test(line)) marker = line;
    } else if (line === marker) {
      marker = null;
    }
  }
  return -1;
}

function parseFreshnessOk(lines: string[], firstLine: number): FreshnessSection {
  let i = 0;
  const skipBlank = (): void => {
    while (i < lines.length && lines[i] === "") i += 1;
  };
  const at = (index: number): number => firstLine + index;
  skipBlank();
  if ((lines[i] ?? "").startsWith("Staleness comes from")) {
    i += 1;
    skipBlank();
  }
  const asOfLine = lines[i] ?? "";
  const asOf = AS_OF.exec(asOfLine);
  if (asOf === null) fail("Missing or malformed data date line in Freshness section", at(i), asOfLine);
  i += 1;
  skipBlank();
  const summaryLine = lines[i] ?? "";
  const summaryLineNumber = at(i);
  const summary = SUMMARY.exec(summaryLine);
  if (summary === null) fail("Missing or malformed Summary line in Freshness section", summaryLineNumber, summaryLine);
  i += 1;
  skipBlank();
  const headerLine = lines[i] ?? "";
  if (headerLine !== FRESHNESS_HEADER) fail("Missing Freshness table header", at(i), headerLine);
  i += 1;
  const separatorLine = lines[i] ?? "";
  if (separatorLine !== SEPARATOR_5) fail("Missing Freshness table separator", at(i), separatorLine);
  i += 1;

  const rows: BoardFreshnessRow[] = [];
  for (; i < lines.length; i += 1) {
    const line = lines[i] as string;
    if (line === "") continue;
    const cells = splitRow(line);
    if (cells === null) fail("Not a Freshness table row", at(i), line);
    if (cells.length !== 5) fail("Wrong number of cells in Freshness table row", at(i), line);
    const [kind, id, asOfCell, daysCell, status] = cells as [string, string, string, string, string];
    if (!FRESHNESS_LABELS.has(status)) fail("Unknown status label in Freshness table row", at(i), line);
    let daysOld: number | null;
    if (daysCell === "n/a") daysOld = null;
    else if (/^-?\d+$/.test(daysCell)) daysOld = Number(daysCell);
    else fail("Malformed days old value in Freshness table row", at(i), line);
    rows.push({ kind, id, asOf: asOfCell, daysOld, status });
  }

  const declaredStale = Number(summary[1]);
  const declaredTotal = Number(summary[2]);
  const actualStale = rows.filter((row) => row.status === "STALE").length;
  if (rows.length !== declaredTotal) {
    fail(
      `Freshness summary says ${declaredTotal} sources but the table has ${rows.length} rows`,
      summaryLineNumber,
      summaryLine,
    );
  }
  if (actualStale !== declaredStale) {
    fail(
      `Freshness summary says ${declaredStale} STALE but the table has ${actualStale} STALE rows`,
      summaryLineNumber,
      summaryLine,
    );
  }
  return {
    status: "ok",
    asOfDate: asOf[1] as string,
    country: asOf[2] as string,
    staleCount: declaredStale,
    totalCount: declaredTotal,
    rows,
  };
}

function parseLinksOk(lines: string[], firstLine: number): LinksSection {
  const at = (index: number): number => firstLine + index;
  let i = 0;
  while (i < lines.length && lines[i] === "") i += 1;
  const summaryLine = lines[i] ?? "";
  const summary = LINKS_SUMMARY.exec(summaryLine);
  if (summary === null) fail("Missing or malformed Links summary line", at(i), summaryLine);
  while (i < lines.length && lines[i] !== LINKS_HEADER) i += 1;
  if (i >= lines.length) fail("Missing Links table header", at(lines.length - 1), lines[lines.length - 1] ?? "");
  i += 1;
  const separatorLine = lines[i] ?? "";
  if (separatorLine !== SEPARATOR_5) fail("Missing Links table separator", at(i), separatorLine);
  i += 1;

  const rows: BoardLinkRow[] = [];
  for (; i < lines.length && (lines[i] as string).startsWith("|"); i += 1) {
    const line = lines[i] as string;
    const cells = splitRow(line);
    if (cells === null) fail("Not a Links table row", at(i), line);
    if (cells.length !== 5) fail("Wrong number of cells in Links table row", at(i), line);
    const [urlCell, httpStatus, result, locationCell, usedByCell] = cells as [string, string, string, string, string];
    if (!LINK_LABELS.has(result)) fail("Unknown result label in Links table row", at(i), line);
    rows.push({
      url: stripCodeSpan(urlCell),
      httpStatus,
      result,
      locationDisplay: locationCell === "-" && result !== "REDIRECT" ? null : stripCodeSpan(locationCell),
      usedBy: readCodeSpanList(usedByCell),
    });
  }

  while (i < lines.length && lines[i] !== "### No official page") i += 1;
  if (i >= lines.length) fail("Missing No official page heading", at(lines.length - 1), lines[lines.length - 1] ?? "");
  i += 1;
  const noOfficialPageIds: string[] = [];
  for (; i < lines.length; i += 1) {
    const line = lines[i] as string;
    if (line === "" || line === "None.") continue;
    if (!line.startsWith("- ")) fail("Malformed No official page entry", at(i), line);
    const span = readCodeSpan(line, 2);
    noOfficialPageIds.push(span !== null && span.end === line.length ? span.value : line.slice(2));
  }
  return {
    status: "ok",
    counts: {
      OK: Number(summary[1]),
      REDIRECT: Number(summary[2]),
      BROKEN: Number(summary[3]),
      UNREACHABLE: Number(summary[4]),
      NOT_FETCHED: Number(summary[5]),
      noOfficialPage: Number(summary[6]),
    },
    rows,
    noOfficialPageIds,
  };
}

/**
 * Parses the Markdown of one Report into Board_Data parts. Reads exactly the grammar of
 * `renderReport`. Status values and numbers are copied, never recomputed. Each section is parsed
 * on its own, so a failed section never removes the other section's rows.
 */
export function parseReport(text: string): ParseResult {
  try {
    return parseOrThrow(text);
  } catch (error) {
    if (error instanceof ParseAbort) return error.failure;
    throw error;
  }
}

function parseOrThrow(text: string): ParseResult {
  // A Report checked out with CRLF line endings (Windows, autocrlf) reads the same as one with LF.
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const line = (index: number): string => lines[index] ?? "";
  const skipBlank = (index: number): number => {
    let i = index;
    while (i < lines.length && lines[i] === "") i += 1;
    return i;
  };

  const headingIndex = skipBlank(0);
  const heading = HEADING.exec(line(headingIndex));
  if (heading === null) fail("Missing report heading", headingIndex + 1, line(headingIndex));
  let i = skipBlank(headingIndex + 1);
  const generated = /^Generated: (.*)$/.exec(line(i));
  if (generated === null) fail("Missing Generated line", i + 1, line(i));
  i = skipBlank(i + 1);
  if (line(i).startsWith("Report: ")) i = skipBlank(i + 1);
  const freshnessStatusMatch = /^Freshness_Status: (.*)$/.exec(line(i));
  if (freshnessStatusMatch === null) fail("Missing Freshness_Status line", i + 1, line(i));
  const freshnessStatus = freshnessStatusMatch[1] as string;
  if (freshnessStatus !== "ok" && !freshnessStatus.startsWith("failed: ")) {
    fail("Unknown Freshness_Status value", i + 1, line(i));
  }
  i = skipBlank(i + 1);
  const linksStatusMatch = /^Links_Status: (.*)$/.exec(line(i));
  if (linksStatusMatch === null) fail("Missing Links_Status line", i + 1, line(i));
  const linksStatus = linksStatusMatch[1] as string;
  if (linksStatus !== "ok" && !linksStatus.startsWith("failed: ") && !linksStatus.startsWith("skipped: ")) {
    fail("Unknown Links_Status value", i + 1, line(i));
  }
  i = skipBlank(i + 1);
  if (line(i) !== "## Freshness") fail("Missing Freshness heading", i + 1, line(i));
  const freshnessStart = i + 1;
  const linksHeading = findOutsideFence(lines, freshnessStart, "## Links");
  if (linksHeading === -1) fail("Missing Links heading", lines.length, line(lines.length - 1));

  const freshnessLines = lines.slice(freshnessStart, linksHeading);
  const linksLines = lines.slice(linksHeading + 1);

  let freshness: FreshnessSection;
  if (freshnessStatus === "ok") {
    freshness = parseFreshnessOk(freshnessLines, freshnessStart + 1);
  } else {
    const body = freshnessLines[skipBlankIn(freshnessLines)]?.startsWith("Staleness comes from")
      ? freshnessLines.slice(skipBlankIn(freshnessLines) + 1)
      : freshnessLines;
    freshness = { status: freshnessStatus, message: sectionMessage(body) };
  }

  let links: LinksSection;
  if (linksStatus === "ok") {
    links = parseLinksOk(linksLines, linksHeading + 2);
  } else {
    const first = skipBlankIn(linksLines);
    const body = (linksLines[first] ?? "").startsWith("Links_Status:") ? linksLines.slice(first + 1) : linksLines;
    links = { status: linksStatus, message: sectionMessage(body) };
  }

  return {
    kind: "ok",
    runDate: heading[1] as string,
    generatedAt: generated[1] as string,
    freshness,
    links,
  };
}

function skipBlankIn(lines: string[]): number {
  let i = 0;
  while (i < lines.length && lines[i] === "") i += 1;
  return i;
}
