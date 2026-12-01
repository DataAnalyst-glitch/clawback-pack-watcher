---
inclusion: always
---
# Windows CI
CI runs on `windows-latest` with Node 22. Runs 46743097977 and 46744596775 failed on 2 Dec 2026 for four reasons. Each rule below prevents one of them.

- **Line endings.** `.gitattributes` holds `* text=auto eol=lf`. A Windows checkout gave CRLF, and `parseReport` said "sample did not parse". Code that reads a committed text file must also accept `\r\n`.
- **No owner paths.** Never write `c:\Users\ADMIN\...` or any other machine path in code or tests. Derive the root from `import.meta.url` (as `WORKSPACE_ROOT` in `scripts/guard/readOnlyGuard.ts` does) or from `process.cwd()`. Build the other paths from that root, its parent or `os.homedir()`. Pick a drive letter that differs from the root's for "another drive" cases.
- **Real temp paths.** `os.tmpdir()` can return an 8.3 short path such as `C:\Users\RUNNER~1\...`. Wrap a temp directory in `realpathSync.native(mkdtempSync(...))` before comparing it with another real path.
- **Node 22.** `.nvmrc` holds `22`, `package.json` engines say `>=22`, and `ci.yml` sets `node-version: 22`. `Map.groupBy` needs Node 21 or later. `tests/ci.workflow.test.ts` keeps the three in step.
- **Full test before push.** A run of only the changed test files hid both failures. Before the owner pushes, run the whole suite: `npm.cmd test`, then `npm run typecheck`. The Stop hook runs `npm.cmd test` each time the agent stops. If the code under `src/` or `scripts/` changed, run `npm run build` too. The tests compare a fresh build with the committed `dist/board.mjs`, `dist/run.mjs` and `ui/page.mjs`.

CI steps, in order: `npm ci`, `npm run typecheck`, `npm test`, `npm run build`, `npm run verify:board`.