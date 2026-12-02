# Implementation Plan: Pack Watcher

## Overview

Pack Watcher is implemented in TypeScript on Node.js (the language the design uses), run with `tsx`, tested with Vitest and fast-check. The plan follows the order the owner asked for: parser and report core, link check, report writer and run orchestrator, guard hook, CI and badge, Crew manifest/cron/agent, `verify:install`, README, and last the optional Freshness board.

Choices about test tasks and owner tasks:

- Property tests are grouped into six tasks, one per theme: (a) parser (1.3), (b) fresh/STALE copied from the tool, never recomputed (1.5), (c) pack-only URLs (2.5), (d) status-to-result classification including REDIRECT (2.6), (e) reports never overwritten and writes never leave the repository (4.2), (f) one failing section does not stop the other (2.7). Each of the 25 design properties (24 plus the guard Property 25) is assigned to exactly one of these tasks. The task text lists the property numbers. Where the format says each property is its own sub-task, I followed the user's grouping instead, and each property is still its own `it`/`fc.assert` inside the task.
- Property test sub-tasks are NOT marked optional with `*`. The format says test sub-tasks SHOULD be marked optional, and does not force it, and the user wants these tests as real deliverables. Example-based tests are part of the implementation sub-task they check, so they are also not optional.
- Theme (e) is one task with two properties: Property 11 (writer, task 3) and Property 25 (guard, task 4). It sits in task 4 as sub-task 4.2, after both implementations exist.
- Checkpoints are sub-tasks (2.8, 5.3, 8.3) so that the nine top-level tasks keep the requested numbering.
- Tasks labelled OWNER need the owner. An agent MUST NOT run them. They sit in the dependency graph only to fix their order. The owner reports the stated result back before the next task starts.
- The Freshness board (task 9) is the last task. The format forbids a `*` on a top-level task, so task 9 itself is not starred. Its sub-tasks are starred, so the whole task can be skipped without affecting any other requirement.

## Tasks

- [x] 1. Parser and report core, with tests
  - [x] 1.1 Scaffold the project
    - Create `package.json` (scripts `test` as `vitest --run`), `tsconfig.json`, Vitest config, `.gitignore`, and install `typescript`, `tsx`, `vitest`, `fast-check` as dev dependencies. Commit a lockfile so `npm ci` works.
    - Create `src/`, `scripts/`, `reports/` (with a `.gitkeep`) and `tests/` folders. Use `node:path` APIs for every path so it works on Windows.
    - _Requirements: 12.3, 13.1, 13.11, 14.1, 14.3_

  - [x] 1.2 Define shared types, the output parser and the output printer
    - Create `src/parser/types.ts`, `src/links/types.ts` and `src/report/types.ts` with the data models from the design (ReportRow, ParsedOutput, PackInvalidResult, ParseFailure, UniqueUrl, LinkResult, HttpOutcome, LinkCheckRow, LinkCheckOutcome, RunSummary).
    - Implement `src/parser/outputParser.ts` per the grammar: detect `check_deadlines: E-PACK-INVALID` first, take status exactly as written, check row count against Y and STALE count against X, identify the first offending line. Accept a trailing newline.
    - Implement `src/parser/outputPrinter.ts` to render a ParsedOutput in the same line forms.
    - Add example tests: one header line, one Source_Line per kind, one unreadable-date line, one Summary line, one `E-PACK-INVALID` text.
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7, 6.8, 6.9, 6.10, 13.12_

  - [x] 1.3 Write the parser property tests (theme a: parser)
    - In `tests/parser.property.test.ts`, with fast-check and at least 100 runs per property, tag each test `Feature: pack-watcher, Property N: ...`.
    - **Property 1: Row count matches the Summary's Y**
    - **Property 3: Unreadable Source_Line always yields STALE/unreadable**
    - **Property 4: Stale count matches the Summary's X**
    - **Property 5: Malformed input always produces a located parse failure**
    - **Property 6: E-PACK-INVALID text is preserved verbatim**
    - **Property 7: Parse/print round trip**
    - **Property 8: Parsing is idempotent**
    - **Validates: Requirements 6.1, 6.3, 6.6, 6.7, 6.8, 6.9, 6.10, 6.11, 13.2, 13.4, 13.5, 13.6, 13.7, 13.8, 13.9, 13.10, 13.11**

  - [x] 1.4 Implement the report renderer for the Freshness section
    - Create `src/report/reportRenderer.ts` as a pure function from (run date, freshness result, links outcome) to Markdown. Add the heading with the Run_Date, the Freshness_Status and Links_Status lines, the X-of-Y summary, one table row per Report_Row in tool order (kind, id, asOf, days old, status), `unreadable` and `n/a` for unreadable rows, and the sentence that staleness comes from `check_deadlines` with a 90-day threshold fixed in the MCP server. Never compute age or status.
    - Render each Freshness failure status from the design's Error Handling table (tool unavailable, pack invalid, tool error, empty output, malformed output, no sources found, checkout path failures, permission denied) with its message.
    - Leave the Links section as a call to a function that task 2.4 fills in. Keep the generation timestamp on its own line so the body is otherwise deterministic.
    - Do not claim anywhere that `check_deadlines` makes network calls.
    - Add example tests for each failure row of the table.
    - _Requirements: 2.8, 4.3, 4.4, 7.1, 7.2, 7.3, 7.4, 7.5, 8.3, 8.4, 8.5, 8.6, 8.9, 8.10, 9.1, 9.2, 9.3, 9.4, 9.5, 9.6_

  - [x] 1.5 Write the "status copied from the tool" property tests (theme b: fresh/STALE never recomputed)
    - In `tests/freshness.property.test.ts`, generate lines whose stated status contradicts what a 90-day rule would give, and check that the parser and the renderer keep the stated status.
    - **Property 2: Readable Source_Line fields are preserved as-is**
    - **Property 9: Freshness rendering is a faithful, order-preserving projection**
    - **Property 10: Report body is deterministic given the same logical inputs**
    - **Validates: Requirements 6.2, 6.4, 6.5, 7.1, 7.2, 7.3, 7.4, 8.4, 8.5, 8.6, 8.9, 8.10, 13.3**

