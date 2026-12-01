# Design Document

## Overview

The Freshness board is a read-only add-on to Pack_Watcher that shows the Latest_Report in the Crew dashboard. It replaces the superseded `getAppConfig()` plan of `pack-watcher` Requirement 21 with two new artifacts, both built by this spec:

- **Board_Backend** (`dist/board.mjs`): a small Node HTTP server, started by Crew as a Manifest `backend` process, that reads the Report_Directory, parses the Latest_Report, and serves it as JSON over `/apps/clawback-pack-watcher/api/*`.
- **Board_Page** (`ui/page.mjs`): a `ui.pages` ESM bundle that fetches that JSON through `useAppApi()` and renders the Freshness board.

Both components are read-only: neither writes a file, starts a subprocess, nor makes an outbound network request. The Board_Backend never recomputes a freshness verdict or a link result — every status shown is copied from the Report text. This spec adds no new npm dependency; it reuses `esbuild` (already a devDependency, already used by `scripts/build.ts`), `vitest`, and `fast-check`, and extends `scripts/build.ts`, `tests/manifest.test.ts`, and the Read_Only_Guard rather than inventing parallel tooling.

Several points in `requirements.md`'s "Source findings" and "Open Items" are explicitly unconfirmed (the `permissions.api` acceptance at install, which export the host calls for a `ui.pages` bundle, the Node `verifyProxyRequest` helper, Windows backend start-up, and sandboxed directory reads). This design does not guess at them. It builds the straightforward, documented path, marks each open point inline, and relies on `npm run verify:board` plus the owner's install checks (Requirement 8) to close them. Nothing below claims an unconfirmed point is verified.

## Architecture

```mermaid
flowchart TD
    subgraph Crew["Kiro Crew"]
        Gateway["Gateway\n(proxy + signing + health poll)"]
        Page["Board_Page ui.pages bundle\n(served from /apps/.../ui/*)"]
    end

    subgraph Backend["Board_Backend process (dist/board.mjs)"]
        HttpServer["node:http server\n127.0.0.1:PORT"]
        Auth["Proxy_Signature verifier\n(node:crypto, v2 required, fail closed)"]
        Locator["Latest_Report locator\n(readdir + selection)"]
        Parser["Report_Parser\n(pure functions)"]
        Routes["Route handlers\n/health /api/board /api/board/report"]
    end

    ReportDir[("~/.kiro/crew/pack-watcher/reports/*.md\n(written by pack-watcher, read-only here)")]

    Page -- "GET via useAppApi()" --> Gateway
    Gateway -- "GET /api/board* with X-KiroCrew-Proxy-Nonce and -V2" --> HttpServer
    Gateway -- "unsigned GET /health" --> HttpServer
    HttpServer --> Auth --> Routes
    Routes --> Locator --> ReportDir
    Locator --> Parser --> Routes

    classDef ext fill:#eee,stroke:#999;
    class ReportDir ext;
```

### Request flow

1. Crew starts `node dist/board.mjs` with `PORT` and `NODE_ENV=production` set, working directory the installed app root (Requirement 1, Finding 4.1). The process binds `127.0.0.1:<PORT>` and begins answering `GET /health` unsigned and immediately (Requirement 1.4, 1.5, 1.10).
2. The Gateway proxies `/apps/clawback-pack-watcher/api/{path}` as `/api/{path}` to the backend, with the query string kept and `?token=` dropped (Finding 1.9), signing the request with both the v1 header and, per Finding 1.3, `X-KiroCrew-Proxy-Nonce` and `X-KiroCrew-Proxy-V2`. The Board_Backend reads only the v2 headers (Finding 1.5, Requirement 7).
3. The Board_Page calls `useAppApi()` with `GET /apps/clawback-pack-watcher/api/board` (or `/board/report`), never any other method or path (Requirement 6.15).
4. The backend verifies the version 2 Proxy_Signature (Requirement 7) and answers 401 on any failure, then for `/api/board` and `/api/board/report` lists the Report_Directory, selects the Latest_Report (Requirement 3), reads and parses it (Requirement 4), and answers JSON or raw text (Requirement 5).
5. The Board_Page renders the JSON as text-only DOM content (Requirement 6).

## Components and Interfaces

