# Implementation Plan: Freshness Board

## Overview

The Freshness board is implemented in TypeScript on Node.js, the language the design uses. It adds a read-only Board_Backend (`dist/board.mjs`) and a Board_Page bundle (`dist/page.mjs`) to the existing Pack Watcher app. Tests use Vitest and fast-check, as in `pack-watcher`. The plan runs in dependency order: types, report locator and parser, v2 proxy verifier, backend server, read-only tests, Board_Page, build changes, manifest, `verify:board`, README, OWNER install checks, final checkpoint.

Choices about tests, owner tasks and scope:

- Property tests follow the `pack-watcher` convention: grouped by theme, not marked optional with `*`, each property its own `fc.assert` inside its task, at least 100 runs, tagged `Feature: freshness-board, Property N: ...`. All 16 design properties are assigned to exactly one task: parser (1.3: P1 to P5), locator (1.4: P6), verifier (2.2: P11, P12, P14, P15), server (3.2: P7, P8, P9, P13, P16), read-only directory (4.2: P10).
- No sub-task is marked optional with `*`, because `pack-watcher` marks only its Freshness board tasks that way and this spec is the board itself. Every task here is required.
- Deviation from the design: the design says "no new dependency". The Board_Page tests and typecheck need `react`, `react-dom` and their types, and a local type shim for `@kirocrew/app-sdk`. Task 5.1 adds `react`, `react-dom`, `@types/react` and `@types/react-dom` as devDependencies only. The Board_Page bundle still marks them external, so nothing is bundled. If the install fails, task 5.1 stops and reports.
- The design says the Read_Only_Guard code needs no change because the board writes nothing. Task 7.2 adds guard tests that confirm this for the new files, and changes the guard only if a test fails.
- Tasks labelled OWNER need the owner. An agent MUST NOT run them. Each lists the commands, files and the result the owner reports back. Each of the five open items stays open until the owner reports. No agent task, test, README line or document may claim an open item as verified.
- No implementation task depends on an OWNER result. Only the final release check (11.2) uses them.
- This spec edits no file under `.kiro/specs/pack-watcher/`. The supersession of Requirement 21 is recorded by the owner (Requirement 9.4).
- Repository rules apply to every task: run `npm test` and `npm run typecheck` after each task and stop on failure, never run git, write nothing outside the repository, and append one line to `docs/kiro-journal.md` per task (the orchestrator appends it for sub-agent runs).
- Checkpoints are sub-tasks (4.3, 11.1).

## Tasks

- [x] 1. Types, report locator and report parser
  - [x] 1.1 Add board types, enable JSX, and implement the report locator
    - Create `src/board/types.ts` with the data models from the design (BoardFreshnessRow, BoardLinkRow, FreshnessSectionOk, LinksSectionOk, SectionFailed, FreshnessSection, LinksSection, BoardData, ParseResult, ReportEntry).
    - Add `"jsx": "react-jsx"` to `compilerOptions` in `tsconfig.json` (the only tsconfig change). Do not change anything else in it.
    - Create `src/board/reportLocator.ts` with `parseReportName`, the pure `selectLatestReport(entries)` (Run_Date first, numeric suffix second, no suffix lowest, ignore non-files and non-matching names), and an impure wrapper that lists the Report_Directory from `os.homedir()` (injectable home), reads metadata, and returns the three error shapes: no-report (missing directory or no match), listing failure with the path and OS message, file larger than 1 MiB (not read), unreadable file. It uses read operations only and never creates the directory. File names come from the listing only.
    - Add example tests with a temporary directory: each error row, a directory that does not exist (and is not created), `.gitkeep`, a folder named like a Report, suffix ordering `-2` before `-10`.
    - _Requirements: 1.7, 2.1, 2.3, 3.1, 3.2, 3.3, 3.5, 3.6, 3.7, 3.8, 3.9_

  - [x] 1.2 Implement the report parser
    - Create `src/board/reportParser.ts`, a pure function from Report Markdown to `ParseResult`, reading exactly the grammar of `src/report/reportRenderer.ts` (read it and `reports/2026-11-28-pack-watch.md` first). Extract Run_Date, the `Generated:` time, Freshness_Status, Links_Status, the Freshness summary and rows, the Links summary counts, Links_Table rows and the ids under `### No official page`.
    - Copy status, days old and asOf as written. `n/a` becomes null. Never compute an age, status or threshold. Strip one layer of code-span delimiters and turn `\|` into `|`. A `-` Location on a non-REDIRECT row becomes null.
    - Parse each section independently. For a status that is not `ok`, return the status and Section_Message (fence lines removed) and no rows. A failure in one section never removes the other section's rows.
    - Return a parse failure naming both numbers when the row count differs from Y or the STALE count differs from X, and naming the first offending line for a missing heading or status line, a wrong cell count, or a Status_Label outside the Glossary set.
    - Add an example test that parses the committed `reports/2026-11-28-pack-watch.md` and checks 10 Freshness rows, 5 Links_Table rows, 1 REDIRECT row with its Location_Display and 10 ids under "No official page". Add example tests for a failed Freshness section, a skipped Links section, and each parse-failure message.
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 4.9, 4.10, 4.11, 4.12, 4.15_

  - [x] 1.3 Write the parser property tests (theme: parser)
    - In `tests/board.parser.property.test.ts`, generate `RenderInput` values accepted by `renderReport` (including cells with `|`, backticks and control characters) and use `renderReport` as the oracle.
    - **Property 1: Report parse/render round trip**
    - **Property 2: Status and numeric values are copied, never recomputed**
    - **Property 3: Sections parse independently**
    - **Property 4: Deliberately miscounted rows always fail to parse, naming both numbers**
    - **Property 5: Structurally malformed Report text always fails to parse, naming the first offending line**
    - **Validates: Requirements 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 4.9, 4.10, 4.11, 4.12, 4.14**

  - [x] 1.4 Write the locator property test (theme: newest report)
    - In `tests/board.locator.property.test.ts`, generate directory listings with valid names, non-matching names, folders and non-file entries in any order.
    - **Property 6: Newest-report selection picks the true maximum, ignoring non-candidates**
    - **Validates: Requirements 3.1, 3.2, 3.3, 3.5**

