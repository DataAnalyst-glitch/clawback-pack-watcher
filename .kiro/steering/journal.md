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
