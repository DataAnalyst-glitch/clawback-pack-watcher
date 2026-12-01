# Requirements Document

## Introduction

The Freshness board shows the Latest_Report of Pack Watcher at a glance: which pack sources `check_deadlines` calls STALE, and which pack links are REDIRECT, BROKEN, or UNREACHABLE. The existing spec `pack-watcher` (Requirement 21 and the design section "How the Freshness board gets its data") planned the board as a `ui.pages` page fed by `getAppConfig()`. The owner has replaced that plan with an app backend.

**Owner decision.** A read-only Board_Backend reads the Report_Directory (`~/.kiro/crew/pack-watcher/reports/`, outside the installed app folder, so a Crew Sync keeps it). The Gateway serves the Board_Backend through its proxy path `/apps/clawback-pack-watcher/api/*`. The Board_Backend never writes, deletes, or modifies anything, report files included, and makes no external network request. Fresh/STALE values are copied from the Latest_Report and never recomputed.

**Source findings update.** Reading the KiroCrew source on 2026-11-28 showed that a `ui.pages` page is an ESM bundle served from `/apps/{name}/ui/{path}`, not an HTML page served by a backend. The board is therefore two parts: a read-only Board_Backend that serves JSON and raw Report text, and a Board_Page bundle that fetches that JSON through `useAppApi()`. See "Source findings" below.

**Scope.** This spec replaces Requirement 21 of `pack-watcher` and the board data path in its design. Requirements 1 to 20 and 22 of `pack-watcher` are unchanged. The weekly run, the Report format, and the Report_Directory are owned by `pack-watcher`. This spec only reads that output.

