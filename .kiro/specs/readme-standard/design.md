# Design Document

## Overview

One file, `README.md`, plus a test and an empty `docs/media/` folder. No code under `src/` changes.

## Layout of README.md

1. `# Clawback Pack Watcher`, the CI badge, the hero picture (`hero-dark.png` for a dark colour scheme, `hero-light.png` otherwise).
2. The 12 sections of Template_Order, each a level-2 heading.

| Section | Content and source |
| --- | --- |
| What it is | Agent `pack-watcher-agent`, skill `pack-watcher-run`, cron `0 9 * * 1` (`app.json`). Ends "Get started:" and a numbered list. |
| The problem it solves | Scam victims follow the Clawback Hour guide in their worst hour. A dead or moved official link sends them to the wrong place. |
| Top 3 use cases | Lanterns, Drafted fix, Run history, each with `use-1.png` to `use-3.png` (`src/board/boardView.tsx`). |
| Real cases | The sample report `reports/2026-11-28-pack-watch.md`. |
| Watch it | `walkthrough.gif`. |
| Install | Crew Library > ⋯ > Sync. `minKiroCrewVersion` 0.13.1. The five install checks of `freshness-board/tasks.md` 10.1 to 10.5, as results. |
| First run | The three ways to set `clawbackHourPath` (`src/config/checkoutPath.ts`) and the run command of `skills/pack-watcher-run/SKILL.md`. |
| How to use it | Lanterns, cards, Needs a look, Drafted fix, Run history, sidebar badge. |
| Settings & data | `setup.configSchema` of `app.json`, the report folder, permissions, what leaves the machine. |
| Troubleshooting | Symptoms that the code or the install checks show. |
| Development | `.nvmrc`, npm scripts, committed bundles, CI. |
| License | MIT, `LICENSE`. |

## Test

`tests/readme.test.ts` reads `README.md`, turns CRLF into LF, lists the level-2 headings and compares them with Template_Order. It checks the "Get started:" ending, the CI badge, every Image_Slot, the Windows and Crew version wording, and that `dist/page.mjs` is absent.