| Module | Path | Responsibility | Pure? |
|---|---|---|---|
| `reportLocator` | `src/board/reportLocator.ts` | List the Report_Directory, select the Latest_Report by file name and type (Req 3.1–3.3, 3.9) | Selection logic is pure (`selectLatestReport(entries)`); the `readdir`/`stat` call is an impure wrapper around it |
| `reportParser` | `src/board/reportParser.ts` | Parse Report Markdown text into `BoardData` or a parse failure (Req 4) | Yes |
| `boardServer` | `src/board/boardServer.ts` | `node:http` request handler: method/path routing, `/health`, `/api/board`, `/api/board/report`, standard headers, error mapping (Req 1.4–1.10, 2.6, 5) | Impure (http, fs); routing/dispatch logic is a thin wrapper over pure helpers |
| `proxyAuth` | `src/board/proxyAuth.ts` | Verify the v2 signature (`X-KiroCrew-Proxy-Nonce`, `X-KiroCrew-Proxy-V2`) with `node:crypto`, fail closed, compare in constant time, keep one process-lifetime replay cache that refuses new nonces when full (Req 7). The v1 header is never read as authentication. | Signature check is pure given `(secret, now, headers, method, rawTarget, body)`; the replay cache and `KIROCREW_PROXY_SECRET`/clock reads are impure state |
| `boardEntry` | `src/board/boardEntry.ts` | Process entry point: read `PORT`, validate it, create the `node:http` server, bind `127.0.0.1`, wire `boardServer` (Req 1.4–1.6) | Impure (entry point) |
| Board_Backend bundle build | `scripts/build.ts` (extended) | `buildBoard(outfile)`: esbuild-bundles `src/board/boardEntry.ts` into one Node-built-ins-only ESM file (Req 1.3) | Build step, not app logic |
| Board_Page component | `src/board/BoardPage.tsx` | React component: fetches Board_Data via `useAppApi()`, renders sections, labels, colors, text-only escaping (Req 6) | Rendering is a pure function of `BoardData`; the fetch call is impure |
| Board_Page bundle build | `scripts/build.ts` (extended) | `buildPage(outfile)`: esbuild-bundles `src/board/BoardPage.tsx` into an ESM file with `react`, `react-dom`, and `@kirocrew/app-sdk` marked external (Req 6.15) | Build step |
| `app.json` manifest additions | `app.json` | `backend` block, `ui.pages` entry, `permissions.api` entry (Req 1.1, 1.2, 1.9, 9.2) | Declarative |
| `scripts/verifyBoard.ts` | `scripts/verifyBoard.ts` | `npm run verify:board`: starts the backend on a free loopback port against a temp Report_Directory holding a copy of `reports/2026-11-28-pack-watch.md`, with a test secret; sends the Requirement 5 paths with a v2 signature (fresh nonce each, computed over the raw Request_Target); checks unsigned and v1-only requests get 401 with no Report data; prints `verify:board: PASS` plus one line per check, or `verify:board: FAIL` and the failed check with a non-zero exit (Req 8.4) | Impure (spawns the built backend, loopback HTTP only) |
| Read_Only_Guard extension | `scripts/guard/readOnlyGuard.ts` (unchanged logic) + new board source-scan test | No guard code changes needed: the board writes nothing, so the existing Workspace_Root check already covers it. A new test scans `src/board/**` for write/network/child_process APIs (Req 2.7) | Test-only addition |
| `tests/manifest.test.ts` extension | `tests/manifest.test.ts` | New `describe` block asserting the board's manifest fields (Req 1.1, 1.2, 1.9, 9.2) | Test-only addition |

### Why a hand-rolled verifier, not a documented SDK call

Finding 1.11 states that `verifyProxyRequest(req, appName, opts)` is documented at the SDK reference page but is not present in the `KiroCrew` repository — only the Python client exists there. Per Requirement 7.1, the Board_Backend therefore implements the v2 check itself with `node:crypto`, following the algorithm Findings 1.3–1.4 read from `proxy_auth.py`. By owner decision it does not implement a v1 path. `npm run verify:board` (Requirement 8.4) is how this gets checked against a real forwarded request after install, closing Open Item 3.

### Board_Backend: method and path routing

```
GET, HEAD /health                -> unsigned, always 200 {"status":"ok"}
every other request              -> v2 signature required first; failure is 401
  non-GET/HEAD method            -> 405, Allow: GET, HEAD (only after a valid signature)
  GET /api/board                 -> Board_Data JSON
  GET /api/board/report          -> raw Report text or 404
  HEAD of the two paths above    -> same status/headers, no body
  any other path                 -> 404 JSON error
```

The pipeline fails closed. `boardServer`'s handler order is: `GET`/`HEAD` on `/health` → answer 200 with no signature (Requirement 7.7); every other request → verify the v2 signature over the raw Request_Target (missing secret, missing or malformed headers, stale timestamp, bad HMAC → 401; Requirement 7.1–7.3, 7.6) → check the nonce against the replay cache (replayed or cache full → 401; Requirement 7.5) → method check (405 with `Allow: GET, HEAD`; Requirement 2.6) → path dispatch → standard headers on every branch (`Cache-Control: no-store`, `X-Content-Type-Options: nosniff`). No file is read before the signature and replay checks pass. A request with an invalid signature never consumes a nonce, because the replay check runs after the HMAC check. A request carrying only a valid v1 `X-KiroCrew-Proxy` header fails at the first check, since the v1 header is not read.

### Board_Page: export shape (unresolved host contract, Open Item 2)

Finding 3.6 states that the KiroCrew source does not show which export a `ui.pages` bundle's host loader calls — a default React component (per `getting-started.md`) or a function named by `mountFunction` (default `"mount"`). This design does not guess. `src/board/BoardPage.tsx` exports:

```typescript
export default function BoardPage(props: BoardPageProps): JSX.Element { /* ... */ }
export function mount(container: Element, props: BoardPageProps): void { /* calls createRoot(container).render(<BoardPage {...props} />) */ }
```