- [x] 2. Version 2 proxy verifier
  - [x] 2.1 Implement the proxy verifier
    - Create `src/board/proxyAuth.ts` with `node:crypto` only. Verify `X-KiroCrew-Proxy-Nonce` (exactly 32 lowercase hex) and `X-KiroCrew-Proxy-V2` (`<1-12 digits>:<hex>`), a timestamp within 60 seconds, and `hmac_sha256(secret, "v2:<ts>:<nonce>:<method>:<Request_Target>:<sha256(body)>")` over the raw Request_Target, compared with `crypto.timingSafeEqual`.
    - Fail closed: a missing or empty secret, a missing or malformed header, a stale timestamp or a bad HMAC all reject. Never read `X-KiroCrew-Proxy` (v1) as authentication.
    - Keep one replay cache for the process lifetime with an injectable capacity. It runs after the HMAC check, so an invalid signature never consumes a nonce. When full, it refuses new nonces and never evicts.
    - Inject the secret and the clock. Log nothing from headers or the secret. When the secret is missing, expose a flag so the server prints one stderr line that says the secret is missing, with no secret value.
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.8_

  - [x] 2.2 Write the verifier property and example tests (theme: v2 signatures)
    - In `tests/board.proxyAuth.property.test.ts`, use test secrets only.
    - **Property 11: Valid v2 signatures are accepted and any single-field tamper is rejected**
    - **Property 12: A nonce is accepted once; replaying it always fails**
    - **Property 14: Missing or malformed nonce or v2 header is always rejected**
    - **Property 15: A full replay cache refuses new nonces and never evicts** (small injected capacity)
    - Add example tests for: valid v2, missing v2 header, missing nonce, malformed headers, stale timestamp, tampered Request_Target, tampered body hash, replayed nonce, full cache, valid v1 without v2, missing secret. Each rejection is checked for a body with no Report data.
    - **Validates: Requirements 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.9**

