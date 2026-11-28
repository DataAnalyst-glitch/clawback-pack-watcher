# Design Document

## Overview

Pack Watcher is a Kiro Crew app. Each Monday at 09:00 local time of the computer running Crew, it runs a freshness check and a link check against the India pack, and writes one dated Markdown report to `~/.kiro/crew/pack-watcher/reports/` (outside the installed app folder, so a Crew Sync keeps it). It is read-only toward the pack: it calls one MCP tool (`check_deadlines`) and sends read-only GET requests to URLs already present in the pack file. It never recomputes staleness and never follows redirects.

The app is packaged as a standard Crew app (`resources: "gateway"`, `lifecycle: "gateway"`, the default — [Apps overview](https://kiro.dev/docs/crew/apps/)). Its cron job runs an agent that performs the weekly run: start the MCP server, call `check_deadlines`, read the pack file, run the link check, render and write the report, and update the Freshness board's stored state (superseded by freshness-board).

Superseded by freshness-board: the board reads the Report_Directory through a read-only app backend; this text is kept as history. The board-state write via `setAppConfig()` described in this document is superseded; removing it from `scripts/run.ts` is a separate change not made here.

This design covers Requirements 1–20 and 22 fully. Requirement 21 (the Freshness board) is lowest priority (superseded by freshness-board, see `.kiro/specs/freshness-board/design.md`, 28 Nov 2026), built last, and isolated so that a Pack Watcher install with the board disabled or unbuilt still satisfies every other requirement — the cron/agent path, the parser, the link checker, the report writer, the guard hook, CI, and install verification do not depend on the board existing.

### How the weekly run is implemented (decision, from the docs)

The Manifest reference and Build-your-first-app page document crons as `{name, cron_expr | every, message, agent}`: Crew's cron registrar fires the named agent with the given prompt on schedule ([Manifest reference § Crons](https://kiro.dev/docs/crew/apps/manifest/), [Build your first app § Add a scheduled job](https://kiro.dev/docs/crew/apps/build-first-app/)). There is no documented "backend cron job" contribution distinct from the agent-triggered cron — backend processes in the docs are for HTTP servers reverse-proxied by the gateway, not scheduled work. Pack Watcher uses one schedule form, described below.

**Schedule: Monday 09:00 local time of the computer running Crew.**

```json
"crons": [
  {
    "name": "weekly-pack-watch",
    "cron_expr": "0 9 * * 1",
    "message": "Run the weekly Pack Watcher check for the India pack.",
    "agent": "pack-watcher-agent"
  }
]
```

**Why this form (owner install fact, 28 Nov).** Crew Schedule shows the cron `30 3 * * 1` as "3:30 AM · Mon" on a PC set to India Standard Time, with no UTC label. The Manifest reference documents only `name`, `every`/`cron_expr`, `message`, `agent`, and `enabled` for `crons[]` and has no timezone field. Pack Watcher therefore treats `cron_expr` as the local time of the computer running Crew, uses `0 9 * * 1`, and sets no `timezone` key. A UTC-converted expression such as `30 3 * * 1` would fire at 03:30 local time and is not used.

**Report date.** Requirements.md defines Run_Date as the local date of the machine running Crew (Glossary "Run_Date", Assumption 6), and `scripts/run.ts` passes that date as `today` and uses it in the filename. The Weekly_Job fires at 09:00 local time of that same machine, so the Run_Date is always the Monday on which the job fires. Pack Watcher does not shift the date to any other time zone.

`scripts/run.ts` does not gate on any wall-clock date. Its Run_Date is the host's local date, as the requirements say. The install check records the host time zone so that the owner can see which date a scheduled run will use.

The manifest declares `"agents": ["agents/pack-watcher-agent.json"]` and `"skills": ["skills/pack-watcher-run"]`. The skill holds the run instructions the agent follows; the agent JSON stays minimal.

**Run state.** The Crew SDK documents no call to set a running, finished, or failed state, so Pack Watcher calls none. Run state is shown by the Report file and the agent session output, written through a console reporter (no Crew-bound reporter).

**Run lock.** Requirement 3.4 (skip a run if one is in progress) is met by an in-process run lock in `scripts/run.ts`. That is sufficient for a weekly run, which has no concurrent callers; no file or cross-process lock is added.

**Self-contained run (owner fact, first real run, 28 Nov 02:57).** The agent ran `node --import tsx scripts/run.ts` in the cron's own workspace folder `C:\Users\ADMIN\workplace\kirocrew-workspace\cron_b782c1b8` and failed with `ERR_MODULE_NOT_FOUND` (package `tsx`). Crew gives each cron its own workspace folder and copies installed apps to `~/.kiro/crew/apps/{name}/`, so the run cannot rely on the working directory or on this repository's `node_modules`. Design: `esbuild` (an explicit devDependency, `npm run build`) bundles `scripts/run.ts` into `dist/run.mjs` (Node ESM, platform node, all dependencies inlined, with a `createRequire` banner if a bundled CJS dependency needs it). `dist/run.mjs` is committed, as the Crew docs use committed dist builds. The run code resolves every other app file from the script's own location through `import.meta.url`, never from `process.cwd()`, so app files come from the installed app folder. Reports are the exception: they go to the Report_Directory under the home directory (see "Report location"). The run command is `node "$HOME/.kiro/crew/apps/clawback-pack-watcher/dist/run.mjs"`. The MCP server is unchanged: it still starts with `node --import tsx` in the Checkout_Path and uses the clawback-hour checkout's own dependencies. The guard and the permissions must allow the new command.

`pack-watcher-agent` is a minimal agent (`agents/pack-watcher-agent.json`) whose only job, on the cron message, is to run `node "$HOME/.kiro/crew/apps/clawback-pack-watcher/dist/run.mjs"` (via the agent's allowed tool surface) or — more simply and avoiding any dependency on what tools an agent may invoke — the agent's prompt instructs it to execute the single documented action needed: start the MCP server as a subprocess with cwd `clawbackHourPath`, call `check_deadlines`, read the pack file, run the link check, and write the report. All of the actual logic (parsing, URL collection, classification, rendering, writing) lives in plain TypeScript modules under `src/`, invoked by `scripts/run.ts`, so the agent step is a thin trigger and the real behavior is unit- and property-testable without a Crew runtime.

### How the Freshness board gets its data (open question, resolved)

Superseded by freshness-board: the board reads the Report_Directory through a read-only app backend; this text is kept as history. This whole section, including the decision, the fallback and the verify-at-install item, is superseded by the spec freshness-board (`.kiro/specs/freshness-board/design.md`, 28 Nov 2026). The `setAppConfig()` write in `scripts/run.ts` is superseded too; removing it from the run code is a separate change not made here. The gateway config READ of `clawbackHourPath`, `packFile` and `country` stays valid.

Requirement 21 and the Open Questions section ask how the board (a `ui.pages` dashboard page) obtains the Latest_Report. The SDK reference documents two ways a UI page can get data from its own app: `useAppApi()` (permission-scoped REST calls, limited to prefixes in `permissions.api`) and `getAppConfig()` / `setAppConfig()` (`GET`/`PUT /api/apps/{name}/config`), described as app-scoped config storage reachable from both the host hooks and the UI client ([SDK reference § App Config & Data](https://kiro.dev/docs/crew/apps/sdk/)). No SDK call or manifest field lets a UI page read an arbitrary repository file (such as `reports/*.md`) directly; inventing one would violate the instruction to not invent SDK calls.

Decision: after writing each Report, `scripts/run.ts` also calls `setAppConfig()` with a small structured summary of the latest run (run date, freshness status + rows, links status + rows, report file name). The Freshness board page calls `getAppConfig()` on mount and renders that structured object. This needs no backend process, matching the instruction to prefer the simplest documented option with no extra backend process. `permissions.storage: true` and the app's own write access cover this; the UI page's `useAppApi()`/`getAppConfig()` path needs no entry in `permissions.api` because config read/write is a dedicated documented endpoint, not a generic API passthrough — this is a **verify-at-install item**: confirm `getAppConfig()` is callable from a UI page without an explicit `permissions.api` entry, since the SDK page does not state this restriction explicitly either way.

Fallback if config proves not to be readable from a UI page at install time: add `/api/apps/pack-watcher/config` to `permissions.api` (it is a host-provided endpoint, not an app-invented one) and call it through `useAppApi()` instead of `getAppConfig()`. Either way, no file-read API is invented and no second backend process is added.

### Checkout path resolution (Requirement 4)

Reason: Crew documents no way to pass app settings to a cron agent, so neither the `clawbackHourPath` setting nor an environment variable reaches the run (first Crew run, 28 Nov 03:06: "failed: checkout path not configured").

`scripts/run.ts` resolves the Checkout_Path in this order (owner decision D, 28 Nov, adds the Crew app config as step 2; see "Crew-native settings and alerts"):

1. Environment variable `CLAWBACK_HOUR_PATH`, when set and not an empty string. An empty string falls through to step 2.
2. The key `clawbackHourPath` of the Crew app config, read from the Gateway. Any Gateway error skips this source.
3. The Checkout_Config_File `<os.homedir()>/.kiro/crew/pack-watcher.json`, containing `{"clawbackHourPath": "<path>"}`. It lies outside the installed app folder `~/.kiro/crew/apps/clawback-pack-watcher/`, so Crew's app sync never wipes it. The path comes from `os.homedir()`, never from `process.cwd()`.
4. Otherwise the run writes the existing "failed: checkout path not configured" Report. The message names all three sources (the env var `CLAWBACK_HOUR_PATH`, the Crew app config key `clawbackHourPath`, and the full config file path).

If the config file exists but cannot be read, is not valid JSON, or holds a non-string `clawbackHourPath`, the Checkout_Path counts as not configured and the same Report message also names the config file and the problem. The run does not crash. The resolver takes the home directory and the environment as injected parameters, so tests never touch the real home directory.

The `clawbackHourPath` entry in `app.json` moves into `setup.configSchema` (see below) and is now read by the run through the Gateway.

**Permission check.** The Manifest reference documents no permission for reading files. `permissions.storage` is limited to writing Reports (Requirement 2.6), and Requirement 10 limits writes, not reads. The run is a Node process started by the agent, so reading the config file needs no Permissions_Block entry as far as the docs show, and no permission is added. Whether the Crew_Sandbox allows that read is unconfirmed, the same open point as the Pack_File read (Error Handling point 3). **Verify at install:** `npm run verify:install` (Requirement 22) should report the Checkout_Path source it used. If the sandbox denies the read, report it as a permission gap to the owner instead of inventing a manifest field.
### Crew-native settings and alerts (owner decision D, notifications)

Two Gateway features are added. Both go through one small module, `src/gateway/gatewayClient.ts`, with an injected HTTP function so tests use a fake client and never touch the network or the real home directory.

**Endpoints and sources**

| Use | Call | Source |
|---|---|---|
| Gateway base URL | `http://localhost:5476`; the env var `KIROCREW_PORT` overrides the port | [client.py](https://github.com/kirodotdev/KiroCrew/blob/main/packages/kirocrew-client-py/kirocrew_client/client.py) (`KiroCrewClient.__init__`) |
| Read app config | `GET /api/apps/clawback-pack-watcher/config` | [SDK reference](https://kiro.dev/docs/crew/apps/sdk/) |
| App secret | env `KIROCREW_PROXY_SECRET` when env `KIROCREW_APP_NAME` equals the app name; else the file `<KIROCREW_HOME or ~/.kiro/crew>/apps/clawback-pack-watcher/.app_secret` | client.py `_read_app_secret` |
| Token exchange | `POST /api/apps/clawback-pack-watcher/token` with header `X-App-Secret: <secret>`; response `{"token": "..."}` | client.py `_exchange_app_token` |
| Auth on later calls | header `Cookie: mc_token_<port>=<token>`, `<port>` = port of the Gateway URL (a bare `mc_token` cookie is never read) | client.py `_auth_cookie_name`, `_cookie_headers` (cookie format confirmed) |
| Notification | `POST /api/send-message`, JSON body `{"text": "<text>"}`, text at most 40000 characters | client.py `send_notification` |
| Settings schema | `setup.configSchema` in `app.json`, a JSON Schema for app configuration | [Manifest reference](https://kiro.dev/docs/crew/apps/manifest/) |

**Settings.** `app.json` `setup.configSchema` declares `clawbackHourPath` (string, no default), `packFile` (string, default `packages/packs/in.json`, relative to the checkout, so any project JSON with asOf dates works) and `country` (string, default `IN`). `country` only becomes the `country` input of `check_deadlines` and the report label; it does not choose the pack file (that is `packFile`). The parser already reads the country from the header line, so it needs no change. With the defaults the behaviour is identical to before.

**Reading the config.** The response shape is not documented, so the reader accepts the object itself or `{"config": {...}}` and ignores anything else. Each of the three keys counts only when it is a string. Any error (secret missing, token exchange fails, gateway down, status 401 or 5xx, timeout of 5 seconds per call, invalid JSON) skips the source with one console line and never fails the run.

**packFile validation.** `packFile` is rejected, with Links_Status `failed: pack file path not allowed` and the value found, when it is absolute (drive letter, UNC, leading separator) or has a `..` segment. The check is on the string, before any file access, and the resolved path must also stay inside the checkout. The Freshness section is still written.

**Alert line (primary alert, task 7.4).** Observed in the Crew run of 28 Nov 03:53: `[gateway] app secret not found`, and no `.app_secret` exists anywhere under `~/.kiro/crew` for this app (owner checked). The gateway secret is therefore not available to cron scripts, and a script cannot call the Crew API. The final message of the cron agent already appears in the dashboard bell, so the alert travels that way. `run.ts` always prints exactly one stdout line starting `[alert] `, with no newline inside and no URL, Location_Value or secret: when any source is STALE, any link is BROKEN, UNREACHABLE or REDIRECT, or a section failed, the text is `Pack Watcher <Run_Date>: <a> STALE, <b> BROKEN, <c> UNREACHABLE, <d> REDIRECT. Report: ~/.kiro/crew/pack-watcher/reports/<file name>` (built by `src/gateway/notification.ts`, plus a ` Failed: <section> <status>.` suffix for failed sections, under 500 characters); otherwise `[alert] all clear: <file name>`; when the report could not be written, `[alert] run failed: report not written`. The line is printed whether or not the report write or the API works. The skill and the agent JSON require the final message to start with that line copied word for word, then one short sentence, and to say so and quote the last stdout line when no `[alert]` line appears.

**Notification (optional path).** When the secret exists, `run.ts` also sends the same text with `POST /api/send-message`. Without a secret the call is skipped quietly (no console error line). Any other call error changes nothing in the run, the Report or the alert line.

**Skipped run.** When the in-process run lock shows another run in progress, `run.ts` writes no Report and prints the single line `[alert] run skipped: a previous run is still in progress` (Requirement 3 criterion 15). The agent final-message rule is unchanged: it copies that line verbatim.

### Report location (survives Crew Sync)

Owner fact, 28 Nov 04:31: after a Crew Sync, the 03:53 report `2026-11-28-pack-watch-2.md` in `~/.kiro/crew/apps/clawback-pack-watcher/reports` was gone and a new `-2` was written at 04:28; only the report committed in the repository survived. Sync replaces the installed folder, so reports kept inside it are lost.

Decision: the Report_Directory is `<os.homedir()>/.kiro/crew/pack-watcher/reports/`, next to the Checkout_Config_File `~/.kiro/crew/pack-watcher.json`, which Sync never touches. `reportWriter` takes the directory as a parameter. `run.ts` computes it from an injected home directory (default `os.homedir()`), never from `process.cwd()` or the script location, and creates it with `mkdir` `recursive: true` before writing. The exclusive-create and `-<n>` naming rules are unchanged and apply inside this folder. The repository `reports/` folder keeps only its committed `.gitkeep`; runs never write there. The `[alert]` line and the notification show `~/.kiro/crew/pack-watcher/reports/<file name>`, and the Report text shows the same stable form. The Freshness board data feed (`setAppConfig`) is unaffected (superseded by freshness-board).

**Guard and agent.** `isInsideWorkspaceRoot` stays as is. A second pure check, `isInsideReportDirectory(path, home)`, allows a path that resolves inside the Report_Directory under the same normalization, whole-segment, case-insensitive, and symlink rules (Requirement 11 criterion 16). The guard allows a call when either check passes and blocks every other path. The skill and agent JSON name that folder as the only write target outside the repository.

**Permissions (verify at install).** The Manifest reference documents `network: true` for outbound requests and lists no permission for calls to the local Gateway. As far as the docs say, loopback calls to `localhost:5476` need no extra permission, so none is added. The secret exchange is optional. Check at install that the final-message alert shows in the dashboard bell.

## Architecture

Superseded by freshness-board: the board reads the Report_Directory through a read-only app backend; this text is kept as history. In the diagram below, the "App config storage" node, the `Write --> Config` edge and the `Board --> Config` edge are superseded (by freshness-board); the rest of the diagram stays valid.

```mermaid
flowchart TD
    subgraph Crew["Kiro Crew"]
        Cron["Weekly_Job cron (0 9 * * 1, local time of the computer running Crew)"]
        Agent["pack-watcher-agent"]
        Board["Freshness board UI page (lowest priority)"]
        Config["App config storage\n(getAppConfig/setAppConfig)"]
    end

    subgraph Runner["scripts/run.ts (orchestration)"]
        direction TB
        Start["Resolve Checkout_Path\n(env, then config file),\nstart MCP server"]
        Call["Call check_deadlines"]
        Links["Link check pipeline"]
        Render["Render report"]
        Write["Write report file"]
    end

    subgraph MCP["clawback-hour MCP server (external checkout)"]
        Server["mcp/pack-validator/src/server.ts\n(node --import tsx)"]
        Tool["check_deadlines tool"]
    end

    subgraph PurecCore["Pure modules (src/)"]
        Parser["outputParser"]
        Printer["outputPrinter"]
        Collect["collectUrls / dedupeUrls"]
        Classify["classifyResult"]
        Checker["linkChecker (injectable HTTP layer)"]
        Loc["locationDisplay"]
        ReportMod["reportRenderer"]
        Writer["reportWriter (collision suffix)"]
    end

    Cron --> Agent --> Start
    Start --> Server
    Call --> Tool
    Tool --> Parser
    Parser --> ReportMod
    Links --> Collect --> Checker --> Classify --> Loc --> ReportMod
    Checker -. HTTP GET .-> ExternalSites["Official source URLs\n(from the Pack_File only)"]
    ReportMod --> Printer
    ReportMod --> Write --> ReportDir[("~/.kiro/crew/pack-watcher/reports/*.md")]
    Write --> Config
    Board --> Config

    classDef ext fill:#eee,stroke:#999;
    class ExternalSites ext;
```

### Data flow for one weekly run

1. Crew fires the Weekly_Job (`0 9 * * 1`, local time, see Overview); the agent runs the bundled `dist/run.mjs` (built from `scripts/run.ts`) with `today` = the Run_Date, the host's local date.
2. `run.ts` reads the Crew app config (best effort), then resolves the Checkout_Path (see "Checkout path resolution" below). If unset/empty/not-a-directory, it writes the Requirement 4 failure report directly (skipping steps 3–7) and shows the failed state in the agent session output.
3. `run.ts` starts the MCP server (`node --import tsx mcp/pack-validator/src/server.ts`, cwd = `clawbackHourPath`) and calls `check_deadlines` with `{"country": "IN", "today": "<Run_Date>"}`, with a 60s timeout (Requirement 9.10).
4. The raw text/error result is handed to `outputParser`, producing a `ParsedOutput`, a `PackInvalidResult`, or a `ParseFailure`.
5. Independently, `run.ts` reads `packages/packs/in.json` under `clawbackHourPath`. `collectUrls` extracts `url`/`needs-official-url` entries; `dedupeUrls` reduces to Unique_URLs with first-appearance order and "used by" ids.
6. `linkChecker` sends one GET per fetchable Unique_URL (concurrency ≤ 4, timeout 15s) through an injectable HTTP layer; `classifyResult` turns each outcome into a `LinkResult`; `locationDisplay` renders any `Location` header for REDIRECT rows.
7. `reportRenderer` combines the freshness result and the link-check result into one Markdown document; `reportWriter` picks the filename (with `-<n>` collision suffix) and writes it to the Report_Directory (`~/.kiro/crew/pack-watcher/reports/`).
8. `run.ts` prints the single `[alert]` stdout line (see "Crew-native settings and alerts"), sends the Run_Notification through the Gateway only when a secret exists, then calls `setAppConfig()` with the structured summary (superseded by freshness-board; removing this call from `scripts/run.ts` is a separate change not made here), then shows the run's finished/failed state through the console reporter in the agent session output (Requirement 3.6, 3.7 to 3.12, 9.7, 9.8, 9.11, 20.4, 20.6). The agent's final message starts with that line verbatim (3.13, 3.14).

## Components and Interfaces

Superseded by freshness-board: the board reads the Report_Directory through a read-only app backend; this text is kept as history. In the table below, the `configSummary` row and the Freshness board row are superseded (by freshness-board).

| Module | Path | Responsibility | Pure? |
|---|---|---|---|
| `outputParser` | `src/parser/outputParser.ts` | Parse `Tool_Output` text into `ParsedOutput` / `PackInvalidResult` / `ParseFailure` (Req 6) | Yes |
| `outputPrinter` | `src/parser/outputPrinter.ts` | Render `ParsedOutput` back into `Tool_Output` text, for the round-trip property (Req 6.10–6.11) | Yes |
| `urlCollector` | `src/links/urlCollector.ts` | Read Pack_File JSON → list of `{id, url?}`/`needs-official-url` entries; detect missing/unreadable/invalid-JSON/empty (Req 16) | Reads one file; parsing logic is pure and tested separately from the file read |
| `urlDedupe` | `src/links/urlDedupe.ts` | Reduce to `UniqueUrl[]` (first-appearance order, usedBy ids, idempotent) (Req 13.13–13.15, 16.3–16.4) | Yes |
| `linkClassifier` | `src/links/linkClassifier.ts` | Map an HTTP outcome (status code or failure) to a `LinkResult` (Req 13.16, 18) | Yes |
| `locationDisplay` | `src/links/locationDisplay.ts` | Render a `Location` header value per Req 19.9–19.16 (truncate at 200, escape `\|`/backtick/control chars) | Yes |
| `httpLayer` | `src/links/httpLayer.ts` | Interface `HttpLayer { get(url, opts): Promise<HttpOutcome> }`; `realHttpLayer` (undici/Node fetch, no redirect-follow) and `fakeHttpLayer` (test double) implementations (Req 13.19, 12.8) | `realHttpLayer` is impure; interface and fake are not |
| `linkChecker` | `src/links/linkChecker.ts` | Orchestrate GETs over Unique_URLs with concurrency limit, per-request timeout, and isolated per-URL failure handling (Req 17, 20) | Orchestration is impure (calls `HttpLayer`); bounded by injected layer for tests |
| `mcpClient` | `src/mcp/mcpClient.ts` | Start the MCP server subprocess and call `check_deadlines` with a 60s timeout (Req 5, 9.10) | Impure (process + IPC) |
| `reportRenderer` | `src/report/reportRenderer.ts` | Combine `ParsedOutput`/failure + link-check result into the Markdown report body (Req 7, 8, 19) | Yes (pure function of inputs → string) |
| `reportWriter` | `src/report/reportWriter.ts` | Pick the filename with the `-<n>` collision rule and write it (Req 8.7–8.8) | Impure (fs); collision-number selection logic is a pure helper, tested separately |
| `configSummary` | `src/report/configSummary.ts` | Build the structured object passed to `setAppConfig()` for the Freshness board (Req 21, isolated) (superseded by freshness-board) | Yes |
| `run` (orchestrator) | `scripts/run.ts` | Wire the above together for one run; the only module that talks to Crew, the MCP server, and the filesystem as a whole | Impure (entry point) |
| Read_Only_Guard | `.kiro/hooks/read-only-guard.json` + `scripts/guard/readOnlyGuard.ts` | PreToolUse hook on Write_Tools; blocks writes outside `Workspace_Root` (Req 11) | Script is a pure path check plus fs calls for symlink resolution |
| Install verification | `scripts/verifyInstall.ts` | `npm run verify:install` (Req 22) | Impure (fs checks only, no writes) |
| Freshness board | `ui/src/PackWatcherBoard.tsx` | Dashboard UI page reading `getAppConfig()` (Req 21) (superseded by freshness-board) | Isolated; app functions fully without it |

## Data Models

```typescript
// src/parser/types.ts
type SourceKind = "meta" | "deadline" | "step" | "contact";
type FreshnessStatus = "fresh" | "STALE";

interface ReportRow {
  kind: SourceKind;
  id: string;
  asOf: string | "unreadable";   // YYYY-MM-DD or "unreadable"
  daysOld: number | null;        // null when asOf is "unreadable"
  status: FreshnessStatus;
}

interface ParsedOutput {
  kind: "parsed";
  country: string;               // "IN"
  asOfDate: string;               // header date, YYYY-MM-DD
  rows: ReportRow[];
  summary: { staleCount: number; totalCount: number }; // X of Y
}

interface PackInvalidResult {
  kind: "pack-invalid";
  rawText: string;                // full E-PACK-INVALID text
}

interface ParseFailure {
  kind: "parse-failure";
  reason: string;
  offendingLine?: string;
  lineNumber?: number;
}

type ParseResult = ParsedOutput | PackInvalidResult | ParseFailure;

// src/links/types.ts
interface PackSourceRef { id: string; url?: string; status?: "needs-official-url" }

interface UniqueUrl {
  url: string;
  usedBy: string[];               // Pack_Source ids
  fetchable: boolean;             // false => NOT FETCHED, scheme other than http/https or malformed
}

type LinkResult = "OK" | "REDIRECT" | "BROKEN" | "UNREACHABLE" | "NOT FETCHED";

interface HttpOutcome {
  kind: "status" | "timeout" | "network-error";
  statusCode?: number;
  locationHeaderValues?: string[]; // all Location headers received, in order
}

interface LinkCheckRow {
  url: string;
  usedBy: string[];
  httpStatus: number | "none";
  result: LinkResult;
  locationDisplay: string;         // "-" unless result === "REDIRECT"
}

interface LinkCheckOutcome {
  // `failed: ${string}` also covers "failed: link check error" (unexpected error that stops the whole Link_Check)
  status: "ok" | `skipped: ${string}` | `failed: ${string}`;
  rows: LinkCheckRow[];
  noOfficialPageIds: string[];
  counts: { OK: number; REDIRECT: number; BROKEN: number; UNREACHABLE: number; NOT_FETCHED: number };
}

// src/report/types.ts
// Superseded by freshness-board: the board reads the Report_Directory through a read-only app backend; this text is kept as history.
interface RunSummary {           // what setAppConfig() stores for the Freshness board (superseded by freshness-board)
  runDate: string;
  reportFileName: string;
  freshnessStatus: string;        // "ok" or "failed: ..."
  linksStatus: string;
  rows: ReportRow[];
  linkRows: LinkCheckRow[];
  noOfficialPageIds: string[];
  generatedAt: string;             // ISO timestamp
}
```

### Parser grammar for `check_deadlines` output

```
ToolOutput      := Header "\n" SourceLine* Summary ["\n"]?
Header          := "check_deadlines: " Country " as of " Date
SourceLine      := ReadableLine | UnreadableLine
ReadableLine    := Kind " " Id ": asOf " Date ", " Days " days old, " Status
UnreadableLine  := Kind " " Id ": asOf unreadable, STALE"
Summary         := "Summary: " X " of " Y " sources older than 90 days."
Kind            := "meta" | "deadline" | "step" | "contact"
Date            := /\d{4}-\d{2}-\d{2}/
Days            := /\d+/
Status          := "fresh" | "STALE"
Id              := any text with no newline, up to the first ": asOf "
```

Parsing rule: match the full text against `Header`, then classify every interior line against `ReadableLine` or `UnreadableLine`; the first line matching neither (and not the `Summary` line) is the offending line in a `ParseFailure` (Req 6.8). After all `SourceLine`s are consumed, the final line must match `Summary`; row count must equal `Y` and STALE-row count must equal `X`, else `ParseFailure` (Req 6.6–6.7). A `PackInvalidResult` is detected before grammar matching: if the full text starts with `check_deadlines: E-PACK-INVALID`, the rest of the grammar is not applied (Req 6.9).

### REDIRECT handling

A REDIRECT row's `Location` value is carried from `HttpOutcome.locationHeaderValues[0]` (first header, Req 19.13) through `locationDisplay()` only as display text: truncate to 200 chars with a `... (truncated, <n> characters)` suffix when longer (Req 19.14), escape `|` → `\|`, backtick → `'`, control chars → `?`, and wrap in inline code (Req 19.15). `linkChecker` never passes a `Location` value back into a request — the set of fetched URLs is fixed to the `UniqueUrl[]` list before any request is sent (Req 17.8, 13.19).

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system—essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

PBT applies to this feature: the parser/printer, URL collection/dedupe, link classification, Location rendering, and the link-checking orchestration are all pure or injectable-boundary functions with large input spaces (arbitrary tool-output text, arbitrary pack JSON, arbitrary HTTP outcomes). The Freshness board UI (Req 21, superseded by freshness-board) and the install-verification script (Req 22) are excluded from property testing for the reasons given in their prework entries and are covered by example-based/snapshot tests instead.

The prework above identified several groups of acceptance criteria that reduce to the same underlying property (e.g. 6.4/6.5 fold into 6.2/6.3's field-preservation check; 7.1–7.4 and 8.4–8.6/8.10 fold into one report-rendering property; 13.2/13.3/13.5/13.6/13.8–13.10 restate 6.1/6.3/6.6/6.7/6.9/6.11; 18.1–18.6 restates 13.16; 19.2–19.9 restates 13.17; 19.10–19.16 restates 13.19/13.22; 20.1/20.3 merge into one failure-isolation property). The list below keeps one property per unique validation claim.

### Property 1: Row count matches the Summary's Y

*For any* generated valid Tool_Output text with a header, any mix of Source_Lines, and a Summary line whose Y equals the number of Source_Lines, the Output_Parser SHALL return a Parsed_Output whose row count equals Y.

**Validates: Requirements 6.1, 6.6, 13.2**

### Property 2: Readable Source_Line fields are preserved as-is

*For any* generated Source_Line of the readable-date form, for any Source_Kind (`meta`, `deadline`, `step`, `contact`), any id, date, days-old value, and stated status (including a status that a naive days-old-based derivation would not produce), the Output_Parser SHALL return a Report_Row with that same kind, id, asOf date, days-old number, and status taken exactly as stated.

**Validates: Requirements 6.2, 6.4, 6.5, 13.3**

### Property 3: Unreadable Source_Line always yields STALE/unreadable

*For any* generated Source_Line of the unreadable-date form, for any Source_Kind and id, the Output_Parser SHALL return a Report_Row with asOf `unreadable`, no days-old value, and status `STALE`.

**Validates: Requirements 6.3, 13.4**

### Property 4: Stale count matches the Summary's X

*For any* generated valid Tool_Output text, the count of Report_Rows with status `STALE` in the Parsed_Output SHALL equal the Summary line's value X.

**Validates: Requirements 6.7, 13.5**

### Property 5: Malformed input always produces a located parse failure

*For any* generated Tool_Output text with the header line removed, the Summary line removed, a non-matching line inserted, or a Summary whose Y differs from the actual Source_Line count, the Output_Parser SHALL return a parse failure that identifies the first offending condition.

**Validates: Requirements 6.6, 6.8, 13.8, 13.9**

### Property 6: E-PACK-INVALID text is preserved verbatim

*For any* generated text beginning with `check_deadlines: E-PACK-INVALID` followed by any trailing text, the Output_Parser SHALL return a pack-invalid result whose carried text equals the full input text.

**Validates: Requirements 6.9, 13.10**

### Property 7: Parse/print round trip

*For all* valid Parsed_Output values, parsing the text produced by the Output_Printer SHALL produce a Parsed_Output equal to the original.

**Validates: Requirements 6.10, 6.11, 13.6**

### Property 8: Parsing is idempotent

*For all* valid Tool_Output texts, calling the Output_Parser twice on the same input SHALL return the same result both times.

**Validates: Requirements 13.7**

### Property 9: Freshness rendering is a faithful, order-preserving projection

*For any* Parsed_Output, the rendered Freshness section SHALL contain exactly one row per Report_Row, in the same order as the Parsed_Output, with status shown exactly as parsed (never recomputed), asOf shown as `unreadable` and days-old shown as `n/a` when the Report_Row's asOf is `unreadable`, and the section SHALL include the parsed X-of-Y summary and the Freshness_Status value.

**Validates: Requirements 7.1, 7.2, 7.3, 7.4, 8.4, 8.5, 8.6, 8.10**

### Property 10: Report body is deterministic given the same logical inputs

*For any* two runs whose Tool_Output parse result and Link_Check outcome are equal, the rendered Report bodies SHALL be identical except for the Run_Date and the generation timestamp.

**Validates: Requirements 8.9**

### Property 11: Report filename never collides with an existing file

*For any* Run_Date and any set of pre-existing report filenames for that date, the filename-selection function SHALL return a name that is not in that set: the bare `<Run_Date>-pack-watch.md` if absent, otherwise `<Run_Date>-pack-watch-<n>.md` for the lowest `n >= 2` not already present.

**Validates: Requirements 8.2, 8.7, 8.8**

### Property 12: Freshness and Links sections fail independently

*For any* combination of a freshness outcome (success or one of the Requirement 9 failure causes) and a links outcome (success or one of the Requirement 16/20 failure causes), the rendered Report SHALL contain the Freshness section's own status outcome and the Links section's own status outcome, independent of whether the other section succeeded or failed.

**Validates: Requirements 9.12, 9.13**

### Property 13: Collected URLs are a duplicate-free, order-preserving subset

*For any* generated pack JSON document, the URL collection function SHALL return a `UniqueUrl[]` with no duplicate `url` values, in first-appearance order, where every entry's `url` equals some Pack_Source's `url`, the list length is at most the number of Pack_Sources with a `url`, and each entry's `usedBy` equals the ids of all Pack_Sources carrying that `url`.

**Validates: Requirements 13.13, 16.2, 16.3, 16.4**

### Property 14: URL deduplication is idempotent

*For any* generated pack JSON document, applying URL deduplication to an already-deduplicated `UniqueUrl[]` SHALL return the same list.

**Validates: Requirements 13.14**

### Property 15: No_Official_Page count matches needs-official-url count

*For any* generated pack JSON document, the number of Pack_Sources with status `needs-official-url` SHALL equal the number of No_Official_Page entries the collection function returns.

**Validates: Requirements 13.15, 16.5**

### Property 16: Classification is a total, deterministic function of the outcome

*For any* generated HTTP status code (0–599 and out-of-range values) or failure outcome (timeout or network error), the classification function SHALL return exactly one Link_Result: `OK` for 200–299, `REDIRECT` for 300–399, `BROKEN` for any other status code, and `UNREACHABLE` for a failure outcome.

**Validates: Requirements 13.16, 18.1, 18.2, 18.3, 18.4, 18.5, 18.6**

### Property 17: Links_Table is structurally consistent and its summary counts total correctly

*For any* generated list of classified `UniqueUrl` rows (including a mix of REDIRECT rows), the rendered Links_Table SHALL have exactly one row per Unique_URL, every row SHALL have the same number of cells, the row order SHALL match first-appearance order in the Pack_File, each row's "used by" column SHALL list that URL's carrying Pack_Source ids, and the counts of OK/REDIRECT/BROKEN/UNREACHABLE/NOT FETCHED plus the No_Official_Page count in the Links summary line SHALL sum to the number of Unique_URLs plus No_Official_Page entries.

**Validates: Requirements 13.17, 18.7, 19.2, 19.3, 19.4, 19.5, 19.6, 19.8, 19.9**

### Property 18: Bad-scheme or malformed URLs are never fetched

*For any* generated pack JSON document containing a Pack_Source whose `url` has a scheme other than `http`/`https`, or is malformed, the collection function SHALL mark that URL as not fetchable, and the overall classification result for it SHALL be `NOT FETCHED` with HTTP status `none`.

**Validates: Requirements 13.18, 17.9**

### Property 19: Only Pack_File URLs are ever requested, even with adversarial Location headers

*For any* generated pack JSON document and generated 3xx responses carrying any Location_Value (absolute, relative, empty, missing, or very long, including an absolute URL not present in the Pack_File), the set of URLs requested through the Fake_HTTP_Layer SHALL be a subset of the Pack_File's Unique_URLs; no Location_Value SHALL ever appear as a requested URL.

**Validates: Requirements 13.19, 17.7, 17.8**

### Property 20: Location_Display is stable, safe, and idempotent

*For any* generated Location_Value (missing, empty, relative, absolute, longer than 200 characters, or containing `|`, backticks, or control characters), the Location_Display function SHALL truncate at 200 characters with the `... (truncated, <n> characters)` suffix when longer, escape `|`/backtick/control characters per Requirement 19, keep the table row structure intact, and return the same text when called twice on the same input.

**Validates: Requirements 13.22, 19.10, 19.11, 19.12, 19.13, 19.14, 19.15, 19.16**

### Property 21: Every request uses a uniform, minimal shape

*For any* generated set of fetchable Unique_URLs, every request the link checker sends through the HTTP layer SHALL use the GET method, SHALL carry the fixed Link_User_Agent and no other identifying header (no cookies, `Authorization`, `Proxy-Authorization`, or `Referer`), SHALL carry no body, and SHALL NOT cause the checker to follow a 3xx response.

**Validates: Requirements 17.1, 17.2, 17.3, 17.4, 17.5, 17.6, 17.12**

### Property 22: Per-request timeout and concurrency bound hold under generated delays

*For any* generated set of Unique_URLs and generated per-request response delays (including delays exceeding 15 seconds), the link checker SHALL classify any request that does not complete within the Link_Request_Timeout as `UNREACHABLE`, and SHALL never have more than the Link_Concurrency_Limit requests in flight at once.

**Validates: Requirements 17.10, 17.11, 20.2**

### Property 23: One failing URL never stops the others

*For any* generated sequence of per-URL outcomes where some throw an unexpected error, time out, or fail the network call, the link checker SHALL still produce exactly one `LinkCheckRow` for every Unique_URL, with failing URLs recorded as `UNREACHABLE` and HTTP status `none`.

**Validates: Requirements 20.1, 20.3**

### Property 24: Links_Status is "ok" whenever the check itself ran to completion

*For any* generated mix of per-URL Link_Results (including any combination of `REDIRECT`, `BROKEN`, and `UNREACHABLE`), the Links_Status SHALL be `ok` as long as the Link_Check ran to completion, regardless of individual link outcomes.

**Validates: Requirements 20.5**

## Property Test Configuration

- Library: **fast-check**, chosen because the clawback-hour MCP server and this app are both TypeScript/Node, and fast-check is the standard property-based testing library for that stack with no implementation-from-scratch risk.
- Each property test runs a minimum of 100 iterations (`fc.assert(fc.property(...), { numRuns: 100 })` or higher).
- Each test is tagged with a comment in the form **Feature: pack-watcher, Property {number}: {property title}** referencing this document.
- Each correctness property above is implemented as a single property-based test; specific examples, edge cases (unreadable dates, empty pack, sandbox denial, missing file), and integration-style checks use ordinary unit tests alongside the property tests, per the Testing Strategy section below.


## Error Handling

Failure statuses are fixed strings produced by `run.ts`'s control flow, not computed properties, so they are covered by example-based tests (Req 9, 16, 20.4):

| Condition | Freshness_Status | Links_Status | Requirement |
|---|---|---|---|
| No Checkout_Path from env, Crew app config, or config file | `failed: checkout path not configured` (names `CLAWBACK_HOUR_PATH`, the Crew app config key `clawbackHourPath`, and the full config file path) | same | 4.3 |
| Gateway unreachable, 401, error status, timeout (5 s), secret missing, or token exchange fails | no change: the source is skipped with one console line | no change | 4.10, 4.13 |
| `packFile` absolute or contains `..` | — | `failed: pack file path not allowed` + value | 16.15 |
| Gateway secret missing (observed in cron runs) or notification call fails | no change: the API call is skipped quietly or fails with at most a debug note; the `[alert]` line is still printed | no change | 3.10 |
| Report cannot be written | `[alert] run failed: report not written` is still printed | | 3.11 |
| No `[alert]` line in stdout | the agent's final message says so and quotes the last stdout line | | 3.14 |
| Config file unreadable, invalid JSON, or `clawbackHourPath` not a string | `failed: checkout path not configured` (same message, plus the config file path and the problem) | same | 4.7 |
| `clawbackHourPath` not an existing directory | `failed: checkout path not found` (includes path) | same | 4.4 |
| MCP server fails to start / exits early | `failed: tool unavailable` | — (links check still runs) | 4.5, 9.1 |
| `check_deadlines` returns `isError` with `E-PACK-INVALID` | `failed: pack invalid` + full error text | — | 9.2 |
| `check_deadlines` returns any other `isError` | `failed: tool error` + message | — | 9.3 |
| `check_deadlines` returns empty text | `failed: empty output` | — | 9.4 |
| Output_Parser returns a `ParseFailure` | `failed: malformed output` + description | — | 9.5 |
| Parsed_Output has zero rows | `failed: no sources found` | — | 9.6 |
| `check_deadlines` call exceeds 60s | treated as Tool_Error "timeout" → `failed: tool error` | — | 9.10 |
| Pack_File missing | — | `failed: pack file not found` + expected path | 16.6 |
| Pack_File unreadable | — | `failed: pack file unreadable` + OS error | 16.7 |
| Pack_File invalid JSON | — | `failed: pack file invalid JSON` + parser error | 16.8 |
| Pack_File has no `url` and no `needs-official-url` entries | — | `failed: no sources found` | 16.9 |
| Crew_Sandbox denies reading Pack_File/dir | — | `failed: pack file not readable by the sandbox` + path + denial message; Links section shows "No URL list was used because the Pack_File could not be read." | 16.11, 16.12 |
| Unexpected error stops the whole Link_Check (not a single URL; single-URL errors become `UNREACHABLE`) | — | `failed: link check error` + error message; Freshness section still written | Glossary Links_Status, 9.13, 20 |
| Action outside Permissions_Block attempted | that section: `failed: permission denied` | | 10.6, 20.4 |
| Report cannot be written | (report, if any, still attempted; failed state shown in the agent session output with the write error) | | 9.8 |

Rules that hold regardless of which cell above applies: a Freshness failure never prevents the Links section from running and being written, and the reverse holds too (Req 9.12 — formalized as Property 12). Every Failed_Run still goes through the normal filename/heading/no-overwrite path (Req 8, 9.9, 9.11) and shows the failed state in the agent session output (Req 3.6, 9.7).

### Open/unverifiable points carried into implementation

Verify-at-install additions:
- **Settings to agent (resolved).** The first Crew run (28 Nov 03:06) showed that `CLAWBACK_HOUR_PATH` does not reach the cron agent and the Crew docs give no way to pass app settings to agents. The Checkout_Path is therefore read from the Checkout_Config_File (see "Checkout path resolution"). The env var stays as the first source for tests and manual runs.
- **Agent tool name `shell`.** The tool name `shell` in `agents/pack-watcher-agent.json` is unverified. Confirm at install that the agent can run `node "$HOME/.kiro/crew/apps/clawback-pack-watcher/dist/run.mjs"` through it, that `$HOME` expands in the agent's shell on Windows (if not, the owner supplies the expanded path), and that the installed copy under `~/.kiro/crew/apps/clawback-pack-watcher/` includes `dist/` and `assets`.

0. **Gateway access from the cron agent.** The 28 Nov 03:53 run showed `[gateway] app secret not found` and no `.app_secret` under `~/.kiro/crew`, so the secret exchange is optional and the alert goes through the agent's final message. **Verify at install (task 6.6 (h)):** the final-message alert shows in the dashboard bell. All Gateway failures are non-fatal by design.
1. **Cron time basis (resolved).** The owner's install on 28 Nov showed Crew Schedule displaying `30 3 * * 1` as "3:30 AM · Mon" on an IST PC with no UTC label, and the Manifest reference has no cron timezone field. Decision: `cron_expr` is the local time of the computer running Crew, so the manifest uses `0 9 * * 1` with no `timezone` key. Run_Date stays the host's local date (requirements Glossary, Assumption 6), so it is the Monday on which the job fires. **Verify at first run (task 8.2):** compare the actual firing time with 09:00 on the host clock.
2. Superseded by freshness-board: the board reads the Report_Directory through a read-only app backend; this text is kept as history. **`getAppConfig()`/`setAppConfig()` reachability without a `permissions.api` entry.** The SDK reference lists these as dedicated endpoints distinct from the generic `useAppApi()` passthrough, but does not explicitly confirm a UI page may call them with no `permissions.api` allowlist entry. **Verify at install:** if the Freshness board cannot read the stored summary, add the documented host endpoint path (not an invented one) to `permissions.api` and switch the board to `useAppApi()`.
3. **Crew_Sandbox read access to `packages/packs/in.json` under an arbitrary `clawbackHourPath`.** Per Assumption 16 of the requirements, whether the sandbox lets a scheduled run read outside its own data folder is unconfirmed. This is exactly why Requirement 16.11/16.12 and Requirement 22 (Install_Verification) exist: the design does not guess, it detects and reports the denial distinctly, and `npm run verify:install` lets the owner find this before the first Monday run.
4. **`minKiroCrewVersion: "UNFILLED"` acceptance at install.** Per Assumption 14, whether Crew's semver-prefixed version check rejects a non-semver placeholder string is unconfirmed. **Verify at install:** attempt `POST /api/apps/install` with the placeholder; if Crew rejects it, the owner must learn the installed Crew version first and fill it before install, which the README documents as a fallback path (Req 14.4, 15.3).

## Testing Strategy

**Dual approach.** Property tests (fast-check, ≥100 iterations each, Properties 1–24 above) cover the parser/printer, URL collection/dedupe, classification, Location rendering, and link-checking orchestration — every module whose behavior must hold across a large input space. Unit tests cover concrete examples, edge cases, and failure-path control flow: one test per row of the Error Handling table, the example cases named in Requirements 12.12 (one line per Source_Kind, one unreadable line, one Summary line, one E-PACK-INVALID text), 13.20–13.21 (missing/unreadable/sandbox-denied/invalid-JSON pack file, and the sandbox-denial Report assertions), and 22.8 (verify:install PASS and each FAIL case, using fs test doubles).

**Fake_HTTP_Layer.** All link-check tests (property and unit) inject `fakeHttpLayer`, an `HttpLayer` implementation backed by an in-memory map from URL to a scripted `HttpOutcome` (including simulated delay for timeout tests). No test — property or unit — makes a live network request; `realHttpLayer` is exercised only by a human running the app for real, never by `npm test`. This satisfies Req 12.8 and the Fake_HTTP_Layer requirement of 13.19.

**Out of scope for PBT, by design:**
- The Freshness board (Req 21, superseded by freshness-board) is UI rendering (colour/label rules, empty states). It is tested with example-based/snapshot assertions once built, isolated from the rest of the suite so its absence or failure never blocks the other modules' tests.
- The CI workflow (Req 12) and install-verification script (Req 22) are fixed declarative/sequential configuration, not functions with a meaningful "for all inputs" statement; they are checked with a config-shape assertion (CI) and fixed-scenario example tests with fs doubles (verify:install).
- The Read_Only_Guard's symlink/junction resolution (Req 11.10–11.11) needs real filesystem fixtures (an actual symlink pointing outside the workspace) and is example-based; its pure path-normalization-and-containment-check core (Req 11.3–11.9) is covered by a dedicated property test over generated path strings (relative, absolute-inside, absolute-outside, UNC, drive-letter variants, dot-segments, mixed-case, `\\?\`/`\\.\` prefixes).

**Guard hook test property (supplementary, Req 11):**

> *For any* generated candidate path string (relative or absolute, with arbitrary `.`/`..` segments, backslash/forward-slash mixes, drive-letter or UNC prefixes, and arbitrary case), the guard's normalize-then-compare function SHALL allow the call if and only if the normalized, case-insensitive, whole-segment path lies inside the normalized Workspace_Root.

This is implemented as a dedicated fast-check property test (≥100 iterations) for `scripts/guard/readOnlyGuard.ts`'s pure `isInsideWorkspaceRoot(path)` helper, separate from Properties 1–24 because it validates the hook rather than the app's report-generation path, but follows the same tagging convention: **Feature: pack-watcher, Property 25: Guard path containment is sound**.

## Guard Hook Design (Requirement 11)

`.kiro/hooks/read-only-guard.json` registers a `PreToolUse` hook with a matcher selecting `fs_write|fs_append|str_replace|delete_file|semantic_rename|smart_relocate` (the Write_Tools). Its `command` action runs `node --import tsx scripts/guard/readOnlyGuard.ts`, which:

1. Reads the hook's stdin JSON and extracts the target path (and, for `smart_relocate`, both `sourcePath` and `destinationPath` — Req 11.5).
2. Normalizes: resolves relative paths against `Workspace_Root`, converts `\` to `/`, strips `.`/`..` segments via path resolution, and lower-cases for comparison (Req 11.6–11.7).
3. Rejects outright (block, no further checks) any path that is on another drive, is a UNC path, or begins with `\\?\`/`\\.\` (Req 11.9).
4. Walks existing ancestors of the target path; if any ancestor is a symlink or junction, resolves its real path and requires that real path also lie inside `Workspace_Root` (Req 11.10). If the real path cannot be determined, blocks (Req 11.11).
5. Compares the normalized path against `Workspace_Root` on whole path segments only, so `clawback-pack-watcher-old` is correctly rejected as a sibling, not a prefix match (Req 11.7).
6. If parsing the hook input or finding a target path fails, blocks (Req 11.12).
7. On allow: exits 0, printing nothing but an optional permission decision JSON (Req 11.14). On block: exits 2, writing to stderr a message containing the normalized path, the Workspace_Root, and the sentence "Pack Watcher guard: writes outside this repository are blocked." (Req 11.13).

The normalize-and-compare logic (steps 2, 3, 5) is a pure function (`isInsideWorkspaceRoot`) covered by the supplementary property test above; the symlink/junction walk (step 4) and the stdin-parsing failure path (step 6) are covered by example-based tests using fs test doubles / real temporary symlink fixtures.

## CI Workflow and README Badge (Requirement 12)

`.github/workflows/ci.yml` triggers on `push` and `pull_request`, and runs exactly: checkout → `actions/setup-node` → `npm ci` → `npm test`. No other steps are added (Req 12.5). `npm test` runs the full unit + property suite against `fakeHttpLayer` only, so CI makes no live network request (Req 12.8). The README displays a badge near the top:

```markdown
[![CI](https://github.com/DataAnalyst-glitch/clawback-pack-watcher/actions/workflows/ci.yml/badge.svg)](https://github.com/DataAnalyst-glitch/clawback-pack-watcher/actions/workflows/ci.yml)
```

using the `origin` remote's owner/repo (`DataAnalyst-glitch/clawback-pack-watcher`, per `git remote -v`), resolving Open Question / Assumption 10.

## Tech Stack

- **Language/runtime:** TypeScript on Node.js, run with `tsx` (`node --import tsx ...`) — matching the clawback-hour MCP server's own invocation style (`node --import tsx mcp/pack-validator/src/server.ts`), so both repos share one execution model and the owner does not need two different Node setups.
- **Test runner:** **Vitest** — a fast, Jest-compatible runner with first-class TypeScript/ESM support and no extra transpile config beyond what `tsx`/Vite already use project-wide; chosen over Jest to avoid its separate ts-jest/babel configuration layer on a `tsx`-based project.
- **Property-based testing:** **fast-check** — the standard PBT library for TypeScript/JavaScript, integrates directly with Vitest's `test`/`it`, and is the library named in Assumption 9 of the requirements.
- **HTTP client:** Node's built-in `fetch` (global in Node 18+) wrapped by `httpLayer.ts`, with `redirect: "manual"` so 3xx responses are inspected rather than followed, and a manual `AbortController` timeout at 15s.
- **Manifest/app packaging:** plain `app.json` per the Manifest reference; no UI build tooling is needed until the Freshness board (Req 21) is built, at which point (superseded by freshness-board) it follows the documented Vite + externals setup from Build your first app.

## Component-to-Requirement Traceability

Superseded by freshness-board: the board reads the Report_Directory through a read-only app backend; this text is kept as history. In the table below, the `configSummary` + `setAppConfig()` row and the Freshness board row are superseded (by freshness-board), and so is the Requirement 21.2 bullet after the table.

| Component | Requirements satisfied |
|---|---|
| `app.json` manifest (crons, settings, permissions, platform) | 1, 2, 3.1, 3.2 (`0 9 * * 1`, local time of the computer running Crew, no timezone key), 3.5, 4.1, 14.2, 15.1 |
| `pack-watcher-agent` + Weekly_Job cron | 3.1–3.6 |
| Run_Date handling in `scripts/run.ts` (host local date) | 8.2, Glossary Run_Date, Assumption 6 |
| `scripts/run.ts` orchestrator (checkout path checks, Crew state reporting) | 4.2–4.6, 9.7, 9.8, 9.11, 10.3–10.6 |
| `src/gateway/gatewayClient.ts` (app config, token, notification) and `app.json` `setup.configSchema` | 2.9, 3.7–3.10, 4.1, 4.9–4.13, 5.1, 10.2, 16.1, 16.15 |
| `mcpClient` | 5.1–5.4, 9.1, 9.10 |
| `outputParser` / `outputPrinter` | 6.1–6.11, 13.1–13.12 |
| `reportRenderer` | 7.1–7.5, 8.1, 8.3–8.6, 8.9, 8.10, 9.9, 9.12–9.13 |
| `reportWriter` | 8.2, 8.7, 8.8, 9.9 |
| `urlCollector`, `urlDedupe` | 13.13–13.15, 16.1–16.5, 16.13 |
| `linkClassifier`, `locationDisplay` | 13.16, 13.18, 13.22, 18.1–18.7, 19.9–19.17 |
| `httpLayer` (+ `fakeHttpLayer`), `linkChecker` | 10.2, 12.8, 13.19, 17.1–17.12, 20.1–20.3 |
| Links section rendering (via `reportRenderer`) | 19.1–19.8 |
| Failure-status mapping table (Error Handling) | 9.1–9.6, 16.6–16.9, 16.11–16.12, 16.14, 20.4 |
| `configSummary` + `setAppConfig()` call (superseded by freshness-board) | 21 (data feed only) |
| Read_Only_Guard hook | 11.1–11.15 |
| `.github/workflows/ci.yml` + README badge | 12.1–12.8 |
| `scripts/verifyInstall.ts` | 22.1–22.8 |
| README sections | 2.8, 14.4, 15.3 |
| Freshness board UI page (built last, isolated) (superseded by freshness-board) | 21.1–21.9 |
| `minKiroCrewVersion` placeholder + `npm test`/`npm run check:release` checks | 15.1–15.7 |

**Requirements the design cannot fully guarantee without a live install, flagged as verify-at-install items (not guessed):**
- Requirement 3.2 is satisfied by `0 9 * * 1` with no timezone key, because Crew evaluates `cron_expr` in the local time of the computer running Crew (owner install fact, 28 Nov). Confirm at the first scheduled run. See Overview and Error Handling point 1.
- Requirement 21.2's data path (`getAppConfig()` from a UI page without a `permissions.api` entry) is not explicitly confirmed by the SDK reference — see Error Handling point 2, with a documented fallback. (superseded by freshness-board)
- Requirement 16.11/22.5's sandbox read behavior for a path outside the app's own data folder is unconfirmed by the docs — this is exactly the scenario Requirement 22 (Install_Verification) exists to surface, so the requirement is met by detection and reporting rather than by assuming success.
- Requirement 15's acceptance of the `UNFILLED` placeholder string by Crew's install-time version check is unconfirmed — see Error Handling point 4; the README documents the fallback of filling the real version first if install rejects the placeholder.

All other requirements (1–2, 4–10, 12–14, 16 except 16.11, 17–20, 22) are fully satisfied by the architecture above using only documented manifest fields, SDK calls, and host endpoints.
