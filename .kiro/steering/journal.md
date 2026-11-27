---
inclusion: always
---

# Kiro Journal

After every task or session, append exactly one line to `docs/kiro-journal.md`.

Each line must contain:
- Date (YYYY-MM-DD)
- Spec and task (write `none` if the work was not part of a spec task)
- Files changed (comma-separated relative paths)
- Model (the current model name)
- Tests: the test command and result, or `not run` if no test ran

Rules:
- Append only. Never edit, reorder, or delete lines that already exist in the journal.
- Use `fs_append` to add the line. Do not rewrite the file.
- Keep each entry to one line.
- Get the date by running `(Get-Date).ToString('yyyy-MM-dd')` before writing a journal line. Never guess the date.
- If the exact model name is unknown, write `Auto` in the Model field.

When sub-agents run tasks, the main agent (orchestrator) appends one line per finished sub-task after they report; a sub-agent never skips this silently.