- [x] 3. Board backend server and JSON endpoints
  - [x] 3.1 Implement the board server and entry point
    - Create `src/board/boardServer.ts`, a `node:http` handler with this order: unsigned `GET`/`HEAD /health` (200 `{"status":"ok"}`, no body for HEAD, independent of the Report_Directory and the secret); every other request verified with `proxyAuth` (401 JSON body with no Report data, no secret, no expected signature, no header values); method check (405 with `Allow: GET, HEAD`); path dispatch for `GET /api/board` (Board_Data JSON), `GET /api/board/report` (raw text, 404 when no Latest_Report) and 404 JSON for any other path. HEAD returns the same status and headers without a body.
    - Ignore the query string. Locate and read the Latest_Report on every request, with no cache field. Map unexpected errors to a 500 JSON body with a short message and no stack, and keep serving. Put `Cache-Control: no-store` and `X-Content-Type-Options: nosniff` on every response, error branches included.
    - Build Board_Data per Requirement 5.2 from `reportLocator` and `reportParser`, with `state` `ok`, `no-report` or `error`.
    - Create `src/board/boardEntry.ts`: read `PORT`, exit non-zero with one stderr line when it is missing or not an integer from 1 to 65535, otherwise bind `127.0.0.1` only. Read the secret from `KIROCREW_PROXY_SECRET`. Make the home directory, secret, clock and cache capacity injectable for tests.
    - _Requirements: 1.4, 1.5, 1.6, 1.8, 1.10, 2.6, 3.4, 3.9, 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 5.8, 5.9, 7.2, 7.3, 7.7_

  - [x] 3.2 Write the server property tests (theme: request handling)
    - In `tests/board.server.property.test.ts`, start one server per test (temporary Report_Directory seeded from `reports/2026-11-28-pack-watch.md`, temporary loopback port, fixed test secret) and use `fc.asyncProperty`. Sign each request with a fresh nonce over its raw Request_Target.
    - **Property 7: Request path, query string, and headers never influence the selected file**
    - **Property 8: Every response carries the two fixed safety headers**
    - **Property 9: Non-GET/HEAD methods with a valid signature are rejected without changing state**
    - **Property 13: A valid v1 header without a valid v2 signature is always rejected**
    - **Property 16: /health needs no signature and nothing else is exempt**
    - **Validates: Requirements 1.8, 2.6, 3.9, 5.4, 5.5, 5.7, 5.8, 7.2, 7.3, 7.6, 7.7**

  - [x] 3.3 Write the server example tests
    - In `src/board/boardServer.test.ts`: each row of the design's Error Handling table (no-report, unlistable directory, file too large, unreadable file, parse failure, 404, 405, 500 that keeps serving), `PORT` validation exit codes (missing, `0`, `65536`, `abc`), loopback-only binding, and the paths of Requirement 5 criteria 1 to 4 once as the Gateway forwards them and once with `?token=x`, each signed over its raw Request_Target (except `/health`), checking status codes and content types. Also check that Board_Data changes on the next request after a newer Report is added.
    - _Requirements: 1.5, 1.6, 3.4, 3.5, 3.6, 3.7, 3.8, 4.13, 5.1, 5.2, 5.3, 5.4, 5.6, 5.10_

- [x] 4. Read-only guarantees
  - [x] 4.1 Add the read-only source-scan test
    - In `tests/boardReadOnly.test.ts`, read every non-test file under `src/board/` and fail if it uses a Node write API (`createWriteStream`, `writeFile`, `appendFile`, `rename`, `unlink`, `rm`, `mkdir`, `copyFile`, `truncate`, `chmod`, with their sync, `fs/promises` and promise forms), imports `child_process`, or uses `http.request`, `https.request`, `net.connect`, global `fetch` or `dgram`. Add a second check that no `console` call in `src/board/` prints a header, the secret or a signature, and a third that `src/board/**` has no `setAppConfig` use.
    - Prove the scan works: add a negative test that scans small in-memory samples containing each forbidden API and expects a hit.
    - _Requirements: 2.1, 2.2, 2.4, 2.5, 2.7, 7.8, 9.2_

  - [x] 4.2 Write the unchanged-directory property test (theme: directory never changes)
    - In `tests/boardReadOnly.property.test.ts`, run a real server against a temporary Report_Directory and a generated sequence of requests (valid and invalid methods, paths, query strings, signatures). Compare file names, sizes, mtimes and bytes before and after, and check that no entry was added. Add an example that a missing Report_Directory is still missing after requests.
    - **Property 10: The backend never changes the Report_Directory, for any sequence of requests**
    - **Validates: Requirements 2.1, 2.2, 2.3, 2.8**

  - [x] 4.3 Checkpoint - Ensure all tests pass
    - Ensure all tests pass, ask the user if questions arise.

