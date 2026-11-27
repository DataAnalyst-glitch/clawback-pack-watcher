---
name: pack-watcher-run
description: How to perform the weekly Pack Watcher run for the Clawback Hour India pack.
triggers: [pack watcher, weekly pack watch]
always: false
---

# Pack Watcher run

When the message asks for the weekly Pack Watcher check:

1. From the app root, run exactly one command: `node --import tsx scripts/run.ts`.
2. Wait for it to exit. Do not retry on failure and do not run it twice.
3. Reply with the exit code and the last lines of its output. The Report is written by the script into `reports/`.
4. Do not read or edit any other file, and do not call any other tool.
