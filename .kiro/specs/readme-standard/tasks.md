# Implementation Plan: readme-standard

## Overview

The README is rewritten in the template order, then a test fixes the order. Tasks are in dependency order.

## Tasks

- [x] 1. Rewrite `README.md` in Template_Order
  - Keep the five install results of 2 Dec 2026 as results. Add the CI badge, the hero picture and the Image_Slots.
  - _Requirements: 1.1, 1.2, 1.3, 2.1, 2.2, 2.3, 2.4, 3.1, 3.2_
- [x] 2. Create `docs/media/` with a `.gitkeep`
  - _Requirements: 3.3_
- [x] 3. Add `tests/readme.test.ts`
  - Check the heading order, the "Get started:" ending, the badge, the Image_Slots, the version wording and the absence of `dist/page.mjs`. Accept LF and CRLF.
  - _Requirements: 4.1, 4.2_
- [x] 4. Checkpoint
  - Run `npx.cmd vitest run tests/readme.test.ts`, then the full `npm.cmd test` and `npm run typecheck`.