**Source-confirmed facts** (KiroCrew repository `kirodotdev/KiroCrew`, branch `main`, and the [Manifest reference](https://kiro.dev/docs/crew/apps/manifest/)):

- The Manifest `backend` block has the fields `entryPoint`, `port` (default `"auto"`), `healthCheck` (default `"/health"`), `routes`, and `type` (`"python"`, `"asgi"`, `"node"`, `"exec"`, or `""`).
- `src/kiro_crew/apps/backend.py` starts a Node backend when `backend.type` is `"node"` or the entry point ends in `.js`, `.mjs`, or `.cjs`. The command is `node <entry>`, with the app root as working directory, the environment variable `PORT` set, and `NODE_ENV=production`. Crew finds Node through nvm, `PATH`, or standard install directories. Crew runs `npm install` in a directory that has a `package.json` and no `node_modules`. Backends of type `exec` (shell launchers) are refused on native Windows, so this app uses type `node`.
- `src/kiro_crew/apps/routes_proxy.py` (`handle_app_api_proxy`) forwards `/apps/{name}/api/{path}` to the app backend as `/api/{path}`, keeps the query string, and drops `?token=`. It answers 400 for `..` in the path, 403 when the app is disabled, 502 when no backend is reachable, and 403 for the token of another app.
- `src/kiro_crew/apps/proxy_auth.py` signs forwarded requests with the HMAC header `X-KiroCrew-Proxy` (version 2 adds a nonce and the header `X-KiroCrew-Principal`). The Gateway signs both versions on every forwarded request. The Board_Backend requires the version 2 signature and verifies it with the secret in the environment variable `KIROCREW_PROXY_SECRET`.

## Glossary

- **Pack_Watcher**: The Kiro Crew app `clawback-pack-watcher` described by the spec `pack-watcher`.
- **Board_Backend**: The read-only Node HTTP server of this spec, bundled as `dist/board.mjs`, started by Crew through the Manifest `backend` block.
- **Freshness_Board**: The board shown to the maintainer in the Crew dashboard. The Board_Page renders it from Board_Data (term from `pack-watcher`).
- **Board_Page**: The `ui.pages` ESM bundle (a React component that uses `@kirocrew/app-sdk`, which the host provides) that fetches Board_Data from the Board_Proxy_Path through `useAppApi()` and renders the Freshness_Board.
- **Report_Directory**: The folder `<os.homedir()>/.kiro/crew/pack-watcher/reports/` (term from `pack-watcher`).
- **Report**: A Markdown file named `<YYYY-MM-DD>-pack-watch.md` or `<YYYY-MM-DD>-pack-watch-<n>.md` that Pack_Watcher writes for one run (term from `pack-watcher`).
- **Latest_Report**: The Report with the newest Run_Date. When several Reports share that Run_Date, the one with the highest `<n>` suffix, and the file without a suffix counts as lowest (term from `pack-watcher`).
- **Run_Date**: The date `YYYY-MM-DD` in the file name and top-level heading of a Report.
- **Gateway**: The local Crew HTTP service (term from `pack-watcher`).
- **Board_Proxy_Path**: The Gateway path `/apps/clawback-pack-watcher/api/*`. The Board_Backend receives the same request as `/api/*`.
- **Proxy_Signature**: The HMAC headers that the Gateway adds to a forwarded request: `X-KiroCrew-Proxy` (version 1, which the Board_Backend does not accept as authentication) and `X-KiroCrew-Proxy-Nonce` and `X-KiroCrew-Proxy-V2` (version 2, which the Board_Backend requires on every request except `GET` and `HEAD /health`). The header `X-KiroCrew-Principal` is added only when the Manifest sets `backend.signedPrincipal`, which the Board_Backend does not use.
- **Request_Target**: The raw request target (path and query, with no `?` when the query is empty) that the Board_Backend receives.
- **Proxy_Secret**: The value of the environment variable `KIROCREW_PROXY_SECRET`.
- **Board_Data**: The JSON object the Board_Backend builds from the Latest_Report (Requirement 3).
- **Report_Parser**: The Board_Backend component that converts Report Markdown into Board_Data or a parse failure.
- **Freshness_Section**: The `## Freshness` section of a Report. Its table has the columns kind, id, asOf, days old, and status.
- **Links_Section**: The `## Links` section of a Report. A completed section has the summary line, the Links_Table, and the list under `### No official page`.
- **Links_Table**: The Links_Section table with the columns URL, HTTP status, result, Location, and used by.
- **Freshness_Status**: The line `Freshness_Status: <value>` of a Report. The value is `ok` or begins with `failed:`.
- **Links_Status**: The line `Links_Status: <value>` of a Report. The value is `ok`, begins with `skipped:`, or begins with `failed:`.
- **Section_Message**: The text of a Report section whose status is not `ok`, shown in place of the table.
- **Location_Display**: The text of the Location column of a REDIRECT row, as defined by Requirement 19 of `pack-watcher`: the Location_Value, possibly truncated, `(no Location header)`, or `(empty Location header)`.
- **Status_Label**: One of the text labels `fresh`, `STALE`, `OK`, `REDIRECT`, `BROKEN`, `UNREACHABLE`, `NOT FETCHED`.
- **Read_Only_Guard**: The Kiro hook of this repository that blocks agent file writes outside the Workspace_Root (term from `pack-watcher`).
- **Workspace_Root**: `c:\Users\ADMIN\Documents\clawback-pack-watcher`.
- **Manifest**: The `app.json` file at the root of the repository.

## Requirements

### Requirement 1: Declare and start the Board_Backend

**User Story:** As the owner, I want Crew to start the board backend with the app, so that the board is available without a separate step.

#### Acceptance Criteria

1. THE Manifest SHALL declare a `backend` block with `type` set to `"node"` and `entryPoint` set to `dist/board.mjs`, and SHALL leave `port` and `healthCheck` at their defaults (`"auto"` and `"/health"`).
2. THE Manifest SHALL omit `backend.routes`, `backend.webOrigin`, and `backend.signedPrincipal` (Source findings 2, 1, and 3).
3. THE Pack_Watcher SHALL ship `dist/board.mjs` as a committed, self-contained bundle that imports only Node.js built-in modules, and SHALL ship no `package.json` in the backend directory or under `dist/`, so that Crew starts it with `node dist/board.mjs` and runs no `npm install` step.
4. WHEN Crew starts the Board_Backend, THE Board_Backend SHALL listen on the port in the environment variable `PORT`.
5. THE Board_Backend SHALL bind to the loopback address `127.0.0.1` only.
6. IF the environment variable `PORT` is missing or is not an integer from 1 to 65535, THEN THE Board_Backend SHALL print one line naming the problem to stderr and exit with a non-zero code.
7. THE Board_Backend SHALL resolve the Report_Directory from `os.homedir()` and SHALL NOT resolve it from the working directory or the app folder.
8. WHEN the Board_Backend receives `GET /health` or `HEAD /health`, THE Board_Backend SHALL answer status 200 with a JSON body that holds `{"status": "ok"}`, whether or not the Report_Directory exists.
9. THE Manifest SHALL declare, for the board, a `ui.pages` entry for the Board_Page and the `permissions.api` entry `/apps/clawback-pack-watcher/api`, and SHALL add no `permissions.network`, `permissions.storage`, or `permissions.cron` entry for the board.
10. WHEN the Gateway probes the health path, THE Board_Backend SHALL answer the unsigned loopback `GET /health` directly with a 2xx status and no redirect, for the life of the backend process.

### Requirement 2: Read-only and no external network access

**User Story:** As the owner, I want a guarantee that the board cannot change reports or reach the internet, so that the board is safe to leave running.

#### Acceptance Criteria

1. THE Board_Backend SHALL access the file system only through read operations: listing a directory, reading file metadata, and reading file content.
2. THE Board_Backend SHALL NOT create, write, append, rename, move, copy, delete, truncate, or change the permissions of any file or folder, including the Report_Directory and every Report.
3. THE Board_Backend SHALL NOT create the Report_Directory when the Report_Directory does not exist.
4. THE Board_Backend SHALL NOT start a child process, and SHALL NOT trigger, start, or schedule a Pack_Watcher run.
5. THE Board_Backend SHALL make no outbound network request, including requests to a pack URL, a Location_Value, and the Gateway.
6. WHEN the Board_Backend receives a request that carries a valid Proxy_Signature (Requirement 7) and a method other than `GET` or `HEAD`, THE Board_Backend SHALL answer status 405 with the header `Allow: GET, HEAD` and SHALL change no state.
7. THE Pack_Watcher SHALL include a test that fails IF the source of the Board_Backend imports a Node.js write API (`fs` write, append, rename, unlink, rm, mkdir, copyFile, truncate, chmod, or their promise forms, or `createWriteStream`), `child_process`, `http.request`, `https.request`, `net.connect`, `fetch`, or `dgram`.
8. THE Pack_Watcher SHALL include a test that runs the Board_Backend against a temporary Report_Directory, sends the series of requests with a test secret and a valid test version 2 Proxy_Signature on each request except `/health`, and verifies that, after that series, the names, sizes, modification times, and contents of all files in that directory are unchanged and no new entry exists.
9. THE Read_Only_Guard and the task-safety rules of this repository SHALL continue to apply to the work that implements this spec, and no task of this spec SHALL write outside the Workspace_Root.

### Requirement 3: Find the Latest_Report

**User Story:** As a maintainer, I want the board to pick the newest report on its own, so that I always see the last run.

#### Acceptance Criteria

1. WHEN the Board_Backend builds Board_Data, THE Board_Backend SHALL list the Report_Directory and select the Latest_Report from the entries whose file name matches `^\d{4}-\d{2}-\d{2}-pack-watch(-\d+)?\.md$` and whose type is a regular file.
2. THE Board_Backend SHALL ignore every other entry in the Report_Directory, including folders, symbolic links, `.gitkeep`, and files with other names.
3. THE Board_Backend SHALL choose the Latest_Report by the Run_Date first and by the numeric `<n>` suffix second, with the file without a suffix as the lowest.
4. THE Board_Backend SHALL read the Latest_Report on every request and SHALL NOT cache Board_Data between requests, so that a Report written after the Board_Backend started appears on the next request.
5. IF the Report_Directory does not exist, or contains no matching file, THEN THE Board_Backend SHALL answer with Board_Data that has `state` set to `"no-report"`.
6. IF the Report_Directory cannot be listed, THEN THE Board_Backend SHALL answer with Board_Data that has `state` set to `"error"`, the Report_Directory path, and the operating system error message.
7. IF the Latest_Report is larger than 1 MiB (1,048,576 bytes), THEN THE Board_Backend SHALL NOT read the file and SHALL answer with Board_Data that has `state` set to `"error"`, the file name, and the message "report file too large". (1 MiB is an assumption: the Report written by `pack-watcher` is a few kilobytes.)
8. IF the Latest_Report cannot be read, THEN THE Board_Backend SHALL answer with Board_Data that has `state` set to `"error"`, the file name, and the operating system error message.
9. THE Board_Backend SHALL take every file name it reads from the directory listing and SHALL NOT use any part of a request path, query string, or header to build a file path.

### Requirement 4: Parse the Report

**User Story:** As a maintainer, I want the report values shown exactly as the weekly run wrote them, so that the board never contradicts the report.

#### Acceptance Criteria

1. WHEN the Report_Parser receives the Markdown of a Report, THE Report_Parser SHALL extract the Run_Date from the top-level heading `# Pack Watcher report: <Run_Date>`, the generation time from the `Generated:` line, the Freshness_Status, and the Links_Status.
2. WHEN the Freshness_Status is `ok`, THE Report_Parser SHALL extract the country and data date from the line `The tool reported data as of <date> for country <country>.`, the summary values from the line `Summary: <X> of <Y> sources are STALE.`, and one row per Freshness_Section table row with the fields kind, id, asOf, days old, and status.
3. THE Report_Parser SHALL copy the status of each Freshness row (`fresh` or `STALE`), each days-old value, and each asOf value exactly as written in the Report, and SHALL NOT compute an age, a status, or a threshold.
4. WHEN a Freshness row has the days-old value `n/a`, THE Report_Parser SHALL represent the days-old value as null and keep the status as written.
5. WHEN the Links_Status is `ok`, THE Report_Parser SHALL extract the summary counts from the line `Links: <a> OK, <b> REDIRECT, <c> BROKEN, <d> UNREACHABLE, <e> NOT FETCHED, <f> no official page.`, one row per Links_Table row with the fields URL, HTTP status, result, Location_Display, and used by, and the ids listed under `### No official page`.
6. THE Report_Parser SHALL read a Links_Table cell that the Report writes as inline code by removing the code delimiters, and SHALL turn each `\|` in a cell into `|`.
7. WHEN the result of a Links_Table row is not `REDIRECT` and the Location cell is `-`, THE Report_Parser SHALL represent the Location_Display as null.
8. WHEN the Freshness_Status or the Links_Status is not `ok`, THE Report_Parser SHALL extract that status and the Section_Message, which is the text of the section after its heading, with the fence lines removed, and SHALL return no table rows for that section.
9. THE Report_Parser SHALL treat a section independently of the other section, so that a failed Links_Section does not prevent the Freshness rows from being returned, and a failed Freshness_Section does not prevent the Links rows from being returned.
10. IF the number of parsed Freshness rows differs from the summary value Y, or the number of rows with status `STALE` differs from the summary value X, THEN THE Report_Parser SHALL return a parse failure that names both numbers.
11. IF the Run_Date, the Freshness_Status, or the Links_Status line is missing, or a table row has a wrong number of cells, or a Status_Label is not one of the values of the Glossary, THEN THE Report_Parser SHALL return a parse failure that names the first offending line.
12. WHEN the Latest_Report is parsed successfully, THE Board_Backend SHALL answer with Board_Data that has `state` set to `"ok"`.
13. IF the Report_Parser returns a parse failure, THEN THE Board_Backend SHALL answer with Board_Data that has `state` set to `"error"`, the file name, and the parse failure message.
14. FOR ALL Report values produced by the `renderReport` function of `pack-watcher` (`src/report/reportRenderer.ts`) from valid inputs, parsing the rendered text SHALL produce Board_Data whose rows, statuses, counts, and Location_Display values equal the inputs (round-trip property, tested with property-based tests, including cell values that contain `|`, backticks, and control characters).
15. THE Pack_Watcher SHALL include an example-based test that parses the committed sample `reports/2026-11-28-pack-watch.md` and checks 10 Freshness rows, 5 Links_Table rows, 1 REDIRECT row with its Location_Display, and 10 ids under "No official page".

### Requirement 5: Serve the board through the Board_Proxy_Path

**User Story:** As a maintainer, I want the board reachable through the Gateway, so that I open it inside Crew with no extra port to manage.

#### Acceptance Criteria

1. WHEN the Board_Backend receives `GET /api/board`, THE Board_Backend SHALL answer status 200 with the header `Content-Type: application/json; charset=utf-8` and the Board_Data as the body.
2. THE Board_Data SHALL contain: `state` (`"ok"`, `"no-report"`, or `"error"`), the Latest_Report file name, the Run_Date, the generation time, the Freshness_Status, the Links_Status, the Freshness rows with the summary, the Links_Table rows with the summary counts, the ids under "No official page", and the Section_Message of each section whose status is not `ok`.
3. WHEN the Board_Backend receives `GET /api/board/report`, THE Board_Backend SHALL answer status 200 with the Latest_Report text as `text/plain; charset=utf-8`, so that the board can link to the Latest_Report file. IF no Latest_Report exists, THEN THE Board_Backend SHALL answer status 404.
4. WHEN the Board_Backend receives a request with a valid Proxy_Signature for a path that matches none of `/api/board` and `/api/board/report`, THE Board_Backend SHALL answer status 404 with a JSON error body.
5. THE Board_Backend SHALL ignore the query string, and SHALL answer the same Board_Data for the same Report_Directory content.
6. IF an unexpected error occurs while the Board_Backend handles a request, THEN THE Board_Backend SHALL answer status 500 with a JSON error body that holds a short message and no stack trace, and SHALL continue to serve later requests.
7. THE Board_Backend SHALL send the header `Cache-Control: no-store` on every response.
8. THE Board_Backend SHALL send the header `X-Content-Type-Options: nosniff` on every response.
9. THE Board_Backend SHALL answer each ordinary request within 30 seconds, which is the Gateway's bound for an ordinary response.
10. THE Pack_Watcher SHALL include a test that sends the paths of criteria 1 to 4 to the Board_Backend, once as the Gateway forwards them (no `?token=`, because the Gateway drops it) and once with an added `?token=x` query string, each with a valid test version 2 Proxy_Signature computed over that request's raw Request_Target (except `/health`, which is sent unsigned), and verifies the status codes and content types.

### Requirement 6: Show the board

**User Story:** As a maintainer, I want to see stale sources and broken links with clear labels, so that I know what to re-verify or fix.

#### Acceptance Criteria

1. WHEN Board_Data has `state` `"ok"`, THE Freshness_Board SHALL show the Run_Date, the generation time, a link to `/apps/clawback-pack-watcher/api/board/report` labelled with the Latest_Report file name, one row per Freshness row, and one row per Links_Table row.
2. THE Freshness_Board SHALL show on each REDIRECT row the HTTP status and the Location_Display as plain text, and SHALL NOT turn a Location_Value or a pack URL into a link.
3. THE Freshness_Board SHALL show each row with its Status_Label and a status colour: green for `fresh` and `OK`, red for `STALE`, `BROKEN`, and `UNREACHABLE`, amber for `REDIRECT`, and a neutral colour for `NOT FETCHED`.
4. THE Freshness_Board SHALL show the Status_Label as text on every row, so that colour is never the only signal.
5. THE Freshness_Board SHALL use text and background colours with a contrast ratio of at least 4.5:1, following the WCAG 2.x AA guideline for normal text, as a guideline and not as a certified conformance claim.
6. THE Freshness_Board SHALL show the Freshness summary (`X of Y sources are STALE`) and the Links summary counts above their tables.
7. THE Freshness_Board SHALL show the values of Freshness rows exactly as Board_Data holds them, so that `fresh` and `STALE` are the labels copied from the Latest_Report.
8. IF Board_Data has `state` `"no-report"`, THEN THE Freshness_Board SHALL show the message "No report yet. The first run is Monday 09:00, this computer's local time."
9. IF a section of the Latest_Report has a status that begins with `failed:` or `skipped:`, THEN THE Freshness_Board SHALL show that status and its Section_Message in place of the rows of that section, and SHALL still show the rows of the other section when that section is `ok`.
10. IF Board_Data has `state` `"error"`, THEN THE Freshness_Board SHALL show the message "Latest report could not be read" with the file name, when known, and the error message.
11. THE Board_Page SHALL render every value taken from a Report (ids, URLs, Location_Display, Section_Message, file name, error message) as text, and SHALL NOT insert any such value as HTML (no `dangerouslySetInnerHTML`).
12. THE Board_Page SHALL send no network request other than `GET` requests to the Board_Proxy_Path, and SHALL contain no form, button, or control that writes or triggers a run.
13. THE Pack_Watcher SHALL include tests that render Board_Data containing `<script>`, `"`, `'`, `&`, and `|` in every Report-derived field and verify that the rendered output contains those characters as text and contains no element created from those values.
14. THE Board_Page SHALL load no script, stylesheet, font, image, or frame from another host.
15. THE Board_Page SHALL be an ESM bundle declared by a `ui.pages` entry that uses only the fields `route`, `label`, `icon`, `iconUrl`, `iconInactiveUrl`, `entryPoint`, and `mountFunction`, SHALL treat `@kirocrew/app-sdk` as external, and SHALL fetch Board_Data from `/apps/clawback-pack-watcher/api/board` through `useAppApi()` with `GET` only.

### Requirement 7: Authenticate requests from the Gateway

**User Story:** As the owner, I want the backend to accept only requests that came through the Gateway, so that other local processes cannot read the board through the backend port.

#### Acceptance Criteria

1. WHEN the Board_Backend receives a request other than `GET /health` or `HEAD /health`, THE Board_Backend SHALL require a valid version 2 Proxy_Signature, which means all of the following hold: the header `X-KiroCrew-Proxy-Nonce` holds exactly 32 lowercase hex characters; the header `X-KiroCrew-Proxy-V2` holds `<ts>:<hex>`; `<ts>` is 1 to 12 ASCII digits; the absolute difference between the current time and `<ts>` is at most 60 seconds; and `<hex>` equals `hmac_sha256(Proxy_Secret, "v2:<ts>:<nonce>:<method>:<Request_Target>:<sha256(body)>")`, computed over the raw Request_Target as received. The Board_Backend implements this check itself with `node:crypto` (Source findings 1).
2. IF the version 2 Proxy_Signature is missing, malformed, stale, tampered, replayed, or refused because the replay cache is full, THEN THE Board_Backend SHALL answer status 401 with a JSON error body that contains no Report data, no secret, no expected signature, and no request header values, and SHALL serve no Board_Data and no Report text for that request.
3. IF the environment variable `KIROCREW_PROXY_SECRET` is missing or empty, THEN THE Board_Backend SHALL answer status 401 to every request except `GET /health` and `HEAD /health`, and SHALL print one line to stderr that states the secret is missing, without printing any secret value.
4. THE Board_Backend SHALL compare signatures as bytes with a constant-time comparison.
5. THE Board_Backend SHALL accept each `X-KiroCrew-Proxy-Nonce` value once, using one replay cache that lives as long as the backend process and refuses new nonces, instead of evicting old ones, when the cache is full. The replay check SHALL run after the signature check, so that a request with an invalid signature does not consume a nonce.
6. IF a request carries a valid version 1 `X-KiroCrew-Proxy` header and no valid version 2 Proxy_Signature, THEN THE Board_Backend SHALL answer status 401 as in criterion 2, because the version 1 header is not required and is not a substitute for version 2.
7. THE Board_Backend SHALL answer `GET /health` and `HEAD /health` without any Proxy_Signature, with a 2xx status and no redirect (Requirement 1, criterion 10).
8. THE Board_Backend SHALL write the Proxy_Secret, the signature headers, and the request headers to no log, no response, and no file.
9. THE Pack_Watcher SHALL include tests with a valid version 2 signature, a missing version 2 header, a missing nonce, malformed headers, a stale timestamp, a tampered Request_Target, a tampered body hash, a replayed nonce, a full replay cache, a valid version 1 header with no valid version 2, and a missing secret, using test secrets and no real Crew secret, and verifying that every rejection is a 401 whose body holds no Report data.

### Requirement 8: Verification at install

**User Story:** As the owner, I want a short checklist for the points I could not confirm from source, so that I close them right after install.

#### Acceptance Criteria

1. THE Pack_Watcher SHALL document in the README the steps to verify, after install, each open item of this spec, with the command or URL to use and the result to report back.
2. WHEN the owner opens `/apps/clawback-pack-watcher/api/board` through the Gateway after install, THE Board_Backend SHALL answer with Board_Data (Open Item 1 closes when this works).
3. THE Pack_Watcher SHALL list in the README these owner install checks: the Windows start of `dist/board.mjs` by Crew and a passing health check; the acceptance of the `permissions.api` entry `/apps/clawback-pack-watcher/api` at install, and whether owner approval is needed; the `ui.pages` export that the host calls; and that the Board_Page loads and shows Board_Data.
4. THE Pack_Watcher SHALL provide a command `npm run verify:board` that starts the Board_Backend on a free loopback port against a temporary Report_Directory that holds a copy of `reports/2026-11-28-pack-watch.md`, requests the paths of Requirement 5 with a test secret and a valid test version 2 Proxy_Signature (a fresh nonce on each request, computed over the raw Request_Target), also checks that an unsigned request and a request with only a valid version 1 header are answered 401 with no Report data, prints `verify:board: PASS` followed by one line per check, and exits with code 0. IF a check fails, THEN THE command SHALL print `verify:board: FAIL`, the failed check, and exit with a non-zero code. The command SHALL write nothing outside the operating system temporary directory and SHALL send no request to a host other than the loopback address.

### Requirement 9: Supersede the pack-watcher board plan

**User Story:** As the owner, I want one board plan in the specs, so that no task builds the superseded `getAppConfig()` board.

#### Acceptance Criteria

1. THE design and tasks of this spec SHALL state that Requirement 21 of `pack-watcher` and the design section "How the Freshness board gets its data" are superseded by this spec.
2. THE Pack_Watcher SHALL NOT call `setAppConfig()` to store board data, and SHALL add as `permissions.api` entry for the board only `/apps/clawback-pack-watcher/api`.
3. THE Pack_Watcher SHALL build the Freshness_Board after all requirements of `pack-watcher` other than its Requirement 21 are complete, because the board has the lowest priority.
4. THE edits to `.kiro/specs/pack-watcher/` that record the supersession SHALL be made by the owner or in a separate, explicitly approved task, and THIS spec makes none.

## Source findings

Read on 2026-11-28 from `kirodotdev/KiroCrew`, branch `main`. Paths are relative to the repository root, and line numbers are for that read. These findings close the Open Items of the earlier draft that matched them.

### Finding 1: Proxy authentication (closes former Open Item 2)

1. WHEN the Gateway forwards a request, THE Gateway SHALL send `X-KiroCrew-Proxy: <ts>:<hmac_sha256(secret, "<ts>:<method>:<target>:<sha256(body)>")>`, where `<target>` is the raw request target the backend receives (`src/kiro_crew/apps/proxy_auth.py` lines 6-9, 81-94, 127-129).
2. THE verifier of `proxy_auth.py` SHALL accept `<ts>` only as ASCII digits, at most 12, with `abs(now - ts) <= 60` seconds, SHALL compare as bytes in constant time, and SHALL fail closed on a missing secret, missing header, or malformed header (lines 58, 64, 111-126, 130-142).
3. THE Gateway SHALL send, for version 2, `X-KiroCrew-Proxy-Nonce: <32 lowercase hex>` and `X-KiroCrew-Proxy-V2: <ts>:<hmac_sha256(secret, "v2:<ts>:<nonce>:<method>:<target>:<sha256(body)>")>` (lines 22-31, 60-61, 200-207, 226-265).
4. THE version 2 replay cache SHALL accept each nonce once, SHALL live as long as the backend process, SHALL refuse new ids when full instead of evicting, and SHALL run its check last (lines 156-181, 265).
5. A backend that verifies only version 1 keeps working with the Gateway (lines 30-31). By owner decision, the Board_Backend does not use that path: it requires version 2 on every request except `GET` and `HEAD /health`, and rejects a request with only a valid version 1 header (Requirement 7).
6. THE Gateway SHALL pass the secret in the environment variable `KIROCREW_PROXY_SECRET`, set at spawn in `src/kiro_crew/apps/backend.py` line 942 (`proxy_auth.py` lines 15-17, 57, 97-99). The spawn reads `PORT` from the environment it builds (`backend.py` line 854).
7. THE Gateway health probe SHALL be unsigned (`proxy_auth.py` lines 19-20). `docs/app-kit/manifest-reference.md` line 1867 states that the health path must answer an unsigned loopback `GET` directly with a 2xx and no redirect, and the Gateway re-polls it for the life of the backend.
8. THE Gateway SHALL strip caller-sent `X-KiroCrew-Proxy`, `-V2`, `-Nonce`, and `-Principal` headers (`src/kiro_crew/apps/routes_proxy.py` lines 143-154) and SHALL sign version 1 and version 2 on every forwarded request (lines 405-433).
9. THE Gateway SHALL forward `/apps/{name}/api/{path}` as `/api/{path}` (target built at `routes_proxy.py` line 385), keep the query string, and drop `?token=` (`_PROXY_STRIP_QUERY_PARAMS`, line 167). The handler `handle_app_api_proxy` starts at line 271. It answers 400 "invalid path" for `..` in the path (line 290), 403 for the token of another app (line 332), 403 for a disabled app (`app_not_enabled`, line 366), and 502 "has no reachable backend" when no reachable backend exists (line 374). An ordinary response is bounded at 30 seconds (`_PROXY_TIMEOUT = 30`, `routes_proxy.py` line 52; `docs/app-kit/api-reference.md` line 3577).
10. THE Gateway SHALL add `X-KiroCrew-Principal` only when the Manifest sets `backend.signedPrincipal` to true (`src/kiro_crew/apps/manifest_sections.py` lines 565-568, 587-588; `api-reference.md` lines 3750-3760). THE Manifest of this app SHALL leave `signedPrincipal` unset.
11. **Documented only, not verified in source.** The Node helper `verifyProxyRequest(req, appName, opts)` is named at https://kiro.dev/docs/crew/apps/sdk/. The KiroCrew repository holds only the Python client (`packages/` has only `kirocrew-client-py`). THE Board_Backend SHALL implement the check itself with `node:crypto` (Requirement 7).

### Finding 2: `backend.routes` (closes former Open Item 3)

1. THE field `backend.routes` is a free string, "Base route path for the backend", for example `/api/apps/oncall-watchtower` (`manifest_sections.py` line 563, line 604 `str(data.get("routes", ""))` with no validation, lines 583-584 write it only when non-empty; `docs/app-kit/manifest-reference.md` lines 1854-1858, 1868).
2. FOR a process backend, THE proxy SHALL NOT read `backend.routes`. It resolves the backend from the tracked port, then `backend.port`, then the MCP URL (`routes_proxy.py` lines 191-223). A comment at line 207 mentions `backend.routes`, and no code reads it (lines 208-212 use `backend.port`).
3. THE Manifest of this app SHALL omit `backend.routes`. The API is reached at `/apps/clawback-pack-watcher/api/{path}` regardless.

### Finding 3: How a page reaches the backend (closes former Open Item 1, in part)

1. A `ui.pages` entry has only `route`, `label`, `icon`, `iconUrl`, `iconInactiveUrl`, `entryPoint`, and `mountFunction` (`manifest_sections.py` lines 249-262; `manifest-reference.md` lines 410-430). It does not point at a page served by a backend.
2. THE page SHALL be an ESM bundle (a React component using `@kirocrew/app-sdk`, which the host provides and which is marked external), served from `/apps/{name}/ui/{path}` (`docs/app-kit/getting-started.md` lines 74-132; `src/kiro_crew/apps/token_auth.py` lines 1043-1049).
3. THE page SHALL reach the backend through `useAppApi()`. The scoped client refuses any path that `permissions.api` does not cover (`website/src/app-sdk/scopedApi.ts` lines 243-260; `api-reference.md` lines 54-57, 94-100). That code has no exemption for the app's own `/apps/<name>/api` proxy, so the Manifest SHALL list `/apps/clawback-pack-watcher/api` in `permissions.api`. A bare entry covers itself and its slash-delimited children (`scopedApi.ts` line 200; `api-reference.md` lines 94-96).
4. Consequence: the earlier endpoint `GET /api/board/page` (a backend-rendered HTML document) does not match how the dashboard shows an app page. It is removed. Its escaping, header, and accessibility rules moved to the Board_Page (Requirement 6).
5. THE Manifest SHALL NOT set `backend.webOrigin` (`manifest_sections.py` lines 569-572; `manifest-reference.md` line 1871). That field serves the backend on its own origin without Gateway signing, which would drop the proxy authentication.
6. **Not in source.** The export that the host calls (a default React component per `getting-started.md` line 104, or a function named by `mountFunction`, default `"mount"`) was not found. `AppHost.tsx` and 60 other files under `website/src` were searched, and no consumer of `mountFunction` was located. See Open Item 2.

### Finding 4: Permissions for a Node backend (closes former Open Items 4 and 5, in part)

1. No permission field gates the start of a backend. The spawn reads only `manifest.backend` (`backend.py` lines 308-340, 985-1000). Node is chosen by `backend.type == "node"` and started as `node <entry>` with the app root as working directory and the environment variables `PORT` and `NODE_ENV=production` (line 994). The only manifest check that ties a permission to a feature is that `crons` requires `permissions.cron` (`src/kiro_crew/apps/manifest.py` lines 251-270).
2. THE board SHALL NOT need `permissions.network` (external requests, none made), `permissions.storage` (app-scoped storage, not used), or `permissions.cron`. The existing `permissions.network` of `pack-watcher` serves its link check and is unchanged.
3. THE Board_Backend needs no permission entry to read the Report_Directory. The spawn passes `HOME`, `USERPROFILE`, and `SystemRoot` through (`src/kiro_crew/apps/registry_pipeline/subprocess_env.py` lines 39-68, `_SAFE_ENV_KEYS`; `backend.py` lines 853-858 build the environment with `minimal_env`), so `os.homedir()` works in the backend.
4. THE Gateway SHALL start the backend through the OS sandbox wrapper. Native Windows has no sandbox backend, so the process runs unconfined there (`manifest-reference.md` lines 2603-2614).
5. WHEN a Node backend has a `package.json` and no `node_modules`, THE Gateway SHALL run `npm install --production` (`manifest-reference.md` lines 1888-1895). The board therefore ships no `package.json` (Requirement 1, criterion 3).
6. Source shows that an `exec` (shell launcher) backend is refused on native Windows and a Node backend is not (`backend.py` lines 308-340; `manifest-reference.md` lines 1873-1880, 1882-1886). An actual start on the owner's Windows PC is not verified. See Open Item 4.
7. THE Manifest of this app SHALL therefore hold: `backend` with `type` `"node"` and `entryPoint` `dist/board.mjs`, a `ui.pages` entry, and `permissions.api` set to `["/apps/clawback-pack-watcher/api"]`, in addition to what `pack-watcher` already declares.

## Assumptions

1. The endpoint names `/api/board` and `/api/board/report` are decisions of this spec, not Crew requirements.
2. The Board_Backend runs with the same home directory as the cron run that writes the Reports (Finding 4, criterion 3 shows `HOME` and `USERPROFILE` are passed).
3. The owner runs native Windows, where the backend is unconfined by a sandbox (Finding 4, criterion 4). On POSIX a sandbox might confine reads outside the app folder. That is not in source and is out of scope.
4. The Latest_Report is always written by the `pack-watcher` `renderReport` function. A hand-edited Report that breaks the format shows the "could not be read" message and is not repaired.

## Open Items

1. **`permissions.api` entry at install. Closed, verified 2026-12-02 (Crew v0.13.1, Windows).** Sync showed no trust dialog, so no owner approval was needed, and requests forwarded to `/apps/clawback-pack-watcher/api` worked (tasks 10.2, 10.5). Earlier text: source shows that the page needs `/apps/clawback-pack-watcher/api` in `permissions.api` (Finding 3, criterion 3). Whether the host accepts that entry at install, and whether the owner must approve it, is not in source. Verify at install.
2. **Page export. Closed, verified 2026-12-02 (Crew v0.13.1, Windows).** After the `ui.entry` fix the page rendered from `ui/page.mjs` with no `mountFunction` set (task 10.3). Earlier text: the export that the host calls for a `ui.pages` bundle (default React component or the function named by `mountFunction`) is not located in source (Finding 3, criterion 6). Verify at install, and invent no `ui.pages` field.
3. **Node signature helper (documented only).** `verifyProxyRequest` is documented at https://kiro.dev/docs/crew/apps/sdk/ and is absent from the KiroCrew repository. The Board_Backend implements the version 2 check itself. Verify against the installed Crew version with `npm run verify:board` and a real forwarded request.
4. **Windows start-up. Closed, verified 2026-12-02 (Crew v0.13.1, Windows).** Crew started `dist/board.mjs` and it served data; the health check was not reported separately (task 10.1). Earlier text: source does not refuse a Node backend on native Windows. Verify on the owner's PC that Crew starts `dist/board.mjs` and that the health check passes.
5. **Report_Directory read from the backend. Closed, verified 2026-12-02 (Crew v0.13.1, Windows).** The board read `2026-11-28-pack-watch.md` with `state` ok (task 10.4). Earlier text: source shows that `HOME` and `USERPROFILE` reach the backend. Verify at install that the Board_Backend lists the Report_Directory.
6. **Disabled or stopped app behaviour.** The proxy answers 403 when the app is disabled and 502 when no backend is reachable. The board shows no custom message for these cases, because the Gateway, not the Board_Backend, produces them.
