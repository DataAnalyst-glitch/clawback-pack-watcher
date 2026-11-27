---
inclusion: always
---

# Task Safety

These rules apply to every spec task in this repository.

## OWNER tasks

- Never run a task marked OWNER. The owner runs these tasks.
- When a task is marked OWNER, stop and report what the owner must do: the commands to run, the files to check, and the result to report back.

## Repository boundary

- Never write outside this repository folder (`c:\Users\ADMIN\Documents\clawback-pack-watcher`).
- The clawback-hour checkout is read-only. Read from it only when a task requires it, and never write to it.

## Git

- Never run git commands. The owner handles commits, branches and remotes.

## Test and typecheck gate

- After each task, run `npm test` and `npm run typecheck`.
- If either command fails, stop and report the failure. Do not start the next task.

## Optional tasks

- Tasks marked with `*` are optional.
- Run an optional task only after all required tasks have passed.

## Journal

- The journal rule in `journal.md` applies to every task. Append one line to `docs/kiro-journal.md` for each task, including tasks that stop on a failure or an OWNER marker.
