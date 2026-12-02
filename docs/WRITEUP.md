# Clawback Pack Watcher: Kiro Crew write-up

Clawback Pack Watcher is a Kiro Crew app that checks, every Monday, whether the official sources behind Clawback Hour's India scam-help guide are older than 90 days and whether their links still open. The Freshness board shows the newest report with one lantern per link, a drafted fix for the owner to apply, and the run history. The app is read-only and the owner decides every change.

On 2 Dec 2026 install checks 10.1 to 10.5 passed in Kiro Crew 0.13.1 on Windows. CI run 46753982441 passed with 540 tests.

Four red builds taught the project its rules: CRLF line endings, an owner path in a test, an 8.3 temp path and a stale ui/page.mjs. Each one became a hook or a steering rule, so the same failure is now caught before a push.

Video: https://youtu.be/e8JuUyuPdCM?t=134 (the Crew part starts at 2:14).

[Live preview outside Crew (real 28 Nov report)](https://dataanalyst-glitch.github.io/clawback-pack-watcher/)
