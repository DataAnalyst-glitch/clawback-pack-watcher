# Pack Watcher report: 2026-11-28

Generated: 2026-11-27T21:50:18.722Z

Freshness_Status: ok

Links_Status: ok

## Freshness

Staleness comes from `check_deadlines`, which uses a 90-day threshold fixed in the MCP server. Pack Watcher copies each source's fresh or STALE verdict and does not compute ages or statuses.

The tool reported data as of 2026-11-28 for country IN.

Summary: 0 of 10 sources are STALE.

| kind | id | asOf | days old | status |
| --- | --- | --- | --- | --- |
| meta | lastVerified | 2026-11-26 | 2 | fresh |
| deadline | bank-zero-liability | 2026-11-26 | 2 | fresh |
| deadline | report-1930 | 2026-11-15 | 13 | fresh |
| step | tell | 2026-11-15 | 13 | fresh |
| step | evidence | 2026-11-15 | 13 | fresh |
| step | call-1930 | 2026-11-26 | 2 | fresh |
| step | save-ack | 2026-11-15 | 13 | fresh |
| step | bank-block | 2026-11-26 | 2 | fresh |
| contact | helpline-1930 | 2026-11-26 | 2 | fresh |
| contact | own-bank | 2026-11-26 | 2 | fresh |

## Links

Links: 3 OK, 1 REDIRECT, 0 BROKEN, 1 UNREACHABLE, 0 NOT FETCHED, 10 no official page.

Pack_Watcher sent one read-only GET request per Unique_URL and did not follow redirects.

A REDIRECT target is shown in the Location column and was not requested. The maintainer should update the pack URL for each REDIRECT row.

| URL | HTTP status | result | Location | used by |
| --- | --- | --- | --- | --- |
| `https://www.pib.gov.in/PressReleasePage.aspx?PRID=2226441` | 302 | REDIRECT | `/PressReleasePage.aspx?PRID=2226441&reg=48&lang=2` | `steps[2].source`, `steps[5].source`, `contacts[0].source`, `contacts[1].source` |
| `https://www.rbi.org.in/Scripts/BS_ViewMasCirculardetails.aspx?id=11040` | 200 | OK | - | `steps[4].source`, `contacts[2].source`, `deadlines[0].source` |
| `https://www.sancharsaathi.gov.in/` | 200 | OK | - | `contacts[3].source` |
| `https://www.npci.org.in/product/myupi.html` | 200 | OK | - | `contacts[4].source` |
| `https://telemanas.mohfw.gov.in/home` | none | UNREACHABLE | - | `contacts[5].source` |

### No official page

- `steps[0].source`
- `steps[1].source`
- `steps[3].source`
- `deadlines[1].source`
- `scamScripts[0].source`
- `scamScripts[1].source`
- `scamScripts[2].source`
- `scamScripts[3].source`
- `scamScripts[4].source`
- `packetFieldsSource`