- [x] 5. Board_Page
  - [x] 5.1 Implement the Board_Page component
    - Add devDependencies `react`, `react-dom`, `@types/react`, `@types/react-dom` (no runtime dependency, lockfile updated so `npm ci` works). Add a local type shim `src/board/appSdk.d.ts` for `@kirocrew/app-sdk` covering only `useAppApi`.
    - Create `src/board/BoardPage.tsx` with a default export `BoardPage` and a named export `mount(container, props)` (both, as the design hedges, with no claim about which the host calls). It fetches `/apps/clawback-pack-watcher/api/board` with `GET` only through `useAppApi()`.
    - Render: Run_Date, generation time, a link labelled with the file name to `/apps/clawback-pack-watcher/api/board/report`, the Freshness summary and Links counts above their tables, one row per Freshness row and per Links row, the Status_Label as text on every row plus a colour (green `fresh`/`OK`, red `STALE`/`BROKEN`/`UNREACHABLE`, amber `REDIRECT`, neutral `NOT FETCHED`) with at least 4.5:1 contrast, REDIRECT rows with HTTP status and Location_Display as plain text (never a link), the empty message "No report yet. The first run is Monday 09:00, this computer's local time.", a failed or skipped section's status and Section_Message in place of its rows while the other section still shows, and "Latest report could not be read" with the file name and error for `state` `error`.
    - Render every Report-derived value as text only. No `dangerouslySetInnerHTML`, no form or button, no external script, stylesheet, font, image or frame, and no request other than that `GET`. Keep colours and labels in a pure, exported mapping so tests can check them.
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7, 6.8, 6.9, 6.10, 6.11, 6.12, 6.14, 6.15_

  - [x] 5.2 Write the Board_Page tests
    - In `tests/board.page.test.tsx` (include `.tsx` in `vitest.config.ts` only if it is not already matched), render with `react-dom/server` `renderToStaticMarkup` and check: labels and colours for each Status_Label, the 4.5:1 contrast of every colour pair (computed in the test), the three states, a failed section next to an `ok` section, Location_Display as plain text, and the link to the report route.
    - Add the text-only property: for generated Board_Data where every Report-derived field contains `<script>`, `"`, `'`, `&` and `|`, the output contains those characters escaped as text and no element made from them.
    - Add a source check that `BoardPage.tsx` contains no `dangerouslySetInnerHTML`, no `fetch(`, and no non-`GET` call.
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7, 6.8, 6.9, 6.10, 6.11, 6.12, 6.13, 6.14, 6.15_

- [x] 6. Build changes for the two bundles
  - [x] 6.1 Extend the build and commit both bundles
    - In `scripts/build.ts`, add exported `buildBoard(outfile)` (esbuild, `src/board/boardEntry.ts`, platform node, ESM, target node20, same `createRequire` banner as `buildRun`, Node built-ins only) and `buildPage(outfile)` (`src/board/BoardPage.tsx`, platform browser, ESM, target es2020, `jsx: "automatic"`, `external` set to `react`, `react-dom`, `react-dom/client`, `@kirocrew/app-sdk`). The `isMain` block builds `dist/run.mjs`, `dist/board.mjs` and `dist/page.mjs`.
    - Run `npm run build` and keep all three files committed (confirm `.gitignore` does not ignore them). Create no `package.json` under `dist/`.
    - Extend `tests/selfContained.test.ts`: each of `dist/board.mjs` and `dist/page.mjs` exists, a fresh build into a temporary path is byte-identical to the committed file, `dist/board.mjs` imports only `node:` built-ins, `dist/page.mjs` imports only the four external modules, and no `package.json` exists under `dist/`. Add a test that runs `dist/board.mjs` as a child process with `PORT` set from another cwd and answers `/health`.
    - _Requirements: 1.3, 1.4, 1.5, 1.8, 6.15_