The Manifest's `ui.pages` entry does not set `mountFunction`, so if the host calls the default export directly this works unchanged; if the host instead looks for `mount` (the documented default name), that export is already present. This is a hedge, not a claim that either path is confirmed — `npm run verify:board` cannot exercise a `ui.pages` bundle (it has no browser), so this specific point is closed only by the owner's install check in Requirement 8.3, which the README documents as "does the Board_Page load and show Board_Data". If the install check shows neither export is called, the Manifest's `mountFunction` field is the one-line fix (set it to whichever name the host actually calls), with no change to the bundle's logic.

## Data Models

```typescript
// src/board/types.ts

/** One row of the Freshness_Section table. Values are copied from the Report, never recomputed. */
export interface BoardFreshnessRow {
  kind: string;          // "meta" | "deadline" | "step" | "contact", copied as written
  id: string;
  asOf: string;          // YYYY-MM-DD or "unreadable", copied as written
  daysOld: number | null; // null when the Report cell was "n/a"
  status: string;         // "fresh" | "STALE", copied as written
}

/** One row of the Links_Table. */
export interface BoardLinkRow {
  url: string;
  httpStatus: string;     // the cell text, e.g. "200" or "none"
  result: string;          // "OK" | "REDIRECT" | "BROKEN" | "UNREACHABLE" | "NOT FETCHED"
  locationDisplay: string | null; // null when the cell was "-" and result is not REDIRECT
  usedBy: string[];
}

/** A completed section: status "ok" plus its rows and summary. */
export interface FreshnessSectionOk {
  status: "ok";
  asOfDate: string;
  country: string;
  staleCount: number;
  totalCount: number;
  rows: BoardFreshnessRow[];
}

export interface LinksSectionOk {
  status: "ok";
  counts: { OK: number; REDIRECT: number; BROKEN: number; UNREACHABLE: number; NOT_FETCHED: number; noOfficialPage: number };
  rows: BoardLinkRow[];
  noOfficialPageIds: string[];
}

/** A section whose status began with "failed:" or "skipped:". Shown in place of rows. */
export interface SectionFailed {
  status: string;          // begins with "failed:" or "skipped:"
  message: string;          // the Section_Message, fence lines removed
}

export type FreshnessSection = FreshnessSectionOk | SectionFailed;
export type LinksSection = LinksSectionOk | SectionFailed;

/** The JSON body of GET /api/board. */
export type BoardData =
  | { state: "ok"; fileName: string; runDate: string; generatedAt: string; freshness: FreshnessSection; links: LinksSection }
  | { state: "no-report" }
  | { state: "error"; fileName?: string; reportDirectory?: string; message: string };

/** Result of parsing one Report's Markdown text. */
export type ParseResult =
  | { kind: "ok"; runDate: string; generatedAt: string; freshness: FreshnessSection; links: LinksSection }
  | { kind: "parse-failure"; reason: string; offendingLine?: string };

/** One candidate entry from the Report_Directory listing. */
export interface ReportEntry {
  name: string;
  isFile: boolean;
}
```

`BoardFreshnessRow`, `BoardLinkRow`, `FreshnessSectionOk`, and `LinksSectionOk` are deliberately shaped close to `src/report/types.ts`'s `ReportRow` and `LinkCheckRow` (`src/parser/types.ts`, `src/links/types.ts`) so the round-trip property (below) can compare parser output against the same `RenderInput` values `reportRenderer.ts` already accepts, without a translation layer that could hide a mismatch.

### Report grammar the parser reads

The parser reads exactly the text `renderReport` (`src/report/reportRenderer.ts`) produces (see `reports/2026-11-28-pack-watch.md` for a full example):

```
Report          := Heading "\n\n" Generated ["\n\n" ReportLine] "\n\n" FreshnessStatusLine "\n\n" LinksStatusLine "\n\n" FreshnessSection "\n\n" LinksSection
Heading         := "# Pack Watcher report: " RunDate
Generated       := "Generated: " Timestamp
FreshnessStatusLine := "Freshness_Status: " Status
LinksStatusLine     := "Links_Status: " Status
Status          := "ok" | "failed: " Text | "skipped: " Text
FreshnessSection := "## Freshness" "\n\n" StalenessSentence "\n\n" (FreshnessOk | FailureText)
FreshnessOk     := AsOfSentence "\n\n" SummarySentence "\n\n" FreshnessTable
FreshnessTable  := Header "\n" Separator "\n" Row*
LinksSection    := "## Links" "\n\n" (LinksOk | LinksStatusLine "\n\n" FailureText)
LinksOk         := LinksSummary "\n\n" ... "\n\n" LinksTable "\n\n" "### No official page" "\n\n" NoOfficialList
```

The parser treats the Freshness_Section and the Links_Section as independent: it extracts whichever of the two is `ok` and whichever Section_Message belongs to a failed/skipped section, and a failure in one section never prevents rows from the other being returned (Requirement 4.9). Table cells are read by stripping one layer of backtick code-span delimiters and un-escaping `\|` to `|` (Requirement 4.6), the exact inverse of `reportRenderer.ts`'s `codeSpan`/`escapeCell`.

### Newest-report selection

