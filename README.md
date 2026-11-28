# clawback-pack-watcher

[![CI](https://github.com/DataAnalyst-glitch/clawback-pack-watcher/actions/workflows/ci.yml/badge.svg)](https://github.com/DataAnalyst-glitch/clawback-pack-watcher/actions/workflows/ci.yml)

Kiro Crew App: a Pack Watcher agent that checks how old Clawback Hour's official pack sources are, weekly, and writes a dated report.

## Freshness board

The Freshness board shows the newest Pack Watcher report: which sources `check_deadlines` calls STALE, and which pack links are REDIRECT, BROKEN or UNREACHABLE. Open it in Crew as the page "Freshness board". The page reads the report and never starts a run.

How it works:

- `dist/board.mjs` is a small read-only Node backend that Crew starts with the app. It listens on `127.0.0.1` only, on the port in `PORT`.
- `dist/page.mjs` is the page. It calls `GET /apps/clawback-pack-watcher/api/board` through `useAppApi()` and renders the result as text.
- The backend reads the newest file named `<YYYY-MM-DD>-pack-watch.md` or `<YYYY-MM-DD>-pack-watch-<n>.md` in `~/.kiro/crew/pack-watcher/reports/` (the home directory comes from `os.homedir()`). It reads that folder on every request, never writes or creates anything, starts no process and makes no network request.
- Status labels (`fresh`, `STALE`, `OK`, `REDIRECT`, `BROKEN`, `UNREACHABLE`, `NOT FETCHED`) are copied from the report. The board computes no age and no status.

Endpoints of the backend (through Crew they sit under `/apps/clawback-pack-watcher/api`):

| Request | Answer |
| --- | --- |
| `GET`/`HEAD /health` | 200 `{"status":"ok"}`, no signature needed |
| `GET /api/board` | 200 JSON with `state` `ok`, `no-report` or `error` |
| `GET /api/board/report` | 200 report text, or 404 when there is no report |
| any other path | 404 |
| any other method, signed | 405 with `Allow: GET, HEAD` |

Every request except `/health` needs a valid version 2 Crew proxy signature (`X-KiroCrew-Proxy-Nonce` and `X-KiroCrew-Proxy-V2`, secret in `KIROCREW_PROXY_SECRET`). A request with only the version 1 header gets 401.

### Check the backend: `npm run verify:board`

`npm run build` first, then `npm run verify:board`. It starts `dist/board.mjs` on a free loopback port with a test secret and a temporary report folder that holds a copy of `reports/2026-11-28-pack-watch.md`, and sends seven requests. On success it prints `verify:board: PASS` and one `ok:` line per check, and exits 0. On a failure it prints `verify:board: FAIL` and the failed check, and exits 1. It writes only under the operating system temporary folder and contacts only the loopback address.

It proves only that the backend answers correctly to signatures computed the same way as the script computes them. It does not prove that the backend matches the real Crew Gateway. Install check 5 below covers that.

### Install checks (owner)

These five points could not be confirmed from the Crew source. Each one is open, not yet verified. Report the result for each one back.

1. **Windows start and health check. Open, not yet verified.** Run `npm run build`, install or sync the app in Crew on the Windows PC, and check that Crew starts the backend and the health check passes (Crew's app status, or `GET /health` on the backend port). Report: started, or the exact error text; health check passed or not.
2. **`permissions.api` acceptance. Open, not yet verified.** Install the app and read the trust dialog. Report: whether Crew accepted `/apps/clawback-pack-watcher/api`, whether owner approval was needed, and the permission text shown.
3. **Which export the host calls for `dist/page.mjs`. Open, not yet verified.** Open the page "Freshness board" in the Crew dashboard. The page file exports a default component and a `mount` function, and `ui.pages` sets no `mountFunction`. Report: whether the page rendered. If it did not, set `mountFunction` in the `ui.pages` entry of `app.json` to the name the host calls, and report that name. That one-line change is not applied. The shape of the value that `useAppApi().get` returns is also unconfirmed: the page accepts parsed JSON or a response object.
4. **Report folder read under Crew. Open, not yet verified.** After a Pack Watcher run has written a report, open `/apps/clawback-pack-watcher/api/board` through the Gateway. Report: the `state` value, and whether `fileName` matches the newest file in `~/.kiro/crew/pack-watcher/reports/`. A `state` of `no-report` or `error` while a report exists means the backend cannot read the folder under Crew.
5. **Real forwarded request. Open, not yet verified.** Open `/apps/clawback-pack-watcher/api/board` and `/apps/clawback-pack-watcher/api/board/report` through the Gateway (the dashboard page counts if it shows data). Report: the status codes. A 401 on a request the Gateway forwarded means the version 2 check in `src/board/proxyAuth.ts` does not match the Gateway.

### Superseded plan

This board replaces Requirement 21 of the `pack-watcher` spec and the design section "How the Freshness board gets its data", which planned a page fed by `getAppConfig()`. The files under `.kiro/specs/pack-watcher/` are updated by the owner, not by this change.
