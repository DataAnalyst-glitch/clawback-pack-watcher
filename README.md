# Clawback Pack Watcher

[![CI](https://github.com/DataAnalyst-glitch/clawback-pack-watcher/actions/workflows/ci.yml/badge.svg)](https://github.com/DataAnalyst-glitch/clawback-pack-watcher/actions/workflows/ci.yml)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/hero-dark.png">
  <img src="docs/media/hero-light.png" alt="The Freshness board: a night sky with one lantern per checked link, hung from one string">
</picture>

## What it is

Clawback Pack Watcher is a Kiro Crew app for Clawback Hour's India scam-help guide. Every Monday at 09:00, this computer's local time, its agent `pack-watcher-agent` checks whether the official sources behind the guide are older than 90 days and whether their links still open. It writes one dated Markdown report. A page called Freshness board shows the newest report, with one lantern for each checked link. The app is read-only. Get started:

1. In Crew, open Library, then ⋯, then Sync, to install the app (see [Install](#install)).
2. Tell it where your local `clawback-hour` checkout is (see [First run](#first-run)).
3. Run the check once, then open Freshness board.

## The problem it solves

Scam victims follow the Clawback Hour guide in their worst hour. A dead or moved official link sends them to the wrong place. Pack Watcher finds those links every week, before a victim does, and shows the owner which ones need a look.

## Top 3 use cases

### 1. Lanterns

One lantern per checked link, hung from one string. Lit is OK, flickering is REDIRECT, and out is UNREACHABLE or BROKEN. Each lantern has a text label. Click one to scroll to its card or table row.

![Lanterns: a lit, a flickering and a dark lantern on one string](docs/media/use-1.png)

### 2. Drafted fix

For a REDIRECT, the card shows the old URL and the new URL (the old URL's origin plus the `Location` value), the pack fields that use the link, and a JSON snippet you can select and copy. It says "Owner decides · this board never edits the pack". An UNREACHABLE link says "Check by hand, keep the old link until confirmed".

![Drafted fix: old URL, new URL, used-by fields and a JSON snippet](docs/media/use-2.png)

### 3. Run history

A timeline of up to 12 reports, newest first. Each entry shows the date, the file name, the stale count and the OK, REDIRECT, BROKEN and UNREACHABLE counts.

![Run history: a timeline of the last reports with their counts](docs/media/use-3.png)

## Real cases

The first run, on 28 Nov 2026, read 0 of 10 sources as STALE and found 3 OK, 1 REDIRECT, 0 BROKEN and 1 UNREACHABLE link:

- **`pib.gov.in` answered 302.** `https://www.pib.gov.in/PressReleasePage.aspx?PRID=2226441` pointed to `/PressReleasePage.aspx?PRID=2226441&reg=48&lang=2`. Four pack fields use it: `steps[2].source`, `steps[5].source`, `contacts[0].source` and `contacts[1].source`. The board drafts the fix and leaves the decision to the owner.
- **`telemanas.mohfw.gov.in` was unreachable.** `https://telemanas.mohfw.gov.in/home` gave no HTTP status. It is used by `contacts[5].source`. The board says to check it by hand and keep the old link until confirmed.

The report is `reports/2026-11-28-pack-watch.md`.

## Watch it

![Walkthrough of the Freshness board](docs/media/walkthrough.gif)

[Watch the full video](https://youtu.be/e8JuUyuPdCM?t=134). The Crew part starts at 2:14.

[Live preview outside Crew (real 28 Nov report)](https://dataanalyst-glitch.github.io/clawback-pack-watcher/)

## Install

Needs Kiro Crew 0.13.1 or later (`minKiroCrewVersion` in `app.json`).

In Crew, open **Library**, then **⋯**, then **Sync**.

**Windows verified on Crew v0.13.1** (owner checks of 2 Dec 2026):

- The backend started and served data. The health check was not reported separately.
- Sync showed no trust dialog, so no owner approval was needed for `permissions.api`. Requests forwarded by the Gateway to `/apps/clawback-pack-watcher/api` worked.
- After the `ui.entry` fix the page rendered from `ui/page.mjs`. The sidebar badge, the lantern scroll and the external links worked in the browser.
- The board read `2026-11-28-pack-watch.md` with `state` ok.
- Forwarded requests worked and no 401 was reported. The individual status codes were not reported.

CI runs on `windows-latest`. No other platform is verified.

## First run

1. Point the app at your local `clawback-hour` checkout, in one of three ways. The first one found wins:
   - the environment variable `CLAWBACK_HOUR_PATH`;
   - the Crew app setting `clawbackHourPath`;
   - a file `~/.kiro/crew/pack-watcher.json` with `{"clawbackHourPath": "<path to the checkout>"}`.
2. Wait for Monday 09:00, or run the check now from any folder: `node "$HOME/.kiro/crew/apps/clawback-pack-watcher/dist/run.mjs"`.
3. The script prints one line that starts with `[alert] `. It says `all clear` with the report file name, or it counts the STALE, BROKEN, UNREACHABLE and REDIRECT results.
4. Open **Freshness board** in the Crew sidebar.

Until the first run the page says "No report yet. The first run is Monday 09:00, this computer's local time."

## How to use it

- **Lanterns.** Read the label under each lantern. Click a lantern to jump to its Needs a look card (REDIRECT, UNREACHABLE, BROKEN) or its row in the Links table (OK). The host name under a lantern opens the URL in a new tab.
- **Summary cards.** Sources fresh, links OK, redirect and unreachable.
- **Needs a look.** One card for each link that is not OK, with the URL and the HTTP status.
- **Run history.** Only the latest entry opens its report. The board serves one report text, the newest. Older entries show why they do not open.
- **Tables.** Freshness has a days-old bar for each source. Links lists every URL, its result, the `Location` value and the fields that use it. "No official page" is a chip grid.
- **Links.** Every `http` or `https` URL opens in a new tab. Any other value stays plain text.
- **Sidebar badge and colours.** On a host that reports `APP_SDK_LEVEL` 1 or higher, the sidebar badge shows the number of links that are not OK, the page follows Crew's colour mode, and it uses Crew's StatCard, Badge and EmptyState. Without them the page draws its own and follows the browser's colour scheme.

## Settings & data

| Setting | Default | Meaning |
| --- | --- | --- |
| `clawbackHourPath` | none | Absolute path to the local `clawback-hour` checkout. |
| `packFile` | `packages/packs/in.json` | Pack file to check, relative to the checkout. No drive letter, leading separator or `..` segment. |
| `country` | `IN` | Country code passed to `check_deadlines`. |

- **Read-only.** The app never edits the pack or the checkout. Fresh or STALE is copied from `check_deadlines` (90-day threshold) and never recomputed.
- **Report folder.** One dated report per run goes to `~/.kiro/crew/pack-watcher/reports/`, named `<YYYY-MM-DD>-pack-watch.md`. It is outside the app folder, so a Sync keeps it. This is the only place the app writes outside the repository.
- **Board backend.** `dist/board.mjs` listens on `127.0.0.1` only. It lists and reads the report folder on every request. It writes nothing, starts no process and makes no network request. Every request except `/health` needs a valid version 2 Crew proxy signature.
- **Permissions.** `mcpTools` `check_deadlines`, `storage`, `cron`, `network`, and `api` `/apps/clawback-pack-watcher/api`.
- **Nothing leaves your machine except link checks.** The run sends one read-only GET per unique pack URL. Redirects are reported, not followed.

## Troubleshooting

| What you see | Why, and what to do |
| --- | --- |
| Crew shows "Agent-only app" | `app.json` has no `ui.entry`. It must be `page.mjs`, with the page at `ui/page.mjs`. Run `npm run build`, then Sync again. |
| "No report yet" | No run has written a report. Wait for Monday 09:00 or run the command under First run. |
| "Latest report could not be read" | The board shows the file name and the reason, for example `report file too large` (the limit is 1 MiB). |
| The run asks you to set `CLAWBACK_HOUR_PATH` | No checkout path is configured. See First run. |
| `[alert] run skipped: a previous run is still in progress` | Another run holds the lock. The script skipped by itself. |
| `[alert] run failed: report not written` | The report could not be written to the report folder. |
| A 401 on a request the Gateway forwarded | The version 2 check in `src/board/proxyAuth.ts` does not match the Gateway. |
| No sidebar badge, plain colours | The host has no `APP_SDK_LEVEL` 1 or higher, or lacks `useNavBadge` or `useTheme`. The page falls back to its own rendering. |
| An older history entry will not open | The board serves only the latest report. |

## Development

Node 22 (`.nvmrc`; `package.json` engines `>=22`).

```
npm ci
npm run typecheck
npm test
npm run build
npm run verify:board
```

- `npm run build` writes `dist/run.mjs`, `dist/board.mjs` and `ui/page.mjs`. All three are committed, and the tests compare a fresh build with them byte for byte. Run it after you change `src/` or `scripts/`.
- `npm run verify:board` starts `dist/board.mjs` on a free loopback port with a test secret and a temporary report folder, and sends seven requests. It prints `verify:board: PASS` or `FAIL`. It proves only that the backend answers signatures computed the same way as the script does.
- CI (`.github/workflows/ci.yml`) runs those five steps on `windows-latest` with Node 22. `.gitattributes` sets `* text=auto eol=lf`.
- Layout: `agents/` and `skills/` (the weekly run), `scripts/` (run, build, verify, guard), `src/` (`board`, `links`, `parser`, `report`, `gateway`, `config`, `mcp`), `tests/`, and `.kiro/specs/` (`pack-watcher`, `freshness-board`, `readme-standard`).

## License

MIT. See [LICENSE](LICENSE).
