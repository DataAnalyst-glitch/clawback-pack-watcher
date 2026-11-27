---
name: pack-watcher-run
description: How to perform the weekly Pack Watcher run for the Clawback Hour India pack.
triggers: [pack watcher, weekly pack watch]
always: false
---

# Pack Watcher run

When the message asks for the weekly Pack Watcher check:

1. Run exactly one command, from any folder: `node "$HOME/.kiro/crew/apps/clawback-pack-watcher/dist/run.mjs"`.
2. Wait for it to exit. Do not retry on failure and do not run it twice.
3. The script prints exactly one stdout line that starts with `[alert] `. Your final message must start with that `[alert]` line copied word for word from the script's stdout, then one short sentence. Never reword the counts. If no `[alert]` line appears, say the run produced no alert line and quote the last stdout line. The script writes the Report into `~/.kiro/crew/pack-watcher/reports/`, which is outside the app folder so a Crew Sync keeps it.
4. Do not read or edit any other file, and do not call any other tool. The only place anything is written outside the repository is `~/.kiro/crew/pack-watcher/reports/`.
