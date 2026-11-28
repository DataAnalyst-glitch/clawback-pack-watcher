# Requirements Document

## Introduction

Pack Watcher is a Kiro Crew app, packaged with an `app.json` manifest per the [Kiro Crew apps documentation](https://kiro.dev/docs/crew/apps/). Once a week, on Monday at 09:00 local time of the computer running Crew, it does two checks on the India pack (`country: "IN"`) and writes one dated Markdown report to `~/.kiro/crew/pack-watcher/reports/` (the Report_Directory, outside the installed app folder so that a Crew Sync keeps it).

1. **Freshness check.** It calls the `check_deadlines` MCP tool, parses the tool's text output into report rows, and copies the tool's `fresh` or `STALE` verdict into the report. The tool decides using a fixed 90-day threshold inside the MCP server. Pack Watcher never recomputes it. `check_deadlines` makes no network calls.
2. **Link check.** It reads `packages/packs/in.json` from the clawback-hour checkout, collects every source `url`, and sends one read-only GET to each unique URL. It reports each link as OK, REDIRECT, BROKEN, UNREACHABLE, or NOT FETCHED. For a REDIRECT it shows the HTTP status code and the `Location` header value as received, so the maintainer can update the pack. The `Location` value is display text only and is never requested.

The link check exists because of a real miss. On 26 November 2026 a 404 on an official NPCI page was found by hand (clawback-hour `docs/FRICTION_LOG.md`, entry F-076). The weekly link check finds such cases without a person having to stumble on them. At the time of writing the India pack has 5 unique source URLs. That count is an observation, not a limit.

The app is read-only with respect to the pack. It does not modify the pack, call write tools on it, or control sessions. Its only network traffic is the GET requests to URLs found in the pack. A Kiro hook blocks agent file writes outside this repository, above all into the clawback-hour checkout. Inside the repository, normal development edits are allowed. The watcher's own permissions, not the hook, limit what the watcher writes, which is the Report_Directory only. A GitHub Actions workflow runs `npm test`, including property-based tests for the output parser and the pure link-check functions. The app declares least-privilege permissions, which users review in the trust dialog on install.

A Crew dashboard page, the Freshness board, shows the latest report. It has the lowest priority. Every other requirement can be satisfied without it, and it is built last.

The workspace is `c:\Users\ADMIN\Documents\clawback-pack-watcher` on Windows. The MCP server (`mcp/pack-validator/src/tools.ts` and `server.ts`) lives in a separate local clawback-hour checkout. The related installed Kiro power `clawback-pack-builder` builds and validates packs. Pack Watcher does not use that power.

## Glossary

- **Pack_Watcher**: The Kiro Crew app described by this document.
- **Crew**: The Kiro Crew host that installs the app, reconciles its declared resources, and runs its cron jobs.
- **Manifest**: The `app.json` file that declares the app's contributions, settings, and permissions.
- **Permissions_Block**: The `permissions` section of the Manifest (api, events, mcpTools, storage, cron, network).
- **India_Pack**: The Clawback Hour country pack for India. `check_deadlines` selects it with `country` set to `"IN"`. Its data file is `packages/packs/in.json` in the Checkout_Path.
- **check_deadlines**: The Clawback Hour MCP tool that Pack_Watcher calls. Its input is `{"country": "IN", "today": "YYYY-MM-DD"}`. Its output is text.
- **Tool_Output**: The text returned by `check_deadlines`. On success it has this shape:
  - First line: `check_deadlines: IN as of <date>`.
  - Then one Source_Line per source.
  - Last line: `Summary: X of Y sources older than 90 days.`
- **Source_Line**: One line of Tool_Output in the form `<kind> <id>: asOf <YYYY-MM-DD>, <N> days old, fresh|STALE`, where `<kind>` is one of `meta`, `deadline`, `step`, or `contact`. A source whose date cannot be read appears as `<kind> <id>: asOf unreadable, STALE`.
- **Source_Kind**: The `<kind>` of a Source_Line: `meta`, `deadline`, `step`, or `contact`.
- **Tool_Error**: A tool result flagged `isError`. For a broken pack its text begins with `check_deadlines: E-PACK-INVALID`.
- **Report_Row**: The parsed form of one Source_Line, with fields kind, id, asOf (a date or `unreadable`), days old (a whole number or absent when asOf is `unreadable`), and status (`fresh` or `STALE`).
- **Parsed_Output**: The parsed form of a successful Tool_Output: the header (country and date), the list of Report_Rows, and the summary (X and Y).
- **Output_Parser**: The Pack_Watcher component that converts Tool_Output into Parsed_Output or a parse failure.
- **Output_Printer**: The Pack_Watcher component that renders Parsed_Output back into Tool_Output text.
- **Run_Date**: The calendar date (YYYY-MM-DD, local time of the machine running Crew) on which a run starts. Pack_Watcher passes it to `check_deadlines` as `today`.
- **Stale_Threshold**: The 90-day age above which `check_deadlines` reports a source as `STALE`. The threshold is fixed in the MCP server. Pack_Watcher has no threshold of its own.
- **Report**: A Markdown file Pack_Watcher writes for one run. It has a Freshness section and a Links section.
- **Freshness_Status**: The status of the Freshness section of a Report: `ok` or a value beginning with `failed:`.
- **Links_Status**: The status of the Links section of a Report: `ok`, `skipped: <reason>`, or a value beginning with `failed:`. The sandbox failure value is "failed: pack file not readable by the sandbox". The link check failure value is "failed: link check error".
- **Crew_Sandbox**: The restricted environment in which Crew runs the app, limited to the Permissions_Block.
- **Report_Directory**: The folder `<os.homedir()>/.kiro/crew/pack-watcher/reports/` (shown as `~/.kiro/crew/pack-watcher/reports/`), next to the Checkout_Config_File. It lies outside the installed app folder, so a Crew Sync never removes Reports. THE Pack_Watcher creates it, including missing parent folders, when it does not exist. The `reports/` folder of this repository is no longer written by runs.
- **Checkout_Path**: The absolute path of a local clawback-hour checkout, resolved at the start of a run in this order: (1) the environment variable `CLAWBACK_HOUR_PATH`, when it is set and not empty; (2) the key `clawbackHourPath` in the Crew_App_Config; (3) the key `clawbackHourPath` in the Checkout_Config_File.
- **Gateway**: The local Crew HTTP service at `http://localhost:5476` (the port comes from the environment variable `KIROCREW_PORT` when set).
- **Crew_App_Config**: The configuration object of this app stored by the Gateway and read with `GET /api/apps/clawback-pack-watcher/config`. Its keys are declared in `setup.configSchema` of the Manifest: `clawbackHourPath`, `packFile`, and `country`.
- **Pack_File_Setting**: The Crew_App_Config key `packFile`: a path relative to the Checkout_Path, default `packages/packs/in.json`.
- **Country_Setting**: The Crew_App_Config key `country`: a string, default `IN`. It is the `country` input of `check_deadlines` and the country label of the Report.
- **Alert_Line**: The single stdout line of a run that starts with `[alert] `: the Run_Notification text, `all clear: <report file name>`, or `run failed: report not written`. The final message of the cron agent repeats it, and the dashboard bell shows that message.
- **Run_Notification**: One plain-text message that Pack_Watcher sends to the Crew dashboard with `POST /api/send-message` after a run (Requirement 3 criteria 7 to 10). Its text is also the body of the Alert_Line.
- **Checkout_Config_File**: The JSON file `.kiro/crew/pack-watcher.json` in the home directory of the user running Crew (resolved with `os.homedir()`, never from the working directory), containing `{"clawbackHourPath": "<path>"}`. It lies outside the installed app folder so that Crew's app sync never removes it.
- **MCP_Server**: The clawback-hour pack-validator server, started with the command `node --import tsx mcp/pack-validator/src/server.ts` and the working directory set to the Checkout_Path.
- **Weekly_Job**: The Crew cron job, owned by Pack_Watcher, that starts a run every Monday at 09:00 local time of the computer running Crew.
- **Failed_Run**: A run whose Report has a Freshness_Status or a Links_Status that begins with `failed:`.
- **Pack_File**: The file `packages/packs/in.json` under the Checkout_Path.
- **Pack_Source**: One source entry in the Pack_File. A Pack_Source has either a `url` or the status `needs-official-url`.
- **Link_Check**: The weekly check that collects the URLs in the Pack_File, sends one GET request to each unique URL, and classifies the outcome.
- **Unique_URL**: A `url` value from the Pack_File, counted once however many Pack_Sources carry it. Two URLs are the same when their strings are identical.
- **No_Official_Page**: A Pack_Source with the status `needs-official-url`. It has no `url`, is never fetched, and is listed in the Report as "no official page".
- **Link_Result**: The classification of a Unique_URL: `OK` (HTTP 2xx), `REDIRECT` (HTTP 3xx), `BROKEN` (HTTP 4xx or 5xx, or any other status code), `UNREACHABLE` (timeout or network error), or `NOT FETCHED` (scheme other than `http` or `https`, or malformed URL).
- **Location_Value**: The value of the `Location` response header of a REDIRECT response, exactly as received. It is display text only. Pack_Watcher never resolves it, never normalizes it, and never uses it in a request.
- **Location_Display_Limit**: The maximum number of characters of a Location_Value shown in a Report: 200.
- **Location_Display**: The text shown in the Location column of a REDIRECT row, built by the rules of Requirement 19.
- **Links_Table**: The Report table with the columns URL, HTTP status, result, Location, and used by. It has one row per Unique_URL.
- **Link_Request_Timeout**: The maximum time one GET request may take, from start to the end of the response headers: 15 seconds (a decision, see Decisions).
- **Link_Concurrency_Limit**: The maximum number of GET requests in flight at the same time: 4 (a decision, see Decisions).
- **Link_User_Agent**: The fixed `User-Agent` header value Pack_Watcher sends on every GET request. It names the app and states that the request is a read-only weekly check.
- **Fake_HTTP_Layer**: A test double that replaces the real HTTP client so that tests make no live network request.
- **Crew_Version_Placeholder**: The value in the Manifest field `minKiroCrewVersion` that marks it as not yet filled by the owner. Its exact text is `UNFILLED`.
- **Read_Only_Guard**: The Kiro hook in this repository that runs on PreToolUse for Write_Tools and blocks writes outside the Workspace_Root.
- **Write_Tool**: An agent tool that creates, modifies, deletes, renames, or moves files: `fs_write`, `fs_append`, `str_replace`, `delete_file`, `semantic_rename`, and `smart_relocate`.
- **Workspace_Root**: `c:\Users\ADMIN\Documents\clawback-pack-watcher`, the root of this repository.
- **CI_Workflow**: The GitHub Actions workflow file `.github/workflows/ci.yml`.
- **Install_Verification**: The owner-run command `npm run verify:install` that checks, under the Crew_Sandbox permissions and without writing anything, that the Checkout_Path and the Pack_File can be read (Requirement 22).
- **Freshness_Board**: The Crew dashboard page of Pack_Watcher, declared under `ui.pages` in the Manifest, that shows the latest Report. It has the lowest priority. Defined by the freshness-board spec; see Requirement 21's note.
- **Latest_Report**: The Report in the Report_Directory with the newest Run_Date. When several Reports share that Run_Date, it is the one with the highest `<n>` suffix, and the file without a suffix counts as lowest.

## Requirements

### Requirement 1: Package as a Crew app

**User Story:** As a Clawback Hour maintainer, I want Pack_Watcher packaged as a standard Crew app, so that I can install and run it with the Crew tooling.

#### Acceptance Criteria

1. THE Pack_Watcher SHALL provide a Manifest named `app.json` at the root of its git repository.
2. THE Manifest SHALL declare the Weekly_Job, the agent or skill that performs a run, and the `clawbackHourPath` setting.
3. THE Manifest SHALL declare `minKiroCrewVersion` as described in Requirement 15.
4. THE Pack_Watcher SHALL use the default Crew mode (`resources: "gateway"`, `lifecycle: "gateway"`).
5. THE Pack_Watcher SHALL contain only files that survive Crew installation, meaning no symlinks and no dependence on `node_modules` or `.git` content.
6. WHERE the app requires a build step, THE Pack_Watcher SHALL complete that build step during Crew installation without network access beyond what the build tooling needs.
7. THE Pack_Watcher SHALL run through a committed, self-contained bundle `dist/run.mjs` (all dependencies inlined) started with the command `node "$HOME/.kiro/crew/apps/clawback-pack-watcher/dist/run.mjs"`, and SHALL resolve the Report_Directory and every other app file from the location of that script, never from the working directory. Reason: the first real Crew run (28 Nov 02:57) ran in the cron's own workspace folder `cron_b782c1b8` and failed with `ERR_MODULE_NOT_FOUND` for the package `tsx`, because Crew gives each cron its own workspace folder and copies installed apps to `~/.kiro/crew/apps/{name}/`, so a run cannot rely on the working directory or on this repository's `node_modules`. The MCP_Server start command of Requirement 4 criterion 2 is unchanged and uses the clawback-hour checkout's own dependencies.

### Requirement 2: Least-privilege permissions

**User Story:** As a user installing the app, I want it to request only the access it needs, so that I can approve the trust dialog with confidence.

#### Acceptance Criteria

1. THE Permissions_Block SHALL list `check_deadlines` as the only entry in `mcpTools`.
2. THE Permissions_Block SHALL set `network` to `true`, because the Link_Check sends GET requests. The Manifest reference defines `permissions.network` as a boolean with no allow-list, so `true` is the narrowest declaration the Manifest supports.
3. THE Pack_Watcher SHALL use the network permission only for the GET requests of the Link_Check (Requirement 17), and SHALL enforce in code that every request targets a Unique_URL from the Pack_File, verified by the tests of Requirement 13 criterion 19.
4. THE Permissions_Block SHALL request no session-control access (starting, steering, or stopping sessions).
5. THE Permissions_Block SHALL declare `cron` access limited to the Weekly_Job.
6. THE Permissions_Block SHALL declare `storage` access limited to writing Reports to the Report_Directory.
7. THE Permissions_Block SHALL omit `api` and `events` entries that no requirement in this document needs.
8. THE Pack_Watcher SHALL NOT claim in the Manifest, the README, or a Report that `check_deadlines` makes network calls, because it makes none.
9. THE Pack_Watcher SHALL send, besides the Link_Check GET requests, only calls to the Gateway on the loopback address (Requirement 4 criteria 10 to 12 and Requirement 3 criterion 10). The Manifest reference documents `network` only for outbound access and lists no permission for the Gateway, so no extra permission is declared (verify at install, see the design).

### Requirement 3: Weekly schedule

**User Story:** As a maintainer, I want the check to run every Monday morning in India without my involvement, so that I learn about aging sources and broken links regularly.

#### Acceptance Criteria

1. WHEN the app is installed, THE Pack_Watcher SHALL register exactly one Weekly_Job owned by the app.
2. THE Weekly_Job SHALL fire every Monday at 09:00 local time of the computer running Crew, using the cron expression `0 9 * * 1` with no timezone key. Reason: the owner's install on 28 Nov showed Crew Schedule displaying `30 3 * * 1` as "3:30 AM · Mon" on a PC set to India Standard Time with no UTC label, and the Manifest reference documents no cron timezone field, so Crew evaluates `cron_expr` in the local time of the computer.
3. WHEN the Weekly_Job fires, THE Pack_Watcher SHALL start one run that performs the freshness check and the Link_Check.
4. IF a run is still in progress when the Weekly_Job fires, THEN THE Pack_Watcher SHALL skip the new run and record the skip in the Crew job state.
5. THE Pack_Watcher SHALL manage only the cron job it created.
6. WHEN a run starts, finishes, or fails, THE Pack_Watcher SHALL show the matching running, finished, or failed state through the Report file and the agent session output (the console reporter). The Crew SDK documents no call to set a run state, so THE Pack_Watcher SHALL call no such API.
7. WHEN a run ends, THE Pack_Watcher SHALL print exactly one Alert_Line on stdout, which is the primary alert. WHEN the Report has at least one source with status `STALE`, at least one link with the Link_Result `BROKEN`, `UNREACHABLE`, or `REDIRECT`, or a Freshness_Status or Links_Status that begins with `failed:`, THE Alert_Line SHALL be `[alert] ` followed by the Run_Notification text of criterion 8. Reason: the Crew run of 28 Nov 03:53 logged "[gateway] app secret not found", and the owner found no `.app_secret` file anywhere under `~/.kiro/crew` for this app, so a cron script cannot call the Crew API, while the final message of the cron agent already appears in the dashboard bell.
8. THE text of the Run_Notification SHALL be one line of fewer than 500 characters that states the Run_Date, the number of STALE, BROKEN, UNREACHABLE, and REDIRECT results, and the Report file name (for example "Pack Watcher 2026-11-28: 2 STALE, 1 BROKEN, 0 UNREACHABLE, 1 REDIRECT. Report: ~/.kiro/crew/pack-watcher/reports/2026-11-28-pack-watch.md"), and for a failed section SHALL name that section and its failed status. THE text SHALL contain no URL from the Pack_File, no Location_Value, and no secret or token.
9. WHEN a run has no STALE source, no BROKEN, UNREACHABLE, or REDIRECT link, and no status beginning with `failed:`, THE Pack_Watcher SHALL print the Alert_Line `[alert] all clear: <report file name>`.
10. WHERE the Gateway secret is available, THE Pack_Watcher SHALL also send the Run_Notification with `POST /api/send-message` and the JSON body `{"text": "<text>"}`, authenticated as stated in Requirement 4 criterion 12. IF the secret is unavailable, THEN THE Pack_Watcher SHALL skip this call without a console error line. IF the Gateway cannot be reached, answers with an error status (including 401), or does not answer within 5 seconds, THEN THE Pack_Watcher SHALL NOT fail the run and SHALL NOT change or withhold the Report or the Alert_Line.
11. IF the Report could not be written, THEN THE Pack_Watcher SHALL still print one Alert_Line that states the failure in place of a report file name, for example `[alert] run failed: report not written`.
12. THE Alert_Line SHALL be printed whether or not the Report write or the Gateway call succeeds, SHALL contain no newline, and SHALL be the only stdout line that starts with `[alert] `.
13. WHEN the pack-watcher-agent finishes a run, THE final message of the agent SHALL start with the Alert_Line copied word for word from the stdout of the script, followed by one short sentence, and THE agent SHALL NOT reword the counts.
14. IF the stdout of the script has no Alert_Line, THEN THE final message of the agent SHALL say that the run produced no alert line and SHALL quote the last stdout line.
15. IF a run starts while another run is still in progress, THEN THE Pack_Watcher SHALL print the single Alert_Line `[alert] run skipped: a previous run is still in progress`, write no Report, and end the run without a crash.

### Requirement 4: Clawback-hour checkout setting and MCP server start

**User Story:** As a maintainer, I want to point the app at my local clawback-hour checkout, so that the app can start the MCP server and read the pack file from the right place.

#### Acceptance Criteria

1. THE Pack_Watcher SHALL resolve the Checkout_Path at the start of each run from the first of these three sources that supplies a non-empty string: (1) the environment variable `CLAWBACK_HOUR_PATH`, (2) the key `clawbackHourPath` in the Crew_App_Config, (3) the key `clawbackHourPath` in the Checkout_Config_File. THE Manifest SHALL declare `clawbackHourPath` in `setup.configSchema` with no default value. Reason: the first run through Crew (28 Nov 03:06) failed with "failed: checkout path not configured" because the Crew documentation gives no way to pass app settings to a cron agent, so neither the setting nor the environment variable reached the run.
2. WHEN a run starts and the Checkout_Path is set and is an existing directory, THE Pack_Watcher SHALL start the MCP_Server with the command `node --import tsx mcp/pack-validator/src/server.ts` and the working directory set to the Checkout_Path.
3. IF a run starts and none of the environment variable `CLAWBACK_HOUR_PATH`, the Crew_App_Config, and the Checkout_Config_File supplies a Checkout_Path, THEN THE Pack_Watcher SHALL skip the `check_deadlines` call and the Link_Check, and write a dated Report whose Freshness_Status and Links_Status are both "failed: checkout path not configured" and whose message names all three sources: the environment variable `CLAWBACK_HOUR_PATH`, the Crew_App_Config key `clawbackHourPath`, and the full path of the Checkout_Config_File.
4. IF a run starts and the Checkout_Path does not exist or is not a directory, THEN THE Pack_Watcher SHALL skip the `check_deadlines` call and the Link_Check, and write a dated Report whose Freshness_Status and Links_Status are both "failed: checkout path not found" and that contains the configured path.
5. IF the MCP_Server fails to start or exits before returning a result, THEN THE Pack_Watcher SHALL treat the failure as an unavailable tool (see Requirement 9).
6. THE Pack_Watcher SHALL accept a Checkout_Path written with Windows drive letters and backslashes.
7. IF the Checkout_Config_File exists but cannot be read, is not valid JSON, or has a `clawbackHourPath` value that is not a string, THEN THE Pack_Watcher SHALL treat the Checkout_Path as not configured, write the Report of criterion 3 with the message additionally naming the Checkout_Config_File and the problem found, and end the run without a crash.
8. THE Pack_Watcher SHALL resolve the Checkout_Config_File from `os.homedir()` and SHALL NOT resolve it from the working directory.
9. WHEN a run starts, THE Pack_Watcher SHALL read the Pack_File_Setting and the Country_Setting from the Crew_App_Config, and SHALL use `packages/packs/in.json` and `IN` for a value that is absent or not a string.
10. IF the Gateway cannot be reached, returns an error status, does not answer within 5 seconds, or returns a body that holds no configuration object, THEN THE Pack_Watcher SHALL skip the Crew_App_Config as a source, SHALL NOT fail the run because of that error, and SHALL write one console line that names the problem.
11. WHERE the Crew_App_Config returns the settings either as the object itself or inside a `config` key, THE Pack_Watcher SHALL read the settings from either form and SHALL ignore any other shape.
12. WHEN the Pack_Watcher reads the Crew_App_Config, THE Pack_Watcher SHALL obtain the secret of the app from the environment variable `KIROCREW_PROXY_SECRET` when `KIROCREW_APP_NAME` equals `clawback-pack-watcher`, and otherwise from the file `apps/clawback-pack-watcher/.app_secret` under the directory named by `KIROCREW_HOME` (default `<os.homedir()>/.kiro/crew`), SHALL exchange it for a token (`POST /api/apps/clawback-pack-watcher/token` with the header `X-App-Secret`), and SHALL authenticate later Gateway calls with the cookie `mc_token_<port>=<token>`, where `<port>` is the Gateway port.
13. IF the secret is missing or empty, or the token exchange fails, THEN THE Pack_Watcher SHALL treat the Crew_App_Config as unavailable under criterion 10.

### Requirement 5: Obtain source data from check_deadlines

**User Story:** As a maintainer, I want the app to read freshness data through the existing MCP tool, so that no second freshness calculation of the pack exists.

#### Acceptance Criteria

1. WHEN a run starts with a valid Checkout_Path, THE Pack_Watcher SHALL call `check_deadlines` exactly once with the input `{"country": "<Country_Setting>", "today": "<Run_Date>"}`, where the Country_Setting is `IN` unless the Crew_App_Config sets another value. The Country_Setting only selects the `country` input and the Report label. The Pack_File is chosen by the Pack_File_Setting alone.
2. THE Pack_Watcher SHALL call no MCP tool other than `check_deadlines`.
3. THE Pack_Watcher SHALL obtain source ages and freshness status only through the Tool_Output.
4. THE Pack_Watcher SHALL leave the India_Pack files unchanged.

### Requirement 6: Parse Tool_Output into report rows

**User Story:** As a maintainer, I want the tool's text output turned into structured rows, so that the report is accurate and testable.

#### Acceptance Criteria

1. WHEN the Output_Parser receives a successful Tool_Output, THE Output_Parser SHALL produce a Parsed_Output containing the header country and date, one Report_Row per Source_Line in order of appearance, and the summary values X and Y.
2. WHEN a Source_Line has the form `<kind> <id>: asOf <YYYY-MM-DD>, <N> days old, fresh|STALE`, THE Output_Parser SHALL produce a Report_Row with that kind, id, asOf date, N as a whole number, and status.
3. WHEN a Source_Line has the form `<kind> <id>: asOf unreadable, STALE`, THE Output_Parser SHALL produce a Report_Row with asOf `unreadable`, no days-old value, and status `STALE`.
4. THE Output_Parser SHALL accept each Source_Kind `meta`, `deadline`, `step`, and `contact`.
5. THE Output_Parser SHALL take each status exactly as the Source_Line states it and SHALL NOT derive a status from the days-old value.
6. IF the number of Report_Rows differs from the summary value Y, THEN THE Output_Parser SHALL return a parse failure.
7. IF the number of Report_Rows with status `STALE` differs from the summary value X, THEN THE Output_Parser SHALL return a parse failure.
8. IF a Tool_Output lacks the header line, lacks the Summary line, or contains a line that matches none of the Source_Line forms, THEN THE Output_Parser SHALL return a parse failure that identifies the first offending line.
9. WHEN the Output_Parser receives a Tool_Error text beginning with `check_deadlines: E-PACK-INVALID`, THE Output_Parser SHALL return a pack-invalid result that carries the full error text.
10. THE Output_Printer SHALL render a Parsed_Output into Tool_Output text in the same line forms.
11. FOR ALL valid Parsed_Output values, parsing the printed text SHALL produce a Parsed_Output equal to the original (round-trip property).

### Requirement 7: Report source status from the tool

**User Story:** As a maintainer, I want the report to show which sources the tool calls stale, so that I know what to re-verify.

#### Acceptance Criteria

1. WHEN the Output_Parser returns a Parsed_Output, THE Pack_Watcher SHALL list every Report_Row in the Freshness section of the Report exactly once.
2. THE Pack_Watcher SHALL use the status (`fresh` or `STALE`) of each Report_Row exactly as `check_deadlines` reported it.
3. THE Pack_Watcher SHALL NOT compute its own staleness, age, or threshold.
4. WHEN a Report_Row has asOf `unreadable`, THE Pack_Watcher SHALL show the date as `unreadable` and the days old as `n/a` in the Report and keep the status `STALE`.
5. THE Report SHALL state that staleness is determined by `check_deadlines` with a 90-day threshold fixed in the MCP_Server.

### Requirement 8: Write a dated report

**User Story:** As a maintainer, I want a dated report for every run, so that I can compare source ages and link health over time.

#### Acceptance Criteria

1. WHEN a run finishes, THE Pack_Watcher SHALL write one Report to the Report_Directory.
2. THE Pack_Watcher SHALL name the Report `<Run_Date>-pack-watch.md`, where `<Run_Date>` has the form `YYYY-MM-DD`.
3. THE Pack_Watcher SHALL include the Run_Date in the Report's top-level heading.
4. THE Report SHALL contain a Freshness section with a summary of the total number of sources (Y) and the number of sources marked `STALE` (X), both taken from the Parsed_Output.
5. THE Freshness section SHALL contain one table row per Report_Row with the columns kind, id, asOf, days old, and status.
6. THE Freshness section SHALL list the Report_Rows in the order of the Tool_Output.
7. IF a file with the intended Report filename already exists, THEN THE Pack_Watcher SHALL write the new Report as `<Run_Date>-pack-watch-<n>.md`, where `<n>` is the lowest integer of 2 or more that names no existing file, and leave the existing file unchanged.
8. THE Pack_Watcher SHALL never overwrite, edit, or delete an earlier Report.
9. FOR ALL runs whose Tool_Output and Link_Check outcomes are the same, THE Report body, apart from the Run_Date and generation timestamp, SHALL be identical.
10. THE Report SHALL show the Freshness_Status and the Links_Status.
11. WHEN a run writes a Report, THE Pack_Watcher SHALL create the Report_Directory, including missing parent folders, if it does not exist, SHALL resolve it from `os.homedir()` and never from the working directory or the app folder, and SHALL write no Report into the `reports/` folder of this repository or of the installed app folder.

### Requirement 9: Failure handling

**User Story:** As a maintainer, I want a failed run to say so in a dated report, so that a silent failure is never mistaken for a clean result.

#### Acceptance Criteria

1. IF the `check_deadlines` tool is unavailable, THEN THE Pack_Watcher SHALL write a dated Report with Freshness_Status "failed: tool unavailable".
2. IF the Output_Parser returns a pack-invalid result, THEN THE Pack_Watcher SHALL write a dated Report with Freshness_Status "failed: pack invalid" and the full `E-PACK-INVALID` error text.
3. IF `check_deadlines` returns any other Tool_Error, THEN THE Pack_Watcher SHALL write a dated Report with Freshness_Status "failed: tool error" and the error message returned.
4. IF `check_deadlines` returns empty output, THEN THE Pack_Watcher SHALL write a dated Report with Freshness_Status "failed: empty output".
5. IF the Output_Parser returns a parse failure, THEN THE Pack_Watcher SHALL write a dated Report with Freshness_Status "failed: malformed output" and the parse failure description.
6. IF the Output_Parser returns a Parsed_Output with zero Report_Rows, THEN THE Pack_Watcher SHALL write a dated Report with Freshness_Status "failed: no sources found".
7. IF a Failed_Run occurs, THEN THE Pack_Watcher SHALL show the failed state through the Report file and the agent session output.
8. IF the Pack_Watcher cannot write the Report, THEN THE Pack_Watcher SHALL show the failed state with the write error message in the agent session output.
9. WHEN a Failed_Run produces a Report, THE Pack_Watcher SHALL follow the filename, heading, and no-overwrite rules of Requirement 8.
10. IF the call to `check_deadlines` has not returned within 60 seconds, THEN THE Pack_Watcher SHALL treat the call as a Tool_Error with the message "timeout".
11. WHEN a run ends because of a Requirement 4 checkout path failure, THE Pack_Watcher SHALL show the failed state through the Report file and the agent session output and follow the filename, heading, and no-overwrite rules of Requirement 8.
12. IF the freshness check fails, THEN THE Pack_Watcher SHALL still run the Link_Check and write the Links section of the Report, and the reverse SHALL also hold when the Link_Check fails and the freshness check succeeds.
13. IF the Link_Check fails (Requirement 20), THEN THE Pack_Watcher SHALL still write the Freshness section from the `check_deadlines` result.

### Requirement 10: Read-only behavior

**User Story:** As a maintainer, I want assurance that the watcher cannot change the pack, so that it is safe to leave running unattended.

#### Acceptance Criteria

1. THE Pack_Watcher SHALL write files only inside the Report_Directory.
2. THE Pack_Watcher SHALL send no network request other than the GET requests of the Link_Check to Unique_URLs found in the Pack_File and the calls to the Gateway of Requirement 4 criteria 10 to 12 and Requirement 3 criterion 10.
3. THE Pack_Watcher SHALL not start, steer, or stop any Crew session.
4. THE Pack_Watcher SHALL not invoke the `clawback-pack-builder` power.
5. THE Pack_Watcher SHALL not write to the Checkout_Path.
6. IF a run attempts an action outside the Permissions_Block, THEN THE Pack_Watcher SHALL abort that action, write a Report with status "failed: permission denied" in the section the action belongs to, and show the failed state in the agent session output.
7. THE Pack_Watcher SHALL read the Pack_File read-only.

### Requirement 11: Read-only guard hook

**User Story:** As a maintainer, I want a hook that blocks agent file writes outside this repository, so that an agent session cannot change the clawback-hour checkout or any other folder by mistake, while normal development in this repository continues.

#### Acceptance Criteria

1. THE Pack_Watcher SHALL provide the Read_Only_Guard as a Kiro hook file in `.kiro/hooks/` in this repository.
2. THE Read_Only_Guard SHALL use the trigger `PreToolUse` with a matcher that selects every Write_Tool.
3. WHEN a Write_Tool call targets a path that resolves inside the Workspace_Root, THE Read_Only_Guard SHALL exit with code 0 and allow the call, including paths under `.kiro/specs/`, `.kiro/steering/`, `docs/`, `reports/`, source folders, and `app.json`. Criterion 16 adds the one allowed folder outside the Workspace_Root. Requirement 11 criterion 16 adds the one allowed folder outside the Workspace_Root.
4. WHEN a Write_Tool call targets a path that resolves outside the Workspace_Root, including any path inside the Checkout_Path, THE Read_Only_Guard SHALL exit with code 2 and block the call.
5. WHEN a `smart_relocate` call is made, THE Read_Only_Guard SHALL check both the source path and the destination path and block the call if either is outside the Workspace_Root.
6. WHEN the Read_Only_Guard receives a path, THE Read_Only_Guard SHALL resolve it against the Workspace_Root if it is relative, convert backslashes to forward slashes, and remove `.` and `..` segments before comparing it with the Workspace_Root.
7. THE Read_Only_Guard SHALL compare path segments case-insensitively and SHALL match the Workspace_Root only on whole segments, so that `c:\Users\ADMIN\Documents\clawback-pack-watcher-old\x.md` is blocked.
8. IF a path contains a `..` segment that resolves outside the Workspace_Root (for example `reports\..\..\clawback-hour\x.md`), THEN THE Read_Only_Guard SHALL block the call.
9. IF a path is on another drive, is a UNC path, or begins with the Windows device or extended-length prefix `\\?\` or `\\.\`, THEN THE Read_Only_Guard SHALL block the call.
10. IF an existing ancestor of the target path is a symbolic link or junction whose real target is outside the Workspace_Root, THEN THE Read_Only_Guard SHALL block the call.
11. IF the Read_Only_Guard cannot determine the real path of an existing ancestor, THEN THE Read_Only_Guard SHALL block the call.
12. IF the Read_Only_Guard cannot parse its input or cannot find a target path in it, THEN THE Read_Only_Guard SHALL block the call.
13. WHEN the Read_Only_Guard blocks a call, THE Read_Only_Guard SHALL write to stderr a message that contains the normalized path, the Workspace_Root, and the sentence "Pack Watcher guard: writes outside this repository are blocked."
14. THE Read_Only_Guard SHALL write nothing to stdout other than a permission decision when it allows a call.
15. THE Pack_Watcher SHALL limit what the watcher writes to the Report_Directory through the app's own permissions (Requirement 2 and Requirement 10), not through the Read_Only_Guard.
16. WHEN a Write_Tool call targets a path that resolves inside the Report_Directory (home directory from `os.homedir()`), THE Read_Only_Guard SHALL exit with code 0 and allow the call, and every other path outside the Workspace_Root SHALL remain blocked under criteria 4 to 11.

### Requirement 12: Continuous integration

**User Story:** As a maintainer, I want tests to run on every push, so that parser regressions are caught early.

#### Acceptance Criteria

1. THE Pack_Watcher SHALL provide the CI_Workflow as a GitHub Actions workflow in `.github/workflows/ci.yml`.
2. WHEN a push or a pull request occurs, THE CI_Workflow SHALL run.
3. THE CI_Workflow SHALL check out the repository, set up Node.js, install dependencies with `npm ci`, and run `npm test`.
4. IF `npm test` exits with a non-zero code, THEN THE CI_Workflow SHALL fail.
5. THE CI_Workflow SHALL contain no steps other than those in criterion 3.
6. THE Pack_Watcher README SHALL display a status badge for the CI_Workflow near the top of the file.
7. THE badge SHALL link to the CI_Workflow runs page of this repository.
8. THE CI_Workflow SHALL NOT make live network requests to pack URLs; tests use the Fake_HTTP_Layer.

### Requirement 13: Property-based tests

**User Story:** As a developer, I want property-based tests for the parser and the pure link-check functions, so that unusual tool outputs or pack files do not produce wrong reports.

#### Acceptance Criteria

1. THE Pack_Watcher SHALL include property-based tests for the Output_Parser that run under `npm test`.
2. FOR ALL generated Tool_Output texts with a valid header, any mix of Source_Lines, and a Summary line whose X and Y match the lines, THE Output_Parser SHALL return a Parsed_Output whose row count equals Y.
3. FOR ALL generated Source_Lines of each Source_Kind (`meta`, `deadline`, `step`, `contact`) with a readable date, THE Output_Parser SHALL return a Report_Row with the same kind, id, asOf, days old, and status as the generated line.
4. FOR ALL generated Source_Lines of the unreadable-date form, THE Output_Parser SHALL return a Report_Row with asOf `unreadable` and status `STALE`.
5. FOR ALL generated Tool_Output texts, THE count of Report_Rows with status `STALE` SHALL equal the summary value X.
6. FOR ALL generated valid Parsed_Output values, parsing the Output_Printer text SHALL return a value equal to the original (round-trip property).
7. FOR ALL valid Tool_Output texts, THE Output_Parser SHALL return the same result when called twice on the same input (idempotence).
8. FOR ALL generated Tool_Output texts whose Summary line Y differs from the number of Source_Lines, THE Output_Parser SHALL return a parse failure.
9. FOR ALL generated Tool_Output texts with the header line removed, the Summary line removed, or a line that matches no form inserted, THE Output_Parser SHALL return a parse failure.
10. FOR ALL generated texts beginning with `check_deadlines: E-PACK-INVALID` followed by any text, THE Output_Parser SHALL return a pack-invalid result that carries the full text.
11. THE property-based tests SHALL generate at least 100 cases per property.
12. THE Pack_Watcher SHALL also include example-based tests for one header line, one Source_Line of each Source_Kind, one unreadable-date line, one Summary line, and one `E-PACK-INVALID` error text.
13. FOR ALL generated pack JSON documents, THE URL collection function SHALL return a list with no duplicates, in which every entry equals a `url` value of some Pack_Source, and the list length SHALL be at most the number of Pack_Sources that have a `url`.
14. FOR ALL generated pack JSON documents, applying URL deduplication to an already deduplicated list SHALL return the same list (idempotence).
15. FOR ALL generated pack JSON documents, THE number of Pack_Sources with the status `needs-official-url` SHALL equal the number of No_Official_Page entries returned by the collection function.
16. FOR ALL generated pairs of an HTTP status code or a failure outcome (timeout or network error), THE classification function SHALL return exactly one Link_Result, `OK` for 200 to 299, `REDIRECT` for 300 to 399, `BROKEN` for any other status code, and `UNREACHABLE` for a failure outcome.
17. FOR ALL generated lists of classified links, including REDIRECT rows, THE rendered Links_Table SHALL have exactly one row per Unique_URL, every row SHALL have the same number of cells, and the counts of OK, REDIRECT, BROKEN, UNREACHABLE, and NOT FETCHED in the Links summary line SHALL add up to the number of Unique_URLs.
18. FOR ALL generated pack JSON documents in which some Pack_Source has a `url` with a scheme other than `http` or `https`, or a malformed `url`, THE collection function SHALL mark that URL as not to be fetched, and the classification result SHALL be `NOT FETCHED`.
19. THE Pack_Watcher SHALL test the Link_Check network behavior with the Fake_HTTP_Layer only. FOR ALL generated pack JSON documents and generated 3xx responses with any Location_Value (absolute, relative, empty, missing, or very long), THE set of URLs requested through the Fake_HTTP_Layer SHALL be a subset of the Unique_URLs of the Pack_File, so that the Location_Value is never used for any request. The tests SHALL include an example where the Location_Value is an absolute URL that is not in the Pack_File and the Fake_HTTP_Layer records no request for it.
20. THE Pack_Watcher SHALL include example-based tests for a missing Pack_File, an unreadable Pack_File, a Pack_File that the Crew_Sandbox denies reading, and a Pack_File with invalid JSON.
21. THE Pack_Watcher SHALL include an example-based test that, when the Pack_File is not readable by the Crew_Sandbox, the Report has the Links_Status "failed: pack file not readable by the sandbox", no URL is requested through the Fake_HTTP_Layer, and the Freshness section is still written.
22. FOR ALL generated Location_Value inputs (missing, empty, relative, absolute, longer than the Location_Display_Limit, and containing `|`, backticks, or control characters), THE Location_Display function SHALL return text that follows the rules of Requirement 19, keeps the table row structure intact, and returns the same text when called twice on the same input.

### Requirement 14: Local development and installation

**User Story:** As a developer, I want to run and install the app locally on Windows, so that I can test it before publishing.

#### Acceptance Criteria

1. THE Pack_Watcher SHALL run under `kirocrew app dev` on Windows.
2. THE Pack_Watcher SHALL install from a local source path through `POST /api/apps/install`.
3. THE Pack_Watcher SHALL build file paths using separators and path APIs that work on Windows.
4. THE Pack_Watcher README SHALL describe install, the schedule (Monday 09:00 local time of the computer running Crew), the Report_Directory, the Checkout_Path resolution order and the Checkout_Config_File step, the fixed 90-day threshold in the MCP_Server, the Link_Check with its network permission and the Link_User_Agent, the REDIRECT result and the Location column, the Install_Verification, and the steps to fill `minKiroCrewVersion`.

### Requirement 15: minKiroCrewVersion placeholder

**User Story:** As the owner, I want the manifest to show clearly that the minimum Crew version is not filled in yet, so that no one guesses a version and I can fill in the real one after install.

#### Acceptance Criteria

1. THE Manifest SHALL contain the field `minKiroCrewVersion` with the Crew_Version_Placeholder as its value until the owner fills it.
2. THE owner SHALL fill `minKiroCrewVersion` with the Crew version installed on the owner's PC after installing the app; neither the spec nor the implementation SHALL propose or insert a version number.
3. THE README SHALL state that `minKiroCrewVersion` is unfilled and describe how the owner fills it.
4. WHILE `minKiroCrewVersion` equals the Crew_Version_Placeholder, THE `npm test` run SHALL report the line "minKiroCrewVersion: not filled" as a warning and SHALL still exit with code 0.
5. WHILE `minKiroCrewVersion` equals the Crew_Version_Placeholder, THE release check command `npm run check:release` SHALL print "minKiroCrewVersion: not filled" and exit with a non-zero code.
6. IF `minKiroCrewVersion` is neither the Crew_Version_Placeholder nor a dotted numeric version of the form `<major>.<minor>.<patch>`, THEN THE `npm test` run SHALL fail with a message that names the field and the value found.
7. WHEN `minKiroCrewVersion` holds a dotted numeric version, THE `npm run check:release` SHALL exit with code 0 for this check.

### Requirement 16: Collect link targets from the pack file

**User Story:** As a maintainer, I want the app to collect every official URL in the India pack, so that each is checked each week.

#### Acceptance Criteria

1. WHEN a run starts with a valid Checkout_Path, THE Pack_Watcher SHALL read the Pack_File, which is the Pack_File_Setting resolved under the Checkout_Path (default `packages/packs/in.json`), in read-only mode.
2. THE Pack_Watcher SHALL collect the `url` of every Pack_Source in the Pack_File.
3. THE Pack_Watcher SHALL reduce the collected URLs to Unique_URLs, keeping the order of first appearance.
4. THE Pack_Watcher SHALL record for each Unique_URL the ids of all Pack_Sources that carry it.
5. WHEN a Pack_Source has the status `needs-official-url`, THE Pack_Watcher SHALL treat it as a No_Official_Page, not fetch anything for it, and list its id in the Report under "no official page".
6. IF the Pack_File does not exist, THEN THE Pack_Watcher SHALL set the Links_Status to "failed: pack file not found" and include the expected path.
7. IF the Pack_File exists but cannot be read, THEN THE Pack_Watcher SHALL set the Links_Status to "failed: pack file unreadable" and include the operating system error message.
8. IF the Pack_File content is not valid JSON, THEN THE Pack_Watcher SHALL set the Links_Status to "failed: pack file invalid JSON" and include the parser error message.
9. IF the Pack_File is valid JSON and contains no Pack_Source with a `url` and no No_Official_Page, THEN THE Pack_Watcher SHALL set the Links_Status to "failed: no sources found".
10. WHEN the Links_Status is a failure, THE Pack_Watcher SHALL write a Links section that shows the status and the message, SHALL NOT end the run abnormally, and SHALL still write the Freshness section.
11. IF the Crew_Sandbox denies reading the Pack_File or the directory that contains it, THEN THE Pack_Watcher SHALL set the Links_Status to "failed: pack file not readable by the sandbox" and include the expected path and the denial message.
12. WHEN the Links_Status is "failed: pack file not readable by the sandbox", THE Pack_Watcher SHALL stop the Link_Check section, send no GET request, and show in the Links section the sentence "No URL list was used because the Pack_File could not be read."
13. THE Pack_Watcher SHALL obtain Unique_URLs only from the Pack_File and SHALL NOT take URLs from any other source, including a built-in list, earlier Reports, the README, a cache, or a guess.
14. WHEN the Links_Status is any failure, THE Pack_Watcher SHALL still write the Freshness section from the `check_deadlines` result, as stated in Requirement 9 criterion 13.
15. IF the Pack_File_Setting is an absolute path (including a drive letter, UNC, or leading separator) or contains a `..` segment, THEN THE Pack_Watcher SHALL read no file, send no GET request, and set the Links_Status to "failed: pack file path not allowed" with the value found, and SHALL still write the Freshness section.

### Requirement 17: Fetch each unique URL once, read-only

**User Story:** As a maintainer, I want one polite read-only request per official URL, so that the check is safe for the sites it touches.

#### Acceptance Criteria

1. WHEN the Link_Check runs, THE Pack_Watcher SHALL send exactly one HTTP GET request to each Unique_URL whose scheme is `http` or `https`.
2. THE Pack_Watcher SHALL use only the GET method and SHALL NOT use HEAD, POST, PUT, PATCH, DELETE, or OPTIONS.
3. THE Pack_Watcher SHALL send the Link_User_Agent as the `User-Agent` header on every request.
4. THE Link_User_Agent SHALL be one fixed string that contains the app name "Pack Watcher" and the words "read-only weekly check", and SHALL be identical on every request; the exact string is a design detail.
5. THE Pack_Watcher SHALL send no request body, no cookies, no `Authorization` or `Proxy-Authorization` header, no `Referer` header, and no query string or fragment that is not part of the Unique_URL as written in the Pack_File.
6. THE Pack_Watcher SHALL discard any `Set-Cookie` response header without storing it.
7. THE Pack_Watcher SHALL NOT follow redirects, and SHALL report a 3xx response with its own status code and its Location_Value (Requirement 19).
8. THE Pack_Watcher SHALL NOT request any URL that is not a Unique_URL in the Pack_File, including a Location_Value, a redirect target, a URL found in a response body, or a URL derived from another URL. THE Pack_Watcher SHALL NOT resolve, normalize, or parse a Location_Value for use in a request.
9. WHEN a Unique_URL has a scheme other than `http` or `https`, or cannot be parsed as an absolute URL, THE Pack_Watcher SHALL send no request for it and SHALL report it with the Link_Result `NOT FETCHED` and the HTTP status `none`.
10. THE Pack_Watcher SHALL end each request that has not completed within the Link_Request_Timeout and classify it as `UNREACHABLE`.
11. THE Pack_Watcher SHALL have at most the Link_Concurrency_Limit requests in flight at one time.
12. THE Pack_Watcher SHALL read at most the response status line and headers of each response, and SHALL close the connection without reading the body.

### Requirement 18: Classify link results

**User Story:** As a maintainer, I want each link marked OK, REDIRECT, BROKEN, UNREACHABLE, or NOT FETCHED, so that I can see at once which official pages need attention and which pack URLs need updating.

#### Acceptance Criteria

1. WHEN a response with a status code from 200 to 299 is received, THE Pack_Watcher SHALL set the Link_Result to `OK`.
2. WHEN a response with a status code from 300 to 399 is received, THE Pack_Watcher SHALL set the Link_Result to `REDIRECT`, show the status code in the HTTP status column, and show the Location_Display in the Location column. THE Pack_Watcher SHALL NOT count a 3xx response as `OK`.
3. WHEN a response with a status code from 400 to 599 is received, THE Pack_Watcher SHALL set the Link_Result to `BROKEN`.
4. WHEN a response has any other status code, THE Pack_Watcher SHALL set the Link_Result to `BROKEN`.
5. IF a request times out or fails with a network error (DNS failure, refused connection, TLS failure, or reset connection), THEN THE Pack_Watcher SHALL set the Link_Result to `UNREACHABLE` and show `none` in the HTTP status column.
6. THE Pack_Watcher SHALL assign exactly one Link_Result to each Unique_URL.
7. WHEN a Unique_URL is carried by more than one Pack_Source, THE Pack_Watcher SHALL report it in one row and send one request for it.

### Requirement 19: Report the links

**User Story:** As a maintainer, I want a Links table and a summary in the dated report, so that I can see link health next to source freshness.

#### Acceptance Criteria

1. WHEN the Link_Check completes, THE Pack_Watcher SHALL write a Links section in the Report that contains the Links_Table.
2. THE Links_Table SHALL have the columns URL, HTTP status, result, Location, and used by.
3. THE Links_Table SHALL contain one row per Unique_URL, in the order of first appearance in the Pack_File.
4. THE "used by" column SHALL list the ids of every Pack_Source that carries the URL.
5. THE Links section SHALL contain a summary line of the form `Links: <a> OK, <b> REDIRECT, <c> BROKEN, <d> UNREACHABLE, <e> NOT FETCHED, <f> no official page.`, where `<a>` to `<e>` count Unique_URLs by Link_Result and `<f>` counts No_Official_Page sources.
6. THE Links section SHALL list the id of each No_Official_Page source under the heading "No official page".
7. THE Links section SHALL state that Pack_Watcher sent one read-only GET request per Unique_URL without following redirects.
8. THE Pack_Watcher SHALL write each Link_Result as a text label (`OK`, `REDIRECT`, `BROKEN`, `UNREACHABLE`, `NOT FETCHED`) in the Report.
9. THE Pack_Watcher SHALL write `-` in the Location column of every row whose Link_Result is not `REDIRECT`.
10. WHEN a row has the Link_Result `REDIRECT` and the response has a non-empty Location header, THE Pack_Watcher SHALL show the Location_Value exactly as received, with no resolution of relative values, no normalization, and no added scheme or host. A relative value such as `/new/page` is shown as `/new/page`.
11. IF a row has the Link_Result `REDIRECT` and the response has no Location header, THEN THE Pack_Watcher SHALL show `(no Location header)` in the Location column.
12. IF a row has the Link_Result `REDIRECT` and the Location header is present but empty or only whitespace, THEN THE Pack_Watcher SHALL show `(empty Location header)` in the Location column.
13. IF a response has more than one Location header, THEN THE Pack_Watcher SHALL show the first one.
14. IF a Location_Value is longer than the Location_Display_Limit, THEN THE Pack_Watcher SHALL show its first 200 characters followed by ` ... (truncated, <n> characters)`, where `<n>` is the full length of the Location_Value. A Location_Value of 200 characters or fewer SHALL be shown in full.
15. THE Pack_Watcher SHALL render a Location_Value as inline code, with each `|` written as `\|`, each backtick replaced by an apostrophe, and each control character replaced by `?`, so that the value cannot break the table row or become a clickable link.
16. THE Pack_Watcher SHALL apply the truncation and rendering rules of criteria 14 and 15 to the displayed text only. THE Pack_Watcher SHALL NOT use the Location_Value, truncated or not, for any request.
17. THE Links section SHALL state that a REDIRECT target was shown and not requested, and that the maintainer should update the pack URL.

### Requirement 20: Link check failure isolation and bounded run time

**User Story:** As a maintainer, I want one bad link never to stop the others and the run to finish in a known time, so that the weekly run is reliable.

#### Acceptance Criteria

1. IF a request for one Unique_URL fails, THEN THE Pack_Watcher SHALL continue to check every remaining Unique_URL.
2. THE Pack_Watcher SHALL complete the Link_Check within `ceil(U / Link_Concurrency_Limit) × Link_Request_Timeout`, where U is the number of Unique_URLs, plus 10 seconds for start-up and report writing.
3. IF an unexpected error occurs while checking one Unique_URL, THEN THE Pack_Watcher SHALL record that URL as `UNREACHABLE` with HTTP status `none` and continue.
4. IF the Link_Check is aborted by Requirement 10 criterion 6, THEN THE Pack_Watcher SHALL set the Links_Status to "failed: permission denied" and show the failed state in the agent session output.
5. WHEN the Link_Check completes, THE Pack_Watcher SHALL set the Links_Status to `ok`, even when some links are `REDIRECT`, `BROKEN`, or `UNREACHABLE`.
6. WHEN at least one link is `REDIRECT`, `BROKEN`, or `UNREACHABLE`, THE Pack_Watcher SHALL show the finished state in the agent session output and show the count of such links in the Report summary line.

### Requirement 21: Freshness board dashboard page (LOWEST PRIORITY, built last)

> Superseded by the spec freshness-board (.kiro/specs/freshness-board/requirements.md, 28 Nov 2026). The board is now served by a read-only app backend that reads the Report_Directory, and the page is a ui.pages bundle that calls it through /apps/clawback-pack-watcher/api/*. The criteria below are kept as history and no longer drive the implementation.

**User Story:** As a maintainer, I want a dashboard page that shows the latest report at a glance, so that I can see stale sources and broken links without opening the file.

**Priority:** Lowest. THE task list SHALL order the work for this requirement after all other requirements. Requirements 1 to 20 and 22 SHALL be satisfiable without this requirement.

#### Acceptance Criteria

1. THE Manifest SHALL declare the Freshness_Board under `ui.pages` with the route `/apps/pack-watcher`, the label "Freshness board", and an icon.
2. WHEN the Freshness_Board opens and a Latest_Report exists, THE Freshness_Board SHALL show the Latest_Report's Run_Date, a link to the Latest_Report file, one row per source in the Freshness section, and one row per Unique_URL in the Links section, with the HTTP status and the Location_Display on each REDIRECT row. THE Freshness_Board SHALL show a Location_Value as plain text and SHALL NOT turn it into a link.
3. THE Freshness_Board SHALL show each row with a text label (`fresh`, `STALE`, `OK`, `REDIRECT`, `BROKEN`, `UNREACHABLE`, or `NOT FETCHED`) and a status colour: green for `fresh` and `OK`, red for `STALE`, `BROKEN`, and `UNREACHABLE`, amber (neither red nor green) for `REDIRECT`, and a neutral colour for `NOT FETCHED`.
4. THE Freshness_Board SHALL show the text label next to the colour on every row, so that colour is never the only signal.
5. THE Freshness_Board SHALL use text and background colours with a contrast ratio of at least 4.5:1, following the WCAG 2.x AA guideline for normal text, as a guideline and not as a certified conformance claim.
6. IF the Report_Directory contains no Report, THEN THE Freshness_Board SHALL show the message "No report yet. The first run is Monday 09:00, this computer's local time."
7. IF a section of the Latest_Report has a status beginning with `failed:`, THEN THE Freshness_Board SHALL show that status and its message in place of the rows of that section, and SHALL still show the rows of the other section when it succeeded.
8. IF the Latest_Report cannot be read or cannot be parsed, THEN THE Freshness_Board SHALL show the message "Latest report could not be read" with the file name and the error message.
9. THE Freshness_Board SHALL be read-only: it SHALL NOT write any file, SHALL NOT start or trigger a run, and SHALL NOT make any network request to a pack URL or any other external host.

### Requirement 22: Install-time verification

**User Story:** As the owner, I want to check right after install that the app can read the pack file from the checkout, so that I find a sandbox problem before the first Monday run.

#### Acceptance Criteria

1. THE Pack_Watcher SHALL provide the Install_Verification as the command `npm run verify:install`.
2. WHEN the owner runs the Install_Verification, THE Pack_Watcher SHALL check that the Checkout_Path is set and is an existing directory, that the Pack_File exists, that the Pack_File can be read under the permissions the Crew_Sandbox grants to a scheduled run, and that the Pack_File content is valid JSON.
3. WHEN all checks pass, THE Install_Verification SHALL print `verify:install: PASS` followed by one line per check and exit with code 0.
4. IF a check fails, THEN THE Install_Verification SHALL print `verify:install: FAIL`, the name of the failed check, the path involved, and the error message, and exit with a non-zero code.
5. IF the Crew_Sandbox denies reading the Pack_File, THEN THE Install_Verification SHALL print the failed check as "pack file not readable by the sandbox".
6. THE Install_Verification SHALL write no file, send no network request, call no MCP tool, and start no Crew session.
7. THE README SHALL document the Install_Verification, the command, the PASS and FAIL output, and the action to take on FAIL.
8. THE Pack_Watcher SHALL include example-based tests for the PASS output and for each FAIL case of criteria 2 and 5, using test doubles for the file system.

## Assumptions

1. `check_deadlines` is reachable through the MCP_Server that Crew can expose to the app, and the app can declare it in `mcpTools` by its tool name.
2. The tool's input, output format, error form, stale threshold, and server start command are as stated in the Glossary. They come from `mcp/pack-validator/src/tools.ts` in the clawback-hour repository.
3. A Source_Line `<id>` contains no newline and extends up to the first occurrence of `: asOf `.
4. The `Summary:` line is the last line of a successful Tool_Output. The tool may end its output with a trailing newline.
5. `check_deadlines` makes no network request (confirmed by the owner). The only network traffic of the app is the Link_Check GET requests.
6. Run_Date uses the local time of the machine running Crew.
7. Reports are Markdown files, one per run.
8. The Read_Only_Guard inspects Write_Tool calls only. File writes made through a shell command are not inspected. Guard scope is decided: it blocks writes outside the Workspace_Root, and development edits inside the repository are allowed.
9. Property-based tests use a JavaScript property-testing library such as fast-check, chosen in the design phase.
10. The badge URL uses the GitHub owner and repository name from this repository's `origin` remote, which the design phase determines.
11. The Manifest reference at https://kiro.dev/docs/crew/apps/manifest/ defines `permissions.network` as a boolean ("can make external network requests") and shows no allow-list field. No other manifest field is invented. The consequence is recorded in Decision 6.
12. The Pack_File marks each source with a `url` property and the status value `needs-official-url` for sources without a page. The exact JSON path of the source list is a design detail to confirm against the Pack_File.
13. The India pack currently has 5 unique source URLs. That is an observation, and no requirement depends on that number.
14. Whether Crew accepts the Crew_Version_Placeholder `UNFILLED` in `minKiroCrewVersion` during a local install is unverified. If Crew rejects it, the owner fills the real version first, which requires knowing the installed Crew version.
15. The Freshness_Board needs the Latest_Report data, and how the page obtains it is not decided here (see Open Questions). Settled by the freshness-board spec: the page reads the Latest_Report through an app backend, not through getAppConfig().
16. Whether the Crew_Sandbox lets the app read the Pack_File under the Checkout_Path is not known from the documentation. Requirements 16 and 22 handle both outcomes.

## Decisions

1. `minKiroCrewVersion` stays a placeholder (Requirement 15). The owner fills it with the Crew version installed on the owner's PC. No version is guessed.
2. Notifications beyond the Report file and the agent session output are out of scope.
3. Read_Only_Guard scope: blocks writes outside the Workspace_Root, above all into the clawback-hour checkout. Development edits inside the repository are allowed. The watcher's own permissions limit the watcher to the Report_Directory, which the guard also allows (Requirement 11 criterion 16).
4. Network: `check_deadlines` makes no calls. The Link_Check needs read-only GETs, so `permissions.network` is `true`, the narrowest value the Manifest supports.
5. Redirects are not followed. A 3xx response gets its own Link_Result `REDIRECT`, is shown with its status code and its Location_Value, and is not counted as `OK`. The Location_Value is display text only and is never requested.
6. `permissions.network` is `true`, and the rule that only Pack_File URLs are requested is enforced in code (Requirement 17 criterion 8) and by tests (Requirement 13 criterion 19).
7. A `url` with a scheme other than `http` or `https`, or a malformed `url`, is reported as `NOT FETCHED` and is never requested.
8. The Link_Request_Timeout is 15 seconds and the Link_Concurrency_Limit is 4.
9. `minKiroCrewVersion` stays `UNFILLED` until the owner fills it after install (Requirement 15).
10. If the Crew_Sandbox cannot read the Pack_File, the Links section reports a distinct failure status and stops, with no URL list taken from anywhere else, and the Freshness section is still written (Requirement 16). The owner can check this at install with the Install_Verification (Requirement 22).

## Open Questions

1. To be decided in design: how does the Freshness_Board obtain the Latest_Report data? The design phase takes the simplest way the official Crew documentation allows, with no extra backend process if the documentation allows it. This also decides whether the board parses the Markdown Report or reads a structured data file written beside it. Settled by the freshness-board spec: the page reads the Latest_Report through an app backend, not through getAppConfig().