- [x] 7. Manifest, manifest tests and guard
  - [x] 7.1 Update `app.json`
    - Add `backend` with `type` `"node"` and `entryPoint` `dist/board.mjs` only (no `port`, `healthCheck`, `routes`, `webOrigin` or `signedPrincipal`). Add one `ui.pages` entry: route `/board`, label "Freshness board", `entryPoint` `dist/page.mjs`, using only the documented page fields and no `mountFunction`. Add `"api": ["/apps/clawback-pack-watcher/api"]` to `permissions`. Change no other permission and no other field. Check each field against https://kiro.dev/docs/crew/apps/manifest/ and add no undocumented field.
    - _Requirements: 1.1, 1.2, 1.9, 6.15, 9.2_

  - [x] 7.2 Extend the manifest tests and add guard tests
    - In `tests/manifest.test.ts`, add `describe("board backend and page")`: `backend` equals `{type: "node", entryPoint: "dist/board.mjs"}` with none of the omitted keys, exactly one `ui.pages` entry with `entryPoint` `dist/page.mjs` and only documented fields, `permissions.api` equals `["/apps/clawback-pack-watcher/api"]`, and `network`, `storage`, `cron` and `mcpTools` are unchanged. Update any existing manifest test that asserts `api` is absent so it expects exactly this one entry.
    - In `scripts/guard/readOnlyGuard.test.ts`, add cases that `dist/board.mjs`, `dist/page.mjs`, `src/board/boardServer.ts` and `scripts/verifyBoard.ts` are allowed, and that a path outside the Workspace_Root stays blocked. Change `scripts/guard/readOnlyGuard.ts` only if one of these cases fails.
    - _Requirements: 1.1, 1.2, 1.9, 2.9, 9.2_

- [x] 8. verify:board
  - [x] 8.1 Implement `npm run verify:board`
    - Create `scripts/verifyBoard.ts` and the npm script `"verify:board": "node --import tsx scripts/verifyBoard.ts"`. It starts the built `dist/board.mjs` on a free loopback port with a test secret and a temporary Report_Directory (home injected through `HOME` and `USERPROFILE` set to a temporary folder) holding a copy of `reports/2026-11-28-pack-watch.md`. It requests `/health` (unsigned), `/api/board`, `/api/board/report`, an unknown path and a non-GET method with a v2 signature (fresh nonce, raw Request_Target), then checks that an unsigned request and a v1-only request get 401 with no Report data.
    - Print `verify:board: PASS` and one line per check with exit 0, or `verify:board: FAIL`, the failed check and a non-zero exit. Write only under the OS temporary directory, contact only the loopback address, and stop the child process in all cases.
    - Add tests for the exact PASS output and for FAIL cases with an injected wrong secret and a tampered signature. The script proves only that the backend works with signatures computed the same way. It does not prove a match with the real Gateway, so its output and the README must not say so.
    - _Requirements: 8.4_

- [x] 9. README install section
  - [x] 9.1 Write the board section of the README
    - Extend `README.md` (keep the badge and the existing sections) with a "Freshness board" section: what the board shows, the endpoints, that it is read-only and makes no network request, the Report_Directory it reads, `npm run verify:board` with its PASS and FAIL output and what it does not prove, and the supersession note for Requirement 21 of `pack-watcher`.
    - Add the install-check list, one entry per open item, each with the command or URL and the result to report back, each marked "open, not yet verified": (1) Windows start of `dist/board.mjs` by Crew and the `/health` check; (2) acceptance of the `permissions.api` entry at install and whether owner approval is needed; (3) which export the host calls for `dist/page.mjs` (default or `mount`); (4) the backend listing the Report_Directory under the sandbox and home directory Crew gives it; (5) a real forwarded request through `/apps/clawback-pack-watcher/api/board` that confirms the hand-rolled v2 verifier matches the Gateway.
    - State the fix for item 3 (set `mountFunction` in `ui.pages`) without applying it. Do not claim any open item as verified.
    - _Requirements: 8.1, 8.2, 8.3, 9.1_