```typescript
// src/board/reportLocator.ts
const REPORT_NAME = /^(\d{4}-\d{2}-\d{2})-pack-watch(?:-(\d+))?\.md$/;

export interface ReportKey { runDate: string; suffix: number } // suffix 0 for the bare file name

export function parseReportName(name: string): ReportKey | null { /* matches REPORT_NAME, suffix defaults to 0 */ }

/** Pure: picks the maximum by (runDate, suffix), ignoring non-matching or non-file entries. */
export function selectLatestReport(entries: readonly ReportEntry[]): string | null { /* ... */ }
```

`selectLatestReport` never reads a request path, query string, or header (Requirement 3.9); its only inputs are the directory listing. `boardServer` calls it fresh on every request to `/api/board` and `/api/board/report` (Requirement 3.4) — there is no cache field anywhere in the backend's module state.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

PBT applies to the parser, the report locator, the signature verifier, and the read-only/path-safety invariants of the backend: these are pure or clearly-bounded functions with large input spaces (arbitrary Report text, arbitrary directory listings, arbitrary request paths/methods/headers). The Board_Page's visual rendering (labels, colors, layout) is UI presentation and is covered by example/snapshot tests instead (Requirement 6.1–6.10, 6.12, 6.14, 6.15); its text-only / no-HTML-injection guarantee (6.11, 6.13) is still a genuine "for all Report-derived strings" property and is included below. The prework folded several criteria into one underlying property where one check already implies the other (for example, 4.1/4.2/4.5/4.6/4.7/4.12 all reduce to the round-trip property, and 2.2/2.3/2.8 reduce to one read-only invariant).

### Property 1: Report parse/render round trip

*For all* valid `RenderInput` values accepted by `reportRenderer.ts`'s `renderReport` (including Freshness and Links rows, failure/skipped sections, and cell values containing `|`, backticks, and control characters), parsing the rendered text with `reportParser` SHALL produce `BoardData` whose rows, statuses, counts, and Location_Display values equal the values of the original input.

**Validates: Requirements 4.1, 4.2, 4.5, 4.6, 4.7, 4.12, 4.14**

### Property 2: Status and numeric values are copied, never recomputed

*For any* generated Freshness row with an arbitrary combination of status (`fresh`/`STALE`), days-old value (including `n/a`), and asOf date — including combinations a recomputation from asOf and today's date would not produce — `reportParser` SHALL return that row with the same status and the same days-old value (or `null` for `n/a`) exactly as written, never a value derived from asOf or from a threshold.

**Validates: Requirements 4.3, 4.4**

### Property 3: Sections parse independently

*For any* combination of a Freshness_Status (`ok`, or one `failed:` message) and a Links_Status (`ok`, one `skipped:` message, or one `failed:` message), rendering then parsing a Report built from that combination SHALL return the `ok` section's rows (when that section is `ok`) and the other section's status and Section_Message (when that section is not `ok`), regardless of which combination of the two statuses occurs.

**Validates: Requirements 4.8, 4.9**

### Property 4: Deliberately miscounted rows always fail to parse, naming both numbers

*For any* generated valid Report text whose Freshness_Table row count or STALE-row count has been altered to differ from its declared summary values X and Y, `reportParser` SHALL return a parse failure whose message names both the declared and the actual number.

**Validates: Requirements 4.10**

### Property 5: Structurally malformed Report text always fails to parse, naming the first offending line

*For any* generated Report text with the heading line removed, the Freshness_Status or Links_Status line removed, a table row given the wrong number of cells, or a Status_Label replaced with a value outside the Glossary's set, `reportParser` SHALL return a parse failure that identifies the first offending line.

**Validates: Requirements 4.11**

### Property 6: Newest-report selection picks the true maximum, ignoring non-candidates

*For any* generated set of directory entries — valid Report file names with arbitrary Run_Dates and suffixes, non-matching file names, directories, and entries marked as non-files — `selectLatestReport` SHALL return the Report file name whose (Run_Date, suffix) pair is greatest under the rule "Run_Date first, numeric suffix second, no-suffix counts as lowest", or `null` when no entry matches, and SHALL be unaffected by the presence or order of non-candidate entries.

**Validates: Requirements 3.1, 3.2, 3.3, 3.5**

### Property 7: Request path, query string, and headers never influence the selected file

*For any* generated request path, query string, and header set (including path-traversal-like segments and names resembling a Report file) sent with a valid v2 signature, the file name the backend reads SHALL always be the one `selectLatestReport` returns from the real directory listing, and the backend SHALL answer 404 for any path other than `/health`, `/api/board`, and `/api/board/report`, regardless of the query string or other headers sent.

**Validates: Requirements 3.9, 5.4, 5.5**

### Property 8: Every response carries the two fixed safety headers

*For any* generated request (valid or invalid path, any method including GET and HEAD), the backend's response SHALL carry `Cache-Control: no-store` and `X-Content-Type-Options: nosniff`.

**Validates: Requirements 5.7, 5.8**

### Property 9: Non-GET/HEAD methods with a valid signature are rejected without changing state

*For any* generated HTTP method other than `GET` and `HEAD`, and any generated path and body, sent with a valid v2 signature, the backend SHALL answer status 405 with header `Allow: GET, HEAD`, and the contents, names, sizes, and modification times of every file in the Report_Directory SHALL be unchanged after the request.

**Validates: Requirements 2.6**

### Property 10: The backend never changes the Report_Directory, for any sequence of requests

