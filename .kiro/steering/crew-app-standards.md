---
inclusion: always
---
# Crew app standards
Rules for this Kiro Crew app, taken from `app.json`, `scripts/build.ts` and the install checks of 2 Dec 2026 (Crew v0.13.1, Windows).

## Page and paths
- The page bundle is `ui/page.mjs`. `npm run build` writes it from `src/board/BoardPage.tsx`. Crew serves it at `/apps/clawback-pack-watcher/ui/page.mjs`.
- `app.json` sets `ui.entry` to `page.mjs`, and `ui.pages[0].entryPoint` to `page.mjs`. Both are relative to the app's `ui/` folder. Without `ui.entry` Crew shows "Agent-only app".
- Never write `dist/page.mjs`. `dist/` holds only `run.mjs` and `board.mjs`.
- The backend is `dist/board.mjs`. The page calls it only through `useAppApi()`, only with GET, only under `/apps/clawback-pack-watcher/api`. `permissions.api` lists that path.
- The page leaves `react`, `react-dom`, `react-dom/client`, `@kirocrew/app-sdk` and `@kirocrew/app-sdk/ui` external. `PAGE_EXTERNALS` in `scripts/build.ts` is the list. Add no dependency to the bundle.
- Read Crew SDK names off a namespace import and feature-detect them with `APP_SDK_LEVEL`. Keep the page's own rendering as the fallback.

## Read-only
- The only place the app writes outside the repository is `~/.kiro/crew/pack-watcher/reports/`, and only the weekly run writes there.
- The board backend and the page never write, create, rename or delete a file, start a process, or make a network request. `tests/boardReadOnly.test.ts` checks this.
- The link check sends one GET per unique pack URL and does not follow redirects.

## Owner decides
- The board never edits the pack. A drafted fix is text for the owner. Keep the label "Owner decides · this board never edits the pack" on it.
- An UNREACHABLE or BROKEN link says "Check by hand, keep the old link until confirmed".
- Only the owner marks an install check verified. Do not run tasks marked OWNER.

## README
`README.md` follows the Kiro Crew app template, in this order: What it is (its last words are "Get started:"), The problem it solves, Top 3 use cases, Real cases, Watch it, Install, First run, How to use it, Settings & data, Troubleshooting, Development, License. The CI badge is under the title. The image slots are `docs/media/hero-light.png`, `hero-dark.png`, `use-1.png`, `use-2.png`, `use-3.png` and `walkthrough.gif`. The owner adds those files. See `.kiro/specs/readme-standard/`.