- [x] 2. Link check, with tests
  - [x] 2.1 Implement URL collection and deduplication
    - Create `src/links/urlCollector.ts` to read `packages/packs/in.json` read-only (path built from the Checkout_Path), parse it, and return the sources. Confirm the JSON path of the source list against the real Pack_File and record it in a code comment. Detect missing file, unreadable file, sandbox denial, invalid JSON, and no sources, with the exact Links_Status strings from the requirements.
    - Create `src/links/urlDedupe.ts` to reduce to Unique_URLs in first-appearance order with `usedBy` ids, mark non-http(s) and malformed URLs `fetchable: false`, and return `needs-official-url` sources as No_Official_Page ids. Take URLs from the Pack_File only.
    - Add example tests: missing file, unreadable file, sandbox-denied file, invalid JSON, empty pack.
    - _Requirements: 13.13, 13.14, 13.15, 13.18, 13.20, 16.1, 16.2, 16.3, 16.4, 16.5, 16.6, 16.7, 16.8, 16.9, 16.11, 16.13_

  - [x] 2.2 Implement the link classifier and Location display
    - Create `src/links/linkClassifier.ts`: 2xx is OK, 3xx is REDIRECT, any other status is BROKEN, timeout or network error is UNREACHABLE, an unfetchable URL is NOT FETCHED with HTTP status `none`.
    - Create `src/links/locationDisplay.ts`: `-` for non-REDIRECT; `(no Location header)`; `(empty Location header)` for empty or whitespace; first header when several; truncate to 200 characters plus ` ... (truncated, <n> characters)`; replace backticks with apostrophes and control characters with `?`, escape `|` as `\|`, wrap in inline code. Display only. Never resolve, normalize or request the value.
    - Add example tests for a relative value `/new/page` shown as written, and for each edge case above.
    - _Requirements: 13.16, 13.22, 17.9, 18.1, 18.2, 18.3, 18.4, 18.5, 18.6, 19.9, 19.10, 19.11, 19.12, 19.13, 19.14, 19.15, 19.16_

  - [x] 2.3 Implement the HTTP layer and the link checker
    - Create `src/links/httpLayer.ts` with the `HttpLayer` interface, `realHttpLayer` (Node `fetch`, `redirect: "manual"`, GET only, fixed Link_User_Agent containing "Pack Watcher" and "read-only weekly check", no body, cookies, Authorization, Proxy-Authorization or Referer, `Set-Cookie` discarded, headers only then the connection closed without reading the body, 15 s `AbortController` timeout) and `fakeHttpLayer` (scripted outcomes, simulated delays, records every requested URL).
    - Create `src/links/linkChecker.ts`: one GET per fetchable Unique_URL, at most 4 in flight, per-URL failure isolation (an unexpected error becomes UNREACHABLE with status `none`), never requests anything that is not in the Unique_URL list.
    - Add example tests with `fakeHttpLayer` only, including an absolute Location that is not in the pack and is never requested.
    - _Requirements: 10.2, 12.8, 13.19, 17.1, 17.2, 17.3, 17.4, 17.5, 17.6, 17.7, 17.8, 17.10, 17.11, 17.12, 18.7, 20.1, 20.2, 20.3_

  - [x] 2.4 Render the Links section and Links_Status
    - Extend `src/report/reportRenderer.ts` with the Links section: Links_Table (URL, HTTP status, result, Location, used by) with one row per Unique_URL in pack order, the summary line `Links: <a> OK, <b> REDIRECT, <c> BROKEN, <d> UNREACHABLE, <e> NOT FETCHED, <f> no official page.`, the "No official page" list, the sentence about one read-only GET per URL without following redirects, and the sentence that a REDIRECT target was shown and not requested so the maintainer should update the pack URL.
    - Render each Links failure status with its message, including "No URL list was used because the Pack_File could not be read." for sandbox denial, and `failed: link check error` plus the error message when an unexpected error stops the whole Link_Check (a single-URL error stays UNREACHABLE). Set Links_Status `ok` whenever the check ran to completion.
    - Keep the Freshness section written when the Links section failed, and the reverse.
    - Add example tests, including the sandbox-denial example (no request sent, Freshness still written) and a `failed: link check error` example (message shown, Freshness still written, run not ended abnormally).
    - _Requirements: 9.12, 9.13, 13.21, 16.10, 16.11, 16.12, 16.14, 19.1, 19.2, 19.3, 19.4, 19.5, 19.6, 19.7, 19.8, 19.17, 20.4, 20.5, 20.6_

  - [x] 2.5 Write the pack-only URL property tests (theme c: requests are always a subset of the pack's URLs)
    - In `tests/packOnly.property.test.ts`, use `fakeHttpLayer` and generate pack JSON documents and 3xx responses with any Location value.
    - **Property 13: Collected URLs are a duplicate-free, order-preserving subset**
    - **Property 14: URL deduplication is idempotent**
    - **Property 15: No_Official_Page count matches needs-official-url count**
    - **Property 18: Bad-scheme or malformed URLs are never fetched**
    - **Property 19: Only Pack_File URLs are ever requested, even with adversarial Location headers**
    - **Property 21: Every request uses a uniform, minimal shape**
    - **Property 22: Per-request timeout and concurrency bound hold under generated delays**
    - **Validates: Requirements 13.13, 13.14, 13.15, 13.18, 13.19, 16.2, 16.3, 16.4, 16.5, 17.1, 17.2, 17.3, 17.4, 17.5, 17.6, 17.7, 17.8, 17.9, 17.10, 17.11, 17.12, 20.2**

  - [x] 2.6 Write the classification property tests (theme d: status to result, including REDIRECT)
    - In `tests/classification.property.test.ts`, use fake timers or the fake layer for delays.
    - **Property 16: Classification is a total, deterministic function of the outcome**
    - **Property 17: Links_Table is structurally consistent and its summary counts total correctly**
    - **Property 20: Location_Display is stable, safe, and idempotent**
    - **Property 24: Links_Status is "ok" whenever the check itself ran to completion**
    - **Validates: Requirements 13.16, 13.17, 13.22, 18.1, 18.2, 18.3, 18.4, 18.5, 18.6, 18.7, 19.2, 19.3, 19.4, 19.5, 19.6, 19.8, 19.9, 19.10, 19.11, 19.12, 19.13, 19.14, 19.15, 19.16, 20.5**

  - [x] 2.7 Write the section-isolation property tests (theme f: one failing section does not stop the other)
    - In `tests/isolation.property.test.ts`, cover both levels: freshness against links, and one URL against the other URLs.
    - **Property 12: Freshness and Links sections fail independently**
    - **Property 23: One failing URL never stops the others**
    - **Validates: Requirements 9.12, 9.13, 20.1, 20.3**

  - [x] 2.8 Checkpoint - Ensure all tests pass
    - Ensure all tests pass, ask the user if questions arise.

- [x] 3. Report writer and run orchestrator
  - [x] 3.1 Implement the report writer
    - Create `src/report/reportWriter.ts` with a pure filename selector (`<Run_Date>-pack-watch.md`, else `-<n>.md` with the lowest `n` of 2 or more that names no existing file) and a writer that creates the file with an exclusive-create flag, only inside `reports/`. It never overwrites, edits or deletes an earlier Report.
    - Add example tests with a temporary directory: first file, second run same day, gap in suffixes, write error.
    - _Requirements: 8.1, 8.2, 8.7, 8.8, 9.8, 9.9, 10.1_

  - [x] 3.2 Implement the MCP client
    - Create `src/mcp/mcpClient.ts`: start `node --import tsx mcp/pack-validator/src/server.ts` with the working directory set to the Checkout_Path (Windows drive letters and backslashes accepted), call `check_deadlines` once with `{"country":"IN","today":"<Run_Date>"}`, call no other tool, time out at 60 s and treat that as Tool_Error "timeout". Map a start failure or early exit to "tool unavailable".
    - Add example tests with a fake MCP process.
    - _Requirements: 4.2, 4.5, 4.6, 5.1, 5.2, 5.3, 5.4, 9.1, 9.10_

  - [x] 3.3 Implement the run orchestrator
    - Create `scripts/run.ts`: compute the Run_Date (host local date), check `clawbackHourPath` (unset, empty, not a directory give the Requirement 4 reports for both sections), run the freshness check and the link check independently, render, write the report, and show running/finished/failed through the Report file and the agent session output, using an injected console reporter. Skip a new run while one is in progress and record the skip. Report failed for a Failed_Run, a write error, a checkout failure and a permission-denied abort. Write only to `reports/`; never write to the Checkout_Path, never start a Crew session, never use the `clawback-pack-builder` power.
    - Make every dependency injectable so example tests cover each row of the Error Handling table. The Crew SDK documents no run-state call, so call none; the console reporter stays (see task 6.2).
    - Copy PackReadResult status and detail into LinkCheckOutcome (task 2 open item 4).
    - _Requirements: 3.3, 3.4, 3.6, 4.3, 4.4, 5.4, 9.1, 9.2, 9.3, 9.4, 9.5, 9.6, 9.7, 9.8, 9.11, 9.12, 9.13, 10.1, 10.3, 10.4, 10.5, 10.6, 10.7, 16.14, 20.4, 20.6_

  - [x] 3.4 Escape newlines and Markdown control text in parse-failure reasons and checkout paths
    - Escape newlines and Markdown control text in parse-failure reasons and checkout paths so a value cannot create a fake heading. Add a test that a value containing a newline followed by `#` renders as text, not as a heading.
    - Traces to task 2 open item 5. No requirement number is assigned yet.

- [x] 4. Guard hook (Kiro hook)
  - [x] 4.1 Implement the Read_Only_Guard script and hook file
    - Create `scripts/guard/readOnlyGuard.ts` with a pure `isInsideWorkspaceRoot(path)`: resolve relative paths against `c:\Users\ADMIN\Documents\clawback-pack-watcher`, convert backslashes, remove `.` and `..`, compare case-insensitively on whole segments, block other drives, UNC paths and `\\?\` or `\\.\` prefixes. The main function reads hook JSON from stdin, checks both paths for `smart_relocate`, walks existing ancestors and blocks a symlink or junction whose real target is outside the root, blocks when a real path or the input cannot be determined, exits 0 on allow with nothing on stdout except an optional permission decision, and exits 2 on block with the stderr message that contains the normalized path, the Workspace_Root, and "Pack Watcher guard: writes outside this repository are blocked."
    - Create `.kiro/hooks/read-only-guard.json` (PreToolUse, matcher `fs_write|fs_append|str_replace|delete_file|semantic_rename|smart_relocate`, command `node --import tsx scripts/guard/readOnlyGuard.ts`). Use the `createHook` tool or write the file in the v1 hook format.
    - Add example tests: allowed paths under `.kiro/specs/`, `docs/`, `reports/`, `app.json`; the sibling `clawback-pack-watcher-old`; `reports\..\..\clawback-hour\x.md`; another drive; UNC; `\\?\`; a real temporary symlink or junction to outside; unparseable input; `smart_relocate` with one outside path.
    - The guard does not limit the watcher itself. The app's own permissions do that.
    - _Requirements: 11.1, 11.2, 11.3, 11.4, 11.5, 11.6, 11.7, 11.8, 11.9, 11.10, 11.11, 11.12, 11.13, 11.14, 11.15_

  - [x] 4.2 Write the "writes are safe" property tests (theme e: reports never overwritten)
    - In `tests/writes.property.test.ts`. This single task checks the writer from task 3 and the guard from this task.
    - **Property 11: Report filename never collides with an existing file**
    - **Property 25: Guard path containment is sound** (generated paths with `.`/`..`, mixed slashes, drive and UNC prefixes, arbitrary case, `\\?\` prefixes; allowed if and only if inside the Workspace_Root)
    - **Validates: Requirements 8.2, 8.7, 8.8, 11.3, 11.4, 11.6, 11.7, 11.8, 11.9**

- [x] 5. CI workflow and README badge
  - [x] 5.1 Create the CI workflow
    - Create `.github/workflows/ci.yml` triggered on `push` and `pull_request` with exactly these steps: checkout, `actions/setup-node`, `npm ci`, `npm test`. No other steps. Tests use `fakeHttpLayer`, so CI makes no live request to pack URLs.
    - Add a test that parses `ci.yml` and asserts the triggers and the exact step list.
    - _Requirements: 12.1, 12.2, 12.3, 12.4, 12.5, 12.8_

  - [x] 5.2 Add the CI badge to the README
    - Edit `README.md` and put the badge near the top, using the `origin` owner and repository from the design: `[![CI](https://github.com/DataAnalyst-glitch/clawback-pack-watcher/actions/workflows/ci.yml/badge.svg)](https://github.com/DataAnalyst-glitch/clawback-pack-watcher/actions/workflows/ci.yml)`. Confirm the owner and repository name with `git remote -v` before writing.
    - _Requirements: 12.6, 12.7_

  - [x] 5.3 Checkpoint - Ensure all tests pass
    - Ensure all tests pass, ask the user if questions arise.

- [x] 6. Crew manifest, cron, agent and skill
  - [x] 6.1 Create `app.json`
    - Use the Manifest reference at https://kiro.dev/docs/crew/apps/manifest/ and add no field it does not document. Declare the default mode (`resources: "gateway"`, `lifecycle: "gateway"`), the `clawbackHourPath` setting with no default, and `minKiroCrewVersion` set to the exact text `UNFILLED`. Never write a version number.
    - Cron: name `weekly-pack-watch`, `cron_expr` `0 9 * * 1`, no `timezone` key, agent `pack-watcher-agent`. Crew treats `cron_expr` as the local time of the computer running Crew (owner install fact, 28 Nov: Crew Schedule showed `30 3 * * 1` as "3:30 AM · Mon" on an IST PC). Task 6.9 changed the earlier UTC form to this one.
    - Permissions: `mcpTools` is `["check_deadlines"]` only, `network: true`, `cron` limited to the Weekly_Job, `storage` limited to writing Reports, no `api` or `events` entries, no session-control access.
    - NOTE: Requirement 3.2 is satisfied by `0 9 * * 1` in the local time of the computer running Crew. The manifest has no cron timezone field.
    - Contain only files that survive installation: no symlinks and no use of `node_modules` or `.git` content.
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 3.1, 3.2, 3.5, 4.1, 15.1_

  - [x] 6.2 Create the agent and skill, and record run-state reporting
    - Create `agents/pack-watcher-agent.json`, a thin trigger whose only job on the cron message is to run `node "$HOME/.kiro/crew/apps/clawback-pack-watcher/dist/run.mjs"` (changed from `node --import tsx scripts/run.ts` by task 6.10).
    - The skill exists at `skills/pack-watcher-run/SKILL.md` and holds the run instructions. `app.json` now declares `"skills": ["skills/pack-watcher-run"]`.
    - Run state is the Report file plus the agent session output. The Crew SDK documents no state call, so no SDK call is bound and the console reporter in `scripts/run.ts` stays.
    - _Requirements: 1.2, 3.3, 3.6, 9.7, 10.3_

  - [x] 6.3 Add manifest and release checks
    - Add tests for `app.json`: cron expression `0 9 * * 1` and absence of `timezone`, `skills` equals `["skills/pack-watcher-run"]`, `mcpTools` equals `["check_deadlines"]`, `network` is true, no `api` or `events` keys, the setting has no default.
    - Add a `minKiroCrewVersion` test: with `UNFILLED`, print the warning line `minKiroCrewVersion: not filled` and pass; with `<major>.<minor>.<patch>`, pass; with anything else, fail with a message that names the field and the value.
    - Create `scripts/checkRelease.ts` and the npm script `check:release`: print `minKiroCrewVersion: not filled` and exit non-zero for `UNFILLED`; exit 0 for this check on a dotted numeric version.
    - _Requirements: 2.1, 2.2, 2.4, 2.5, 2.7, 3.2, 15.4, 15.5, 15.6, 15.7_

  - [x] 6.4 OWNER: Install the app in Crew
    - Proof: installed in Crew 0.13.1 on Windows on 2 Dec 2026; install checks 10.1-10.5 passed.
    - The owner (not an agent) runs the app with `kirocrew app dev`, then installs it from the local source path through `POST /api/apps/install`, and creates the config file `%USERPROFILE%\.kiro\crew\pack-watcher.json` containing `{"clawbackHourPath": "<path to the local clawback-hour checkout>"}` (task 6.11). The `clawbackHourPath` setting in the Crew UI is informational and is not read by a run.
    - If Crew rejects `minKiroCrewVersion: "UNFILLED"` (Assumption 14), do task 6.5 first and install again.
    - Report back: install succeeded or the exact error text; whether `UNFILLED` was accepted; the trust-dialog permissions as shown.
    - _Requirements: 14.1, 14.2, 15.1_

  - [x] 6.5 OWNER: Fill `minKiroCrewVersion`
    - Proof: `minKiroCrewVersion` is 0.13.1 (Crew 0.13.1 on the owner PC).
    - The owner reads the Crew version installed on the owner's PC and types it into `minKiroCrewVersion` in `app.json`, in the form `<major>.<minor>.<patch>`. No agent and no document may supply or guess this value. Then the owner runs `npm run check:release`.
    - Report back: the version written, and whether `npm run check:release` passed.
    - _Requirements: 15.2, 15.7_

  - [x] 6.6 OWNER: Run the install-time verifications from the design's verify-at-install list
    - (a) Cron time basis: already settled by the owner install fact (Crew treats `cron_expr` as the local time of the computer, manifest uses `0 9 * * 1`, no `timezone` key). Nothing to decide; confirm only at the first run (task 8.2).
    - (b) Record the host time zone, because Run_Date and the 09:00 firing both use the host's local time.
    - (c) Confirm the first scheduled firing happens at 09:00 on the host clock (done in task 8.2).
    - (d) Requirement 3.2 now says 09:00 local time of the computer running Crew (task 6.9); nothing to decide.
    - (e) Settings to agent: resolved by task 6.11. Crew passes no app settings to agents, so `scripts/run.ts` reads the Checkout_Path from env `CLAWBACK_HOUR_PATH`, then from `%USERPROFILE%\.kiro\crew\pack-watcher.json`. Confirm only that the owner created that file and that the scheduled run can read it.
    - (f) Agent tool name: the tool name `shell` in `agents/pack-watcher-agent.json` is unverified. Confirm the agent can run `node "$HOME/.kiro/crew/apps/clawback-pack-watcher/dist/run.mjs"` through it.
    - (g) Install check: confirm `$HOME` expands in the agent's shell on Windows. If it does not, the owner supplies the expanded path and it replaces `$HOME` in `skills/pack-watcher-run/SKILL.md` and `agents/pack-watcher-agent.json`. Also confirm the installed copy under `~/.kiro/crew/apps/clawback-pack-watcher/` includes `dist/run.mjs` and `assets/`.
    - (h) Alerts (tasks 7.3, 7.4): confirm that the final message of the cron agent starts with the `[alert]` line and that it appears in the dashboard bell. The Gateway secret exchange is optional (no `.app_secret` was found on 28 Nov), so a missing secret is not a failure.
    - Report back: the host time zone; the decision on 3.2; that the config file exists and the run read it; whether `shell` works; whether the final-message alert showed in the dashboard bell.
    - _Requirements: 1.7, 3.1, 3.2, 8.2_

    - Proof: install checks 10.1-10.5 run by hand and passed on 2 Dec 2026 (Crew 0.13.1, Windows).
  - [x] 6.7 App icon
    - Copy the Clawback Hour icon `C:\Users\ADMIN\Documents\clawback-hour\apps\web\public\icons\icon-512.png` (square PNG, 512x512, the non-maskable one) to `assets/icon/logo.png` as a regular file (no symlink).
    - Add `"iconPath": "assets/icon/logo.png"` to `app.json`. The Kiro Crew manifest field takes a PNG that is square and at least 256x256.
    - In the manifest test file from task 6.3, add a test that asserts `iconPath` equals `assets/icon/logo.png`, the file exists, it starts with the 8-byte PNG signature, and its width equals its height and is at least 256. Read width and height from the IHDR chunk (big-endian 32-bit values at byte offsets 16 and 20). Add no new dependency.
    - Run `npm test` and `npm run typecheck`. Do not use git.
    - _Requirements: 1.2, 1.5_

  - [x] 6.8 Store listing text in app.json
    - Edit `app.json` using only fields the Manifest reference at https://kiro.dev/docs/crew/apps/manifest/ documents (`highlights`, `author`, `license`, `tags`).
    - Rewrite `description` as one plain line a stranger understands: every Monday it checks whether the official sources behind Clawback Hour's India scam-help guide are older than 90 days and whether their links still open, and it is read-only. The line must contain "Monday" and "90 days" and no newline.
    - Add `highlights` with 3 or 4 short bullets (the manifest allows at most 10), each taken from what `requirements.md` specifies: the Monday 09:00 local-time run (3.2), fresh or STALE copied from `check_deadlines` with its fixed 90-day threshold and never recomputed (7.2, 7.5), one read-only GET per unique pack URL with redirects reported and not followed (17.1, 17.7, 19.17), and one dated Markdown report per run written to `reports/` only (8.2, 10.1). Do not claim that `check_deadlines` makes network calls (2.8). Claim nothing the requirements do not specify.
    - Add `"author": "the owner"`, `"license": "MIT"` and `tags` as a short non-empty list of discovery tags (for example `clawback-hour`, `freshness`, `link-check`, `read-only`).
    - Extend `tests/manifest.test.ts`: `description` is a single line, non-empty, and mentions "Monday" and "90 days"; `highlights` is an array of 3 or 4 non-empty strings; `author` equals `the owner`; `license` equals `MIT`; `tags` is a non-empty array of strings.
    - Run `npm test` and `npm run typecheck`. Append the journal line as `.kiro/steering/journal.md` describes. Do not use git. Do not edit `requirements.md` or `design.md`.
    - _Requirements: 1.2, 2.8, 7.5_

  - [x] 6.9 Schedule fix
    - Reason: the owner install on 28 Nov showed Crew Schedule displaying `30 3 * * 1` as "3:30 AM · Mon" on an IST PC with no UTC label, and the Manifest reference has no timezone field, so Crew treats `cron_expr` as the local time of the computer running Crew.
    - (1) Change `cron_expr` in `app.json` to `"0 9 * * 1"`. Add no `timezone` key.
    - (2) Change highlight 1 in `app.json` to "Runs every Monday at 09:00, this computer's local time."
    - (3) Make the wording in `requirements.md` and `design.md` match: "09:00 local time of the computer running Crew", cron `0 9 * * 1`, no timezone key, no UTC conversion. Keep requirement and property numbering unchanged.
    - (4) Update every test that checks the cron, in `tests/manifest.test.ts` and any other file (grep for `30 3`), to expect `0 9 * * 1` and the new highlight text.
    - (5) Run `npm test` and `npm run typecheck`. Append the journal line as `.kiro/steering/journal.md` describes. Do not use git.
    - _Requirements: 3.2, 14.4_

  - [x] 6.10 Self-contained run
    - Reason: the first real Crew run (28 Nov 02:57) ran `node --import tsx scripts/run.ts` in the cron workspace `C:\Users\ADMIN\workplace\kirocrew-workspace\cron_b782c1b8` and failed with `ERR_MODULE_NOT_FOUND` (package `tsx`). Crew gives each cron its own workspace folder and copies installed apps to `~/.kiro/crew/apps/{name}/`, so the run cannot rely on the cwd or on this repository's `node_modules`.
    - (1) Add `esbuild` as an explicit devDependency and an npm script `build` that bundles `scripts/run.ts` into `dist/run.mjs` (Node ESM, platform node, all dependencies inlined; add a `createRequire` banner if bundled CJS dependencies need it). Commit `dist/run.mjs` and make sure `.gitignore` does not ignore it (the Crew docs use committed dist builds).
    - (2) In the run code, resolve `reports/` and every other repository file (pack paths, config) from the script's own location through `import.meta.url`, never from `process.cwd()`. `reports/` must resolve to the installed app folder. Add a test that runs from a different cwd and still writes into the app's `reports/`.
    - (3) Change `skills/pack-watcher-run/SKILL.md` and `agents/pack-watcher-agent.json` so the run command is `node "$HOME/.kiro/crew/apps/clawback-pack-watcher/dist/run.mjs"`. Update the wording of tasks 6.2 and 6.6 that names the old command (done in this edit). Note: the MCP server still starts with `node --import tsx` in the Checkout_Path and uses the clawback-hour checkout's own dependencies. The guard hook and the app permissions must allow the new command. The `$HOME` expansion and the installed copy containing `dist/` and `assets/` are checked at install in task 6.6 (g).
    - (4) Tests: `dist/run.mjs` exists, and a fresh build into a temporary path is byte-identical to the committed file. Update the tests (including those under `scripts/guard` and `tests/`) that assert the old command.
    - (5) Run `npm run build`, `npm test` and `npm run typecheck`. Append the journal line as `.kiro/steering/journal.md` describes. Do not use git.
    - _Requirements: 1.7, 3.3, 4.2, 10.1_

  - [x] 6.11 Checkout path config
    - Reason: the first Crew run (28 Nov 03:06) failed with "failed: checkout path not configured" because `CLAWBACK_HOUR_PATH` does not reach the cron agent and the Crew docs give no way to pass app settings to agents.
    - (1) In `scripts/run.ts` (or a small module it imports), resolve the Checkout_Path in this order: (a) env `CLAWBACK_HOUR_PATH`, when set and not an empty string; (b) the file `<os.homedir()>/.kiro/crew/pack-watcher.json` containing `{"clawbackHourPath": "<path>"}` (outside the app folder, so Crew's sync never wipes it); (c) otherwise the same "failed: checkout path not configured" Report as today, whose message names both sources (the env var `CLAWBACK_HOUR_PATH` and the full config file path). Resolve the file with `os.homedir()`, never from the cwd.
    - (2) Config file that cannot be read, is not valid JSON, or has a non-string `clawbackHourPath`: treat the Checkout_Path as not configured, add the config file path and the problem to the message, and do not crash. An empty-string env var falls through to the file.
    - (3) Make the home directory and the environment injectable. Tests (never touching the real home): env set wins over the file; empty env falls through to the file; file only; neither gives "checkout path not configured" naming both sources; unreadable or invalid-JSON file and non-string value give the not-configured Report naming the file.
    - (4) Keep the `clawbackHourPath` setting in `app.json` unchanged (documented field, now informational). Update the skill text and the manifest test only if they mention the env var as the source.
    - (5) Run `npm run build` to rebuild `dist/run.mjs`, then `npm test` and `npm run typecheck`. Append the journal line as `.kiro/steering/journal.md` describes. Do not use git.
    - _Requirements: 4.1, 4.3, 4.7, 4.8_

- [ ] 7. verify:install (Deferred: verify:install not built; install checks 10.1-10.5 were run by hand on 2 Dec 2026)
  - [ ] 7.1 Implement the install verification (Deferred: verify:install not built; install checks 10.1-10.5 were run by hand on 2 Dec 2026)
    - Create `scripts/verifyInstall.ts` and the npm script `verify:install`. Check, in order: the Checkout_Path is set and an existing directory, the Pack_File exists, the Pack_File can be read with the same read call the run uses, the content is valid JSON. Print `verify:install: PASS` and one line per check with exit 0, or `verify:install: FAIL`, the failed check name, the path and the error message with a non-zero exit. A sandbox denial prints the check as "pack file not readable by the sandbox". Print the host time zone.
    - It writes no file, sends no network request, calls no MCP tool and starts no Crew session.
    - Add example tests for the PASS output and each FAIL case, with file system test doubles.
    - _Requirements: 22.1, 22.2, 22.3, 22.4, 22.5, 22.6, 22.8_

  - [ ] 7.2 OWNER: Run `npm run verify:install` (Deferred: verify:install not built; install checks 10.1-10.5 were run by hand on 2 Dec 2026)
    - The owner runs the command after the install in task 6.4, under the same account and permissions the scheduled run uses.
    - On FAIL, do what the README says, then run it again.
    - Report back: the full PASS or FAIL output, especially whether the sandbox can read `packages/packs/in.json`.
    - _Requirements: 16.11, 22.2, 22.4, 22.5_

  - [x] 7.3 Crew-native settings and alerts
    - Reason: owner decision D and notifications (28 Nov). Settings come from the Crew app config; an alert goes to the dashboard when a run needs attention. Confirmed facts and sources are in `design.md`, section "Crew-native settings and alerts". Do not use git.
    - (1) `app.json`: add `setup.configSchema` (JSON Schema) with `clawbackHourPath` (string), `packFile` (string, default `packages/packs/in.json`, relative to the checkout) and `country` (string, default `IN`). Thread `packFile` into the code that builds the Pack_File path, and `country` into the `check_deadlines` input and the report label (it influences nothing else; the parser reads the country from the header). With defaults, behaviour stays identical. Reject a `packFile` that is absolute (drive letter, UNC, leading separator) or contains `..`, or resolves outside the checkout, with Links_Status `failed: pack file path not allowed` and the value; Freshness is still written.
    - (2) Create `src/gateway/gatewayClient.ts` with an injected HTTP function: base URL `http://localhost:<KIROCREW_PORT or 5476>`; secret from `KIROCREW_PROXY_SECRET` when `KIROCREW_APP_NAME` is `clawback-pack-watcher`, else `<KIROCREW_HOME or os.homedir()/.kiro/crew>/apps/clawback-pack-watcher/.app_secret`; `POST /api/apps/clawback-pack-watcher/token` with `X-App-Secret`, read `{"token"}`; later calls send `Cookie: mc_token_<port>=<token>` (cookie format confirmed in `client.py` `_auth_cookie_name` and `_cookie_headers`); `GET /api/apps/clawback-pack-watcher/config`, accepting the object itself or `{config: {...}}`, ignoring any other shape and non-string values; `POST /api/send-message` with `{"text": ...}`. Timeout 5 s per call. Every error returns "unavailable" plus one console line and never throws into the run.
    - (3) Checkout path order becomes: env `CLAWBACK_HOUR_PATH`, then Crew app config `clawbackHourPath`, then `~/.kiro/crew/pack-watcher.json`, then the failed report whose message names all three sources. `packFile` and `country` come from the Crew app config, then the defaults.
    - (4) After the report is written, send one notification only when any source is STALE, any link is BROKEN, UNREACHABLE or REDIRECT, or either status begins with `failed:`. Text: `Pack Watcher <Run_Date>: <a> STALE, <b> BROKEN, <c> UNREACHABLE, <d> REDIRECT. Report: reports/<file name>`, plus a failed-section suffix when needed; one line, under 500 characters, no URL, Location_Value, secret or token. No notification when everything is fine. A failed call must not change the run or the Report.
    - (5) Tests with a fake HTTP client only (never the real home or network): config read in both shapes and a bad shape, token exchange, cookie header, notification sent and not sent, text length and content, every error path (gateway down, 401, timeout, bad JSON, secret missing, exchange fails), checkout order across all three sources, `packFile` traversal and absolute rejection, defaults unchanged.
    - (6) Run `npm run build` (rebuild `dist/run.mjs`), `npm test` and `npm run typecheck`. Append the journal line as `.kiro/steering/journal.md` describes. Update the README sections of task 8.1 only if they already exist; otherwise task 8.1 covers them.
    - (7) OWNER note for task 6.6: after install, confirm that the final-message alert (task 7.4) appears in the dashboard bell. The secret exchange is optional.
    - _Requirements: 2.9, 3.7, 3.8, 3.9, 3.10, 4.1, 4.3, 4.9, 4.10, 4.11, 4.12, 4.13, 5.1, 10.2, 16.1, 16.15_

  - [x] 7.4 Alert through the agent's final message
    - Reason: the Crew run of 28 Nov 03:53 logged "[gateway] app secret not found" and no `.app_secret` exists under `~/.kiro/crew` for this app (owner checked), so a cron script cannot call the Crew API. The cron agent's final message already appears in the dashboard bell. Do not use git.
    - (1) `scripts/run.ts` always prints exactly one stdout line starting `[alert] `, with the same text that `src/gateway/notification.ts` builds (counts and report name) when anything is STALE, BROKEN, UNREACHABLE or REDIRECT or a section failed, and `[alert] all clear: <report name>` otherwise. The line has no newline inside and no URL or secret. It is printed whether or not the report write or the API works; if the report could not be written, it says so instead of a name (`[alert] run failed: report not written`). Keep the API notification as an optional path that is skipped quietly (no console error line) when no secret exists.
    - (2) `skills/pack-watcher-run/SKILL.md` and `agents/pack-watcher-agent.json`: the final message must start with the `[alert]` line copied word for word from the script's stdout, then one short sentence. Never reword the counts. If no `[alert]` line appears, say the run produced no alert line and quote the last stdout line.
    - (3) Tests: the needs-attention line, the all-clear line, the failed-run line, exactly one stdout line, the quiet skip without a secret, and that the skill and agent text require the verbatim copy.
    - (4) Run `npm run build` (rebuild `dist/run.mjs`), `npm test` and `npm run typecheck`. Append the journal line as `.kiro/steering/journal.md` describes.
    - _Requirements: 3.7, 3.8, 3.9, 3.10, 3.11, 3.12, 3.13, 3.14_
  - [x] 7.5 Reports survive app updates
    - Reason: owner fact, 28 Nov 04:31. After a Crew Sync the 03:53 report `2026-11-28-pack-watch-2.md` in `~/.kiro/crew/apps/clawback-pack-watcher/reports` was gone and a new `-2` was written at 04:28; only the report committed in the repo survived. Sync replaces the installed folder. Do not use git.
    - (1) Code: write Reports to `<os.homedir()>/.kiro/crew/pack-watcher/reports/` (the Report_Directory), never to the cwd, the app folder, or the repository `reports/` (keep the committed `.gitkeep`). Make the home directory injectable in `scripts/run.ts` and `src/report/reportWriter.ts`. Create the folder recursively when missing. Keep the exclusive-create and `-<n>` (`-2`, `-3`) naming. Show `~/.kiro/crew/pack-watcher/reports/<file name>` in the `[alert]` line, the notification text and the Report text.
    - (2) Guard and agent: extend `scripts/guard/readOnlyGuard.ts` with `isInsideReportDirectory(path, home)` so the hook allows writes inside that folder and blocks every other path outside the Workspace_Root. Update `skills/pack-watcher-run/SKILL.md` and `agents/pack-watcher-agent.json` to name that folder as the only write target outside the repository.
    - (3) Alert line: confirm the existing line `[alert] run skipped: a previous run is still in progress` is printed once for a skipped run, with no Report written.
    - (4) Tests (injected temporary home, never the real home): the Report path is under the injected home; the folder is created when missing; a second and third run on the same day give `-2` and `-3` and leave earlier files unchanged; nothing is written to the cwd, the app folder or the repository `reports/`; the guard allows only that folder (and the workspace) and blocks a sibling folder and `..` escapes; the skipped-run alert line. Update every existing test that reads reports from the app folder or the repository `reports/` (for example in `tests/`, `scripts/run.test.ts`, `src/report/reportWriter.test.ts`, `scripts/guard/readOnlyGuard.test.ts`, the cwd-independence test of task 6.10).
    - (5) Run `npm run build` (rebuild `dist/run.mjs`), `npm test` and `npm run typecheck`. Append the journal line as `.kiro/steering/journal.md` describes.
    - _Requirements: 3.8, 3.15, 8.1, 8.2, 8.7, 8.8, 8.11, 10.1, 11.16_

- [x] 8. README write-up
  - [x] 8.1 Write the README sections
    - Proof: README follows the Kiro Crew app template; CI ran 542 tests.
    - Extend `README.md` (keep the badge at the top) with: install steps, the schedule (Monday 09:00 local time of the computer running Crew, cron `0 9 * * 1`, and why: Crew treats `cron_expr` as the computer's local time), the Report_Directory `~/.kiro/crew/pack-watcher/reports/` (outside the app folder, so a Crew Sync keeps it; the repository `reports/` holds only `.gitkeep`), the Checkout_Path resolution (env `CLAWBACK_HOUR_PATH`, then the config file `~/.kiro/crew/pack-watcher.json` with `{"clawbackHourPath": "<path>"}`, which the owner creates as an install step; the `clawbackHourPath` setting in `app.json` is informational), the fixed 90-day threshold in the MCP server, the Link_Check with its network permission and the Link_User_Agent, the REDIRECT result and the Location column, `verify:install` with its PASS and FAIL output and what to do on FAIL, and that `minKiroCrewVersion` is unfilled with the steps to fill it (including the fallback of filling it before install if Crew rejects the placeholder).
    - Do not claim that `check_deadlines` makes network calls.
    - Add these README limits for the Link_Check: Node `fetch` joins repeated Location headers into one value, and it normalizes URL text without adding a query or fragment.
    - Add this README limit for runs: the in-process run lock is enough for a weekly run, and it does not protect against two separate processes.
    - _Requirements: 2.8, 14.4, 15.3, 22.7_

  - [x] 8.2 OWNER: First real run
    - Proof: first real run on 28 Nov 2026.
    - The owner waits for the first scheduled Monday run (or triggers one in Crew if the owner's Crew offers that) and looks at the result.
    - Report back: the file name in `~/.kiro/crew/pack-watcher/reports/`; the Freshness_Status and Links_Status; the Run_Date; the time the job actually fired compared with 09:00 on the host clock; the finished or failed state shown in the agent session output; any REDIRECT, BROKEN or UNREACHABLE rows.
    - _Requirements: 3.3, 3.6, 8.1, 8.2, 8.10, 20.6_

  - [x] 8.3 Checkpoint - Ensure all tests pass
    - Proof: CI ran 542 tests; `npm.cmd test` passed (542 tests) and `npm run typecheck` passed on 2 Dec 2026.
    - Ensure all tests pass, ask the user if questions arise.

- [ ] 9. Freshness board (LAST, lowest priority; the optional sub-tasks can be skipped and every other requirement is still met) (superseded by freshness-board)
  - Superseded by the spec freshness-board (`.kiro/specs/freshness-board/tasks.md`, 28 Nov 2026). Do not execute tasks 9.1 to 9.4 from this spec.
  - [ ]* 9.1 Add the data feed for the board (superseded by freshness-board)
    - Superseded by the spec freshness-board (`.kiro/specs/freshness-board/tasks.md`, 28 Nov 2026). The configSummary / `setAppConfig()` board-state write is not built from this task. If it was already added to `scripts/run.ts`, removing it is a separate change, not made here.
    - Create `src/report/configSummary.ts` to build the RunSummary object and call `setAppConfig()` from `scripts/run.ts` after writing the Report (design decision, no backend process). A failure of this call must not fail the run or change the Report.
    - Add example tests for the summary built from success and failure runs.
    - _Requirements: 21.2, 21.7_

  - [ ]* 9.2 Build the board page and declare it (superseded by freshness-board)
    - Superseded by the spec freshness-board (`.kiro/specs/freshness-board/tasks.md`, 28 Nov 2026). The `getAppConfig()` page is not built from this task.
    - Add `ui.pages` to `app.json`: route `/apps/pack-watcher`, label "Freshness board", an icon. Create `ui/src/PackWatcherBoard.tsx` following the Build your first app Vite and externals setup. Read the summary with `getAppConfig()`. Show the Run_Date, a link to the Latest_Report file, one row per source and one per Unique_URL, with the HTTP status and Location_Display on REDIRECT rows (plain text, never a link). Show the text label next to the colour on every row (green for fresh and OK, red for STALE, BROKEN and UNREACHABLE, amber for REDIRECT, neutral for NOT FETCHED) with a contrast ratio of at least 4.5:1.
    - Show "No report yet. The first run is Monday 09:00, this computer's local time." when there is no report, show a failed section's status and message in place of its rows while the other section still shows, and show "Latest report could not be read" with the file name and error when the data cannot be read. The page writes nothing, starts no run and makes no network request.
    - _Requirements: 21.1, 21.2, 21.3, 21.4, 21.5, 21.6, 21.7, 21.8, 21.9_

  - [ ]* 9.3 Write the board tests (superseded by freshness-board)
    - Superseded by the spec freshness-board (`.kiro/specs/freshness-board/tasks.md`, 28 Nov 2026). Board tests belong to that spec.
    - Add example and snapshot tests, kept apart from the rest of the suite: labels and colours, empty state, failed section, unreadable data, Location shown as plain text.
    - _Requirements: 21.2, 21.3, 21.4, 21.6, 21.7, 21.8, 21.9_

  - [ ]* 9.4 OWNER: Verify the board's data path (superseded by freshness-board)
    - Superseded by the spec freshness-board (`.kiro/specs/freshness-board/tasks.md`, 28 Nov 2026). The `getAppConfig()` data-path check belongs to that spec.
    - The owner opens `/apps/pack-watcher` after a run and checks that the board shows the report. If it cannot read the summary, the fallback from the design is to add the documented config endpoint path to `permissions.api` and read it through `useAppApi()`.
    - Report back: whether `getAppConfig()` worked from the page without a `permissions.api` entry.
    - _Requirements: 21.2_

## Notes

- Tasks marked with `*` are optional and can be skipped. Only the Freshness board sub-tasks carry `*`, by the user's request. Test tasks are not optional.
- Each task references specific requirements for traceability.
- Property tests validate universal properties. Example tests validate specific cases and the Error Handling table.
- Task 7.3 (Crew-native settings and alerts) is a required task added by owner decision D. Its owner check is item (h) of task 6.6.
- OWNER tasks (6.4, 6.5, 6.6, 7.2, 8.2, 9.4) must not be run by an agent. They appear in the dependency graph only to fix their order.
- The schedule fix (6.9) edits `requirements.md` and `design.md` for the local-time schedule (Requirement 3.2).

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2"] },
    { "id": 2, "tasks": ["1.3", "1.4", "2.1", "2.2"] },
    { "id": 3, "tasks": ["1.5", "2.3"] },
    { "id": 4, "tasks": ["2.4"] },
    { "id": 5, "tasks": ["2.5", "2.6", "2.7"] },
    { "id": 6, "tasks": ["2.8"] },
    { "id": 7, "tasks": ["3.1", "3.2", "4.1", "5.1"] },
    { "id": 8, "tasks": ["3.3", "3.4", "4.2", "5.2"] },
    { "id": 9, "tasks": ["5.3"] },
    { "id": 10, "tasks": ["6.1"] },
    { "id": 11, "tasks": ["6.2", "6.3"] },
    { "id": 12, "tasks": ["6.7"] },
    { "id": 13, "tasks": ["6.8"] },
    { "id": 14, "tasks": ["6.9"] },
    { "id": 15, "tasks": ["6.10"] },
    { "id": 16, "tasks": ["6.11"] },
    { "id": 17, "tasks": ["6.4"] },
    { "id": 18, "tasks": ["6.5"] },
    { "id": 19, "tasks": ["6.6"] },
    { "id": 20, "tasks": ["7.1"] },
    { "id": 21, "tasks": ["7.2"] },
    { "id": 22, "tasks": ["7.3"] },
    { "id": 23, "tasks": ["7.4"] },
    { "id": 24, "tasks": ["7.5"] },
    { "id": 25, "tasks": ["8.1"] },
    { "id": 26, "tasks": ["8.2"] },
    { "id": 27, "tasks": ["8.3"] },
    { "id": 28, "tasks": ["9.1"] },
    { "id": 29, "tasks": ["9.2"] },
    { "id": 30, "tasks": ["9.3", "9.4"] }
  ]
}
```