*For any* generated sequence of requests (valid and invalid methods, paths, query strings, and signatures) sent to a running Board_Backend pointed at a temporary Report_Directory, the set of file names, their sizes, their modification times, and their byte contents in that directory SHALL be identical before and after the sequence, and no new entry SHALL exist afterward.

**Validates: Requirements 2.1, 2.2, 2.3, 2.8**

### Property 11: Valid v2 signatures are accepted and any single-field tamper is rejected

*For any* generated `(secret, timestamp within the 60-second window, 32-hex nonce, method, raw Request_Target, body)`, a request signed with the correctly computed v2 HMAC SHALL pass the signature check, and changing any one of the timestamp, nonce, method, Request_Target, body, or HMAC hex string (including moving the timestamp outside the 60-second window or using a timestamp that is not 1 to 12 digits) SHALL cause the request to be rejected with status 401 and a body containing no Report data, no secret, no expected signature, and no echoed request header value.

**Validates: Requirements 7.1, 7.2**

### Property 12: A nonce is accepted once; replaying it always fails

*For any* generated valid v2 request, the first use SHALL be accepted, and a second request that repeats the same nonce (with an otherwise valid, freshly computed signature) SHALL be rejected with 401, for any number of other distinct-nonce requests interleaved between them. A request whose signature is invalid SHALL NOT consume its nonce, so the same nonce with a valid signature is still accepted afterward.

**Validates: Requirements 7.2, 7.5**

### Property 13: A valid v1 header without a valid v2 signature is always rejected

*For any* generated request to any path other than `GET`/`HEAD /health`, carrying a correctly computed `X-KiroCrew-Proxy` v1 header and either no v2 headers or invalid v2 headers, the backend SHALL answer 401 and SHALL serve no Board_Data and no Report text.

**Validates: Requirements 7.2, 7.6**

### Property 14: Missing or malformed nonce or v2 header is always rejected

*For any* generated request to a non-`/health` path whose `X-KiroCrew-Proxy-Nonce` is missing or is not exactly 32 lowercase hex characters, or whose `X-KiroCrew-Proxy-V2` is missing or not of the form `<1-12 digits>:<hex>`, the backend SHALL answer 401 with no Report data.

**Validates: Requirements 7.1, 7.2**

### Property 15: A full replay cache refuses new nonces and never evicts

*For any* replay cache filled to capacity with distinct accepted nonces, a request with a new nonce and an otherwise valid v2 signature SHALL be rejected with 401, and every nonce already in the cache SHALL still be refused on replay (no eviction). The test uses a small injected capacity.

**Validates: Requirements 7.2, 7.5**

### Property 16: /health needs no signature and nothing else is exempt

*For any* generated headers (including none) sent with `GET` or `HEAD /health`, the backend SHALL answer 200 with `{"status":"ok"}` (no body for `HEAD`), whether or not `KIROCREW_PROXY_SECRET` is set. *For any* other method and path pair, and for any request when the secret is missing or empty, the request SHALL be answered 401 unless it is `GET` or `HEAD /health`.

**Validates: Requirements 1.8, 7.3, 7.7**

## Property Test Configuration

- Library: **fast-check**, already a devDependency and already used by `pack-watcher`'s property tests (`vitest.config.ts` includes `src/**/*.test.ts`, so `src/board/*.test.ts` files run alongside existing suites with no config change).
- Each property test runs a minimum of 100 iterations (`fc.assert(fc.property(...), { numRuns: 100 })` or higher), matching the convention in `tests/*.property.test.ts`.
- Each test is tagged with a comment in the form **Feature: freshness-board, Property {number}: {property title}**, following the tagging convention already used by `pack-watcher`'s property tests.
- Properties 10, 12, 13, and 16 need a running server instance per test case rather than a pure function call; they use fast-check's `asyncProperty` against a backend started once per test (temporary Report_Directory, temporary port, `KIROCREW_PROXY_SECRET` set to a fixed test value), which keeps iteration count high while avoiding a fresh process per case. Every request that must pass the signature check carries a fresh nonce and a v2 signature computed over its raw Request_Target.
- Property 15 constructs the verifier with a small injected replay-cache capacity, so the full-cache case runs without sending thousands of requests.

## Error Handling

| Condition | Board_Data / response | Requirement |
|---|---|---|
| `PORT` env missing or not an integer 1–65535 | stderr line naming the problem, process exits non-zero before binding | 1.6 |
| Report_Directory does not exist, or no entry matches the name pattern | `{"state": "no-report"}` | 3.5 |
| Report_Directory cannot be listed (e.g. permission denied) | `{"state": "error", "reportDirectory": "<path>", "message": "<OS error>"}` | 3.6 |
| Latest_Report larger than 1 MiB | `{"state": "error", "fileName": "<name>", "message": "report file too large"}`, file not read | 3.7 |
| Latest_Report cannot be read | `{"state": "error", "fileName": "<name>", "message": "<OS error>"}` | 3.8 |
| `reportParser` returns a parse failure | `{"state": "error", "fileName": "<name>", "message": "<parse failure message>"}` | 4.13 |
| Request method other than GET/HEAD, with a valid v2 signature | 405, header `Allow: GET, HEAD` | 2.6 |
| Path other than `/health`, `/api/board`, `/api/board/report` | 404 JSON error body | 5.4 |
| `GET /api/board/report` with no Latest_Report | 404 | 5.3 |
| Missing, malformed, stale, tampered, or replayed v2 Proxy_Signature or nonce, or a full replay cache | 401 JSON error body, no Report data, no secret, expected signature, or header values | 7.2 |
| Only a valid v1 `X-KiroCrew-Proxy` header, no valid v2 | 401, same body as above | 7.6 |
| `KIROCREW_PROXY_SECRET` missing or empty | 401 to every request except `GET`/`HEAD /health`; one stderr line naming the problem, no secret printed | 7.3 |
| `GET`/`HEAD /health` | 200 `{"status":"ok"}` with no signature, even when the secret is missing | 7.7, 1.8, 1.10 |
| Unexpected error inside a route handler | 500 JSON body with a short message, no stack trace; server keeps serving later requests | 5.6 |

