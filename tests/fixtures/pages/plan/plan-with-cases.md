# Implementation Plan: the order editor

## TL;DR

- Three task groups in two waves.

## Overview

Total Steps: 8
Task Groups: 3

## Implementation Steps

### Task Group 1: Order editor
**Dependencies:** None
**Files to Modify:** src/editor.mjs, tests/editor.test.mjs
**Tier:** deep — decides who may edit
**Serves:** 1, 2
**Estimated Steps:** 3

- [ ] 1.0 Complete the order editor
  - [ ] 1.1 Tests
    - A guest edits a locked order: refused, order unchanged
    - A title holding `<b>` or <b>bold</b>: shown as typed
    - The order fails to load: covered by keeps_the_last_saved_order_when_the_store_answers_with_an_error_after_the_second_try_too
    - Already guarded: an empty title, by "rejects an empty title"
  - [ ] 1.2 Refuse the edit and show the message
    - Reuse: the message bar
  - [ ] 1.3 Run the tests or the check 1.1 names
    - Do NOT run entire test suite

**Acceptance Criteria:**
- Every case in 1.1 has a passing test, or a named test that already guards it

### Task Group 2: User guide
**Dependencies:** 1
**Files to Modify:** docs/orders.md
**Tier:** light — text only
**Serves:** 3
**Estimated Steps:** 3

- [ ] 2.0 Complete the user guide
  - [ ] 2.1 No tests: text only; checked by the project's link check
  - [ ] 2.2 Describe the locked order
  - [ ] 2.3 Run the tests or the check 2.1 names

**Acceptance Criteria:**
- The link check passes

### Task Group M.1: Price rules
**Dependencies:** 1
**Files to Modify:** src/price.mjs
**Tier:** standard — reshapes one module
**Serves:** None
**Estimated Steps:** 2

- [ ] M.1.0 Complete the price rules
  - [ ] M.1.1 Tests
    - Reshaping only. Guarded by "adds tax once": run before and after
  - [ ] M.1.2 Move the price rules into one place

**Acceptance Criteria:**
- Every case in M.1.1 has a passing test, or a named test that already guards it

## Requirement Checks

- 1: Group 1, "A guest edits a locked order"
- 2: already guarded by "rejects an empty title"
- 3: no test; the project's link check, Group 2

## Notes

- Tests First: Each group starts from the cases or the check its first step names