- [x] 10. OWNER install checks (never run by an agent; each item stays open until the owner reports)
  - [x] 10.1 OWNER: Windows start of `dist/board.mjs` and the health check
    - The owner runs `npm run build`, installs or syncs the app in Crew on the Windows PC, and checks that Crew starts the backend and the health check passes (Crew's app status, or `GET /health` on the backend port).
    - Report back: started or the exact error text; whether the health check passed. Open Item 4 stays open until then.
    - Owner result, 2026-12-02 (Crew v0.13.1, Windows): the backend started and served data. The health check was not reported separately.
    - _Requirements: 1.1, 1.4, 1.8, 1.10, 8.3_

  - [x] 10.2 OWNER: `permissions.api` acceptance
    - The owner installs the app and reads the trust dialog. Report back: whether Crew accepted `/apps/clawback-pack-watcher/api`, whether owner approval was needed, and the permission text shown. Open Item 1 stays open until then.
    - Owner result, 2026-12-02 (Crew v0.13.1, Windows): Sync showed no trust dialog, so no owner approval was needed. Requests that the Gateway forwarded to `/apps/clawback-pack-watcher/api` worked.
    - _Requirements: 1.9, 8.3_

  - [x] 10.3 OWNER: Page loads from `ui/page.mjs`
    - Install check 3 failed with "Agent-only app" because `app.json` had no `ui.entry`. `app.json` now sets `ui.entry` and `ui.pages[0].entryPoint` to `page.mjs`, and `npm run build` writes the page to `ui/page.mjs` (Crew serves it at `/apps/<name>/ui/<entry>` and imports the default export). The owner runs `npm run build`, reinstalls or syncs the app and opens the Freshness board page. Report back: whether "Agent-only app" is gone and whether the page rendered. Open Item 2 stays open until then.
    - Owner result, 2026-12-02 (Crew v0.13.1, Windows): after the `ui.entry` fix the page rendered from `ui/page.mjs`, with no `mountFunction` set. In the browser the sidebar badge, the lantern scroll and the external links worked.
    - _Requirements: 6.15, 8.3_

  - [x] 10.4 OWNER: Report_Directory read under the sandbox
    - After a Pack Watcher run has written a Report, the owner opens `/apps/clawback-pack-watcher/api/board` through the Gateway. Report back: the `state` value, and whether the file name matches the newest file in `~/.kiro/crew/pack-watcher/reports/`. A `no-report` or `error` state with a Report on disk means the backend cannot read it. Open Item 5 stays open until then.
    - Owner result, 2026-12-02 (Crew v0.13.1, Windows): the board read `2026-11-28-pack-watch.md` and the `state` was `ok`.
    - _Requirements: 1.7, 3.1, 8.2, 8.3_

  - [x] 10.5 OWNER: Real forwarded request against the v2 verifier
    - The owner opens `/apps/clawback-pack-watcher/api/board` and `/apps/clawback-pack-watcher/api/board/report` through the Gateway (the dashboard page counts if it shows data). Report back: the status codes. A 401 on a request the Gateway forwarded means the hand-rolled verifier does not match the Gateway. Open Item 3 stays open until then.
    - Owner result, 2026-12-02 (Crew v0.13.1, Windows): requests forwarded by the Gateway worked, and no 401 was reported. The individual status codes were not reported.
    - _Requirements: 7.1, 7.2, 8.2_

- [x] 11. Final checkpoint
  - [x] 11.1 Checkpoint - Ensure all tests pass
    - Ensure all tests pass, ask the user if questions arise.

  - [x] 11.2 OWNER: Final release check
    - The owner runs `npm run build`, `npm test`, `npm run typecheck` and `npm run verify:board`, and confirms that the committed `dist/` files match the build.
    - The owner reviews the reports of tasks 10.1 to 10.5 and records each open item as verified or still open. Only the owner may mark an item verified.
    - Owner result, 2026-12-02: 
pm run build, 
pm test, 
pm run typecheck and 
pm run verify:board (7/7 ok) passed on Windows. CI run 46745554670 was green on windows-latest.
    - Report back: the result of the four commands and the status of each open item.
    - _Requirements: 8.1, 8.3, 8.4, 9.3_

## Notes

- Property tests validate universal properties. Example tests validate specific cases and the Error Handling table.
- Each task references specific requirements for traceability.
- OWNER tasks (10.1 to 10.5, 11.2) must not be run by an agent. They appear in the dependency graph only to fix their order.
- Task 9.3 and 9.4 of the requirements are process rules, not code: the board is built after the other `pack-watcher` requirements, and the owner edits `.kiro/specs/pack-watcher/` separately.
- Requirement 5.9 (30-second bound) has no automated test. The backend does no blocking work beyond one directory listing and one file read of at most 1 MiB.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2", "2.1"] },
    { "id": 2, "tasks": ["1.3", "1.4", "2.2"] },
    { "id": 3, "tasks": ["3.1"] },
    { "id": 4, "tasks": ["3.2", "3.3", "4.1", "5.1"] },
    { "id": 5, "tasks": ["4.2", "5.2"] },
    { "id": 6, "tasks": ["4.3"] },
    { "id": 7, "tasks": ["6.1"] },
    { "id": 8, "tasks": ["7.1"] },
    { "id": 9, "tasks": ["7.2", "8.1"] },
    { "id": 10, "tasks": ["9.1"] },
    { "id": 11, "tasks": ["10.1", "10.2", "10.3", "10.4", "10.5"] },
    { "id": 12, "tasks": ["11.1"] },
    { "id": 13, "tasks": ["11.2"] }
  ]
}
```
