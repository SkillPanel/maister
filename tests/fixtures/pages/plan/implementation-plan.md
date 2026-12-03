# Implementation Plan: the manifest-first viewer

## TL;DR

- Seven task groups in four waves.
- Every group ends in one commit.

## Key Decisions

- Seven groups, not three — each commit stays reviewable.

## Open Questions / Risks

- The capture verb's spellings are not confirmed → say before group 4 commits.

## Overview

Total Steps: 18

## Implementation Steps

### Task Group 1: Manifest keys and the turn file
**Dependencies:** None
**Files to Modify:** skills/studio/shapes.mjs, skills/studio/turn.mjs, tests/engine/turn.test.mjs
**Tier:** deep — a published key
**Serves:** 1, 2, 3
**Estimated Steps:** 3

- [ ] 1.0 Complete manifest keys and the turn file
  - [ ] 1.1 Write 2 to 8 focused tests for the keys
    - Test only critical behaviours
  - [ ] 1.2 Declare the keys in the shapes module
  - [ ] 1.3 Write the keys into the manifest

**Acceptance Criteria:**
- The tests pass
- Group 1 is one commit

**Notes for the implementer:**
- Keep group 1 small

### Task Group 2: The areas input
**Dependencies:** 1
**Files to Modify:** workflows/studio.yml, notes/studio.md
**Tier:** standard — one new input
**Serves:** 3, 4
**Estimated Steps:** 2

- [ ] 2.0 Complete the areas input
  - [ ] 2.1 Write 2 to 8 focused tests
    - Test only critical behaviours
  - [ ] 2.2 Declare `areas` as an optional input

**Acceptance Criteria:**
- The tests pass
- Group 2 is one commit

**Notes for the implementer:**
- Keep group 2 small

### Task Group 3: The bare page
**Dependencies:** 1
**Files to Modify:** skills/studio/assets/page.html, docs/*.md
**Tier:** standard — strips one template
**Serves:** 6, 7, R8.1
**Estimated Steps:** 3

- [ ] 3.0 Complete the bare page
  - [ ] 3.1 Write 2 to 8 focused tests
    - Test only critical behaviours
  - [ ] 3.2 Strip the page to the screen alone
  - [ ] 3.3 Keep the script only on a prototype

**Acceptance Criteria:**
- The tests pass
- Group 3 is one commit

**Notes for the implementer:**
- Keep group 3 small

### Task Group 4: The capture verb
**Dependencies:** 2
**Files to Modify:** skills/studio/capture.mjs, tests/engine/capture.test.mjs
**Tier:** deep — a new verb
**Serves:** 20
**Estimated Steps:** 2

- [ ] 4.0 Complete the capture verb
  - [ ] 4.1 Write 2 to 8 focused tests for the verb
    - Test only critical behaviours
  - [ ] 4.2 Declare the verb and its refusals

**Acceptance Criteria:**
- The tests pass
- Group 4 is one commit

**Notes for the implementer:**
- Keep group 4 small

### Task Group 5: The shell page
**Dependencies:** 2
**Files to Modify:** skills/studio/assets/shell.html, a.mjs, b.mjs, c.mjs, d.mjs, e.mjs, f.mjs
**Tier:** deep — a page rewritten whole
**Serves:** 9, 10
**Estimated Steps:** 3

- [ ] 5.0 Complete the shell page
  - [ ] 5.1 Write 2 to 8 focused tests
    - Test only critical behaviours
  - [ ] 5.2 Write the page frame
  - [ ] 5.3 Draw the list

**Acceptance Criteria:**
- The tests pass
- Group 5 is one commit

**Notes for the implementer:**
- Keep group 5 small

### Task Group 6: The local server
**Dependencies:** 3
**Files to Modify:** skills/studio/server/serve.mjs
**Tier:** standard — one route
**Serves:** 19
**Estimated Steps:** 3

- [ ] 6.0 Complete the local server
  - [ ] 6.1 Write 2 to 8 focused tests for the route
    - Test only critical behaviours
  - [ ] 6.2 Run `make reference` and commit the page
  - [ ] 6.3 Serve the shell

**Acceptance Criteria:**
- The tests pass
- Group 6 is one commit

**Notes for the implementer:**
- Keep group 6 small

### Task Group 7: Test review and gap analysis
**Dependencies:** 1, 2, 3, 4, 5, 6
**Files to Modify:** tests/engine/**
**Tier:** standard — reads the tests
**Serves:** None
**Estimated Steps:** 2

- [ ] 7.0 Complete test review and gap analysis
  - [ ] 7.1 Read the groups' tests
    - Test only critical behaviours
  - [ ] 7.2 Add up to 10 tests

**Acceptance Criteria:**
- The tests pass
- Group 7 is one commit

**Notes for the implementer:**
- Keep group 7 small

## Execution Order

1. Group 1
2. Groups 2 and 3
