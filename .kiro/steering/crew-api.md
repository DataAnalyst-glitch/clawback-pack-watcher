# KiroCrew facts confirmed in freshness-board requirements.md

Line numbers refer to `.kiro/specs/freshness-board/requirements.md`.

- The Gateway signs version 1 and version 2 on every forwarded request (line 212). The Board_Backend requires the v2 signature on every request except `GET` and `HEAD /health`. That requirement is an owner decision, not a Crew rule (line 209, Requirement 7 criterion 1 at line 167).
- The Gateway health probe is unsigned. The health path must answer an unsigned loopback `GET` directly with a 2xx and no redirect (line 211).
- `permissions.api` must list `/apps/clawback-pack-watcher/api`, because the scoped client in `useAppApi()` refuses any path that `permissions.api` does not cover (line 227). Whether the host accepts the entry at install is unconfirmed (line 251).
