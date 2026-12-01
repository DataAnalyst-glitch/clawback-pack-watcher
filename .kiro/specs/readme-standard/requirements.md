# Requirements Document

## Introduction

`README.md` follows the Kiro Crew app template. It states only facts that `app.json`, the code, the sample report `reports/2026-11-28-pack-watch.md` and `freshness-board/tasks.md` support. This spec fixes the section order, the facts each section carries, and a test that keeps the order.

## Glossary

- **README**: `README.md` at the repository root.
- **Template_Order**: the 12 sections below, in this order, as level-2 headings: What it is, The problem it solves, Top 3 use cases, Real cases, Watch it, Install, First run, How to use it, Settings & data, Troubleshooting, Development, License.
- **Image_Slots**: `docs/media/hero-light.png`, `docs/media/hero-dark.png`, `docs/media/use-1.png`, `docs/media/use-2.png`, `docs/media/use-3.png` and `docs/media/walkthrough.gif`. The owner adds these files.

## Requirements

### Requirement 1: Template order

**User Story:** As a judge or a new user, I want the README in the template order, so that I find each answer where the template puts it.

#### Acceptance Criteria

1. THE README SHALL open with the title and the CI badge for `.github/workflows/ci.yml`, then the hero image, then the sections in Template_Order.
2. THE README SHALL have no other level-2 heading.
3. THE last words of the paragraph in "What it is" SHALL be "Get started:", and a numbered list of the steps in Install and First run SHALL follow it.

### Requirement 2: Facts only

**User Story:** As the owner, I want no claim that the code or the task list does not support.

#### Acceptance Criteria

1. THE README SHALL state the install results of 2 Dec 2026 as "Windows verified on Crew v0.13.1" and SHALL name no other platform or version as verified.
2. THE README SHALL name the page path `ui/page.mjs` and SHALL NOT name `dist/page.mjs`.
3. THE README SHALL describe the real cases of the first run on 28 Nov 2026 as in the sample report: `pib.gov.in` answered 302 and `telemanas.mohfw.gov.in` was UNREACHABLE.
4. THE README SHALL say that only the latest history entry opens its report.

### Requirement 3: Images

**User Story:** As the owner, I want fixed image slots, so that I add the files without editing the text.

#### Acceptance Criteria

1. THE README SHALL reference every Image_Slot with alt text.
2. THE README SHALL show `hero-light.png` and `hero-dark.png` as a light and dark pair.
3. THE repository SHALL hold `docs/media/` so that the folder exists before the owner adds files.

### Requirement 4: Test

**User Story:** As a maintainer, I want a test, so that a later edit does not break the order.

#### Acceptance Criteria

1. THE test `tests/readme.test.ts` SHALL check Requirements 1, 2.2 and 3.1 against the file `README.md`.
2. THE test SHALL read the README with either LF or CRLF line endings.