All error branches still carry the two standard headers (`Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, Property 8) and never write a file.

### Open items carried from requirements.md, not resolved by this design

- **Open Item 1 / Finding 3.3** — whether the host accepts `/apps/clawback-pack-watcher/api` in `permissions.api` at install, and whether owner approval is needed: verified only by the owner's install check (Requirement 8.3), not by any test in this repository.
- **Open Item 2 / Finding 3.6** — which export the host calls for a `ui.pages` bundle: this design exports both a default component and a `mount` function as a hedge (see "Board_Page: export shape" above) and defers the actual answer to the owner's install check.
- **Open Item 3** — the Node helper `verifyProxyRequest` is documented but not in the KiroCrew source, so the hand-rolled v2 `node:crypto` verifier is exercised only by this repository's tests against synthetic signatures and by `npm run verify:board` against a signature computed the same way. Neither proves it matches the Gateway byte for byte. Because v2 is required on every request, a mismatch would make the board answer 401 for every real request (it fails closed). The owner closes this at install by opening `/apps/clawback-pack-watcher/api/board` through the Gateway (Requirement 8.2).
- **Open Item 4** — Crew's ability to start `dist/board.mjs` as a Node backend on the owner's native Windows PC is an OWNER check (Requirement 1 criterion 4/6, Finding 4.6): this design follows the documented Node-backend path exactly (type `"node"`, no `package.json` under `dist/`) but a Windows start-up failure, if any, can only be observed by actually starting Crew.
- **Open Item 5** — that `HOME`/`USERPROFILE` reach the spawned backend so `os.homedir()` resolves the real Report_Directory (Finding 4.3) is also an OWNER check: `npm run verify:board` only tests with an explicitly injected home directory, never the owner's real one.
- **Open Item 6** — a disabled app (403) or unreachable backend (502) is produced by the Gateway, not the Board_Backend; this design adds no handling for those cases because the Board_Backend never sees those requests.

## Build Changes

`scripts/build.ts` gains two more exported build functions alongside the existing `buildRun`, and its `isMain` block calls all three:

```typescript
export async function buildBoard(outfile: string): Promise<void> {
  await build({
    absWorkingDir: root,
    entryPoints: ["src/board/boardEntry.ts"],
    outfile,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node20",
    legalComments: "none",
    logLevel: "warning",
    banner: { js: SAME_CREATE_REQUIRE_BANNER },
  });
}

export async function buildPage(outfile: string): Promise<void> {
  await build({
    absWorkingDir: root,
    entryPoints: ["src/board/BoardPage.tsx"],
    outfile,
    bundle: true,
    platform: "browser",
    format: "esm",
    target: "es2020",
    legalComments: "none",
    logLevel: "warning",
    external: ["react", "react-dom", "react-dom/client", "@kirocrew/app-sdk"],
    jsx: "automatic",
  });
}
```

`npm run build` (unchanged script name, `node --import tsx scripts/build.ts`) now produces `dist/run.mjs`, `dist/board.mjs`, and `ui/page.mjs`, all committed, matching the existing convention that `dist/run.mjs` is committed and verified byte-identical to a fresh build (`tests/selfContained.test.ts`). The same byte-identical-rebuild test pattern is extended to `dist/board.mjs` and `ui/page.mjs` (Requirement 1.3's "committed, self-contained bundle").

`package.json` gains one script:

```json
"verify:board": "node --import tsx scripts/verifyBoard.ts"
```

No new dependency is added: `react`/`react-dom`/`@kirocrew/app-sdk` are declared `external` in the esbuild call above, so the Board_Page bundle never bundles them and the repository's `package.json` does not need them as a dependency to build (the host provides them at runtime, per Finding 3.2). `tsconfig.json`'s `include` already covers `src`, so `src/board/**` needs no tsconfig change; `.tsx` support needs `"jsx"` added to `compilerOptions` (currently absent) — this is the one tsconfig change this spec makes, needed because `BoardPage.tsx` is the first `.tsx` file in the repository.

## Manifest Changes (`app.json`)

```jsonc
{
  // ...unchanged pack-watcher fields (name, crons, setup.configSchema, etc.)...
  "backend": {
    "type": "node",
    "entryPoint": "dist/board.mjs"
    // port and healthCheck left at their defaults ("auto", "/health") — Requirement 1.1
    // routes, webOrigin, signedPrincipal intentionally omitted — Requirement 1.2, Findings 2.3, 3.5
  },
  "ui": {
    "entry": "page.mjs", // relative to the app's ui/ folder; without it Crew shows "Agent-only app"
    "pages": [
      {
        "route": "/board",
        "label": "Freshness board",
        "entryPoint": "page.mjs"
        // mountFunction left unset; BoardPage.tsx exports both a default component and `mount`
        // as a hedge. The install check of 2026-12-02 rendered the page with no mountFunction set.
      }
    ]
  },
  "permissions": {
    "mcpTools": ["check_deadlines"],
    "storage": true,
    "cron": true,
    "network": true,
    "api": ["/apps/clawback-pack-watcher/api"]
    // no extra network/storage/cron entry added for the board — Requirement 1.9, Finding 4.2
  }
}
```

`tests/manifest.test.ts` gains a new `describe("board backend and page", ...)` block asserting: `app.backend` equals `{type: "node", entryPoint: "dist/board.mjs"}` with no `port`, `healthCheck`, `routes`, `webOrigin`, or `signedPrincipal` key present; `app.ui.pages` has exactly one entry with `entryPoint: "page.mjs"` and `app.ui.entry` equals `"page.mjs"` (Crew serves `ui/page.mjs`) and only the fields `route`, `label`, `icon`, `iconUrl`, `iconInactiveUrl`, `entryPoint`, `mountFunction` are ever used; `app.permissions.api` equals `["/apps/clawback-pack-watcher/api"]`; and the existing `permissions.network`/`storage`/`cron` values are unchanged from the `pack-watcher` manifest (i.e. the board adds no new permission beyond `api`).

## Read-Only and No-Network Verification (Requirement 2)

Two mechanisms, both extending existing project conventions rather than adding new ones:

1. **Source-scan test** (new file `tests/boardReadOnly.property.test.ts`, example-based part): reads the text of every file under `src/board/` (excluding `.test.ts` files) and asserts it contains none of: `createWriteStream`, and any of `writeFile`, `writeFileSync`, `appendFile`, `appendFileSync`, `rename`, `renameSync`, `unlink`, `unlinkSync`, `rm`, `rmSync`, `mkdir`, `mkdirSync`, `copyFile`, `copyFileSync`, `truncate`, `truncateSync`, `chmod`, `chmodSync` (including their `fs/promises` and `.promise`-suffixed forms) as identifiers, plus no import of `child_process`, `node:child_process`, `http.request`/`https.request` as outbound calls, `net.connect`, `fetch` (global call), or `dgram`. This directly implements Requirement 2.7's named list.
2. **Behavioral property test** (Property 10 above, same file): starts a real `boardEntry`-built server against a temporary Report_Directory seeded with a copy of `reports/2026-11-28-pack-watch.md`, drives it through a generated sequence of requests (including malformed ones), and diffs the directory's file list, sizes, mtimes, and byte contents before and after. This directly implements Requirement 2.8.

Both tests follow the existing pattern in `tests/selfContained.test.ts` of building into a `mkdtemp` directory and spawning the built artifact with `spawnSync`/`spawn`, so no new test infrastructure convention is introduced.

## Testing Strategy

**Dual approach**, matching `pack-watcher`'s existing convention: property tests (fast-check, ≥100 iterations, Properties 1–16 above) cover the parser, the report locator, the signature verifier, and the read-only/path-safety invariants — every module whose behavior must hold across a large input space. Unit tests cover concrete examples and wiring: the committed sample Report's exact row/column counts (Requirement 4.15), each Error Handling table row, the four paths with and without `?token=`, each signed with a v2 signature over its raw Request_Target except `/health`, which is sent unsigned (Requirement 5.10), the Requirement 7.9 signature cases as concrete examples with test secrets only (valid v2, missing v2 header, missing nonce, malformed headers, stale timestamp, tampered Request_Target, tampered body hash, replayed nonce, full replay cache, valid v1 without v2, missing secret; each rejection is a 401 with no Report data), the manifest shape assertions (Requirement 9.2, folded into the `tests/manifest.test.ts` extension), and the `npm run verify:board` script's own PASS/FAIL output (Requirement 8.4).

**Out of scope for PBT, by design:**
- The Board_Page's visual rendering (labels, colors, empty-state text, link-vs-plain-text treatment) is UI presentation, tested with example/snapshot-style assertions against rendered output for a handful of representative `BoardData` values (`state: "ok"` with mixed rows, `"no-report"`, `"error"`, each failed/skipped section). Its text-only / no-HTML-injection guarantee (Requirement 6.11, 6.13) is still covered by a genuine property: *for any* generated `BoardData` where every Report-derived string field contains `<script>`, `"`, `'`, `&`, or `|`, the rendered output contains those characters as visible text and contains no DOM node whose source is `dangerouslySetInnerHTML` or any HTML string built from those values. This is implemented with a DOM-testing library snapshot of `container.innerHTML`/`textContent`, asserting the raw tag text appears literally and no corresponding element was created.
- `npm run verify:board` (Requirement 8.4) is a fixed, scripted integration smoke test, not a function with a meaningful "for all inputs" statement; it is checked by running it and asserting its exact PASS output and exit code, plus one FAIL case per injected failure (wrong secret, tampered signature). Its checks cover the v2-signed `/api/board`, `/api/board/report`, an unknown path, and a non-GET method; an unsigned request and a v1-only request (both expected 401 with no Report data); and an unsigned `/health` (expected 200). It writes only under the OS temp directory and sends requests only to the loopback address.
- The README's install-check documentation (Requirement 8.1, 8.3) and the supersession note (Requirement 9.1) are prose content, not computable; they are reviewed by hand, as `pack-watcher`'s own README sections are.
- The OWNER checks listed under "Open items carried from requirements.md" above are not testable at all from this repository and are not claimed as covered by any test.

## Component-to-Requirement Traceability

| Component | Requirements satisfied |
|---|---|
| `app.json` `backend` block | 1.1, 1.2, 1.7 (resolved via `boardEntry.ts`'s `os.homedir()` call, not the manifest) |
| `app.json` `ui.pages` + `permissions.api` entries | 1.9, 6.15, 9.2 |
| `scripts/build.ts` `buildBoard`/`buildPage` + committed `dist/board.mjs`/`ui/page.mjs`, no `package.json` under `dist/` | 1.3 |
| `src/board/boardEntry.ts` (PORT validation, bind, `os.homedir()`) | 1.4, 1.5, 1.6, 1.7 |
| `src/board/boardServer.ts` `/health` route | 1.8, 1.10 |
| Source-scan test (`tests/boardReadOnly.property.test.ts`) | 2.1, 2.4, 2.5, 2.7 |
| Property 10 (directory-unchanged behavioral test) | 2.2, 2.3, 2.8 |
| Property 9 / `boardServer.ts` method check (after a valid signature) | 2.6 |
| Task-safety / Read_Only_Guard (unchanged, already covers this repo's writes) | 2.9 |
| `src/board/reportLocator.ts` + Property 6 | 3.1, 3.2, 3.3, 3.5 |
| `boardServer.ts` calling the locator fresh per request (no cached field) | 3.4 |
| Error Handling table rows (directory unlistable, file too large, file unreadable) | 3.6, 3.7, 3.8 |
| Property 7 (path/query/header never used to build a file path) | 3.9 |
| Property 1 (round trip), `src/board/reportParser.ts` | 4.1, 4.2, 4.5, 4.6, 4.7, 4.12, 4.14 |
| Property 2 (copy-never-recompute) | 4.3, 4.4 |
| Property 3 (sections parse independently) | 4.8, 4.9 |
| Property 4 (miscounted rows) | 4.10 |
| Property 5 (structurally malformed input) | 4.11 |
| Error Handling table row (parse failure → `state: "error"`) | 4.13 |
| Example test against committed sample report | 4.15 |
| `boardServer.ts` `/api/board`, `/api/board/report` routes | 5.1, 5.2, 5.3 |
| Property 7 (404 for unknown paths) | 5.4 |
| Property 7 (query string ignored) | 5.5 |
| Error Handling table row (500 on unexpected error) | 5.6 |
| Property 8 (standard headers) | 5.7, 5.8 |
| Design note (no blocking I/O; not automatically tested) | 5.9 |
| Example test (four paths, with/without `?token=`) | 5.10 |
| `src/board/BoardPage.tsx` rendering (example/snapshot tests) | 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7, 6.8, 6.9, 6.10, 6.12, 6.14 |
| Text-only / no-HTML-injection property (described under Testing Strategy) | 6.11, 6.13 |
| `BoardPage.tsx` export shape (default + `mount`), `ui.pages` manifest fields, `useAppApi()` GET-only call | 6.15 |
| `src/board/proxyAuth.ts` v2 check + Properties 11, 14 | 7.1, 7.2 |
| Error Handling table row (missing secret) + Property 16 | 7.3 |
| `proxyAuth.ts`'s use of `crypto.timingSafeEqual` (implementation, not test-observable) | 7.4 |
| `src/board/proxyAuth.ts` replay cache + Properties 12, 15 | 7.5 |
| Property 13 (valid v1 without v2 rejected) | 7.6 |
| `boardServer.ts` `/health` exemption + Property 16 | 7.7 |
| `proxyAuth.ts` and `boardServer.ts` log nothing from headers or secret (source-scan test for `console` use of header/secret values; implementation) | 7.8 |
| Properties 11–16 and the example tests listed under Testing Strategy (valid v2, missing v2, missing nonce, malformed, stale, tampered target, tampered body hash, replay, full cache, v1 only, missing secret) | 7.9 |
| README install-check sections (manual, not computable) | 8.1, 8.2, 8.3 |
| `scripts/verifyBoard.ts` | 8.4 |
| Design note in Overview + this spec's scope statement | 9.1 |
| No `setAppConfig()` import in `src/board/**` (covered by source-scan test), `permissions.api` single-entry assertion | 9.2 |
| Sequencing is a process rule, not implemented by code | 9.3, 9.4 |

All requirement criteria are mapped above except the six Open Items, which `requirements.md` itself marks as verify-at-install or owner-only, and the OWNER-only points 8.1–8.3 and 9.1/9.3/9.4, which are documentation or process rules rather than code.
