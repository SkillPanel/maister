# Implementation Plan: a small change

## Implementation Steps

### Task Group 1: Parser
**Dependencies:** None
**Files to Modify:** parser.mjs
**Tier:** light — copies a reader
**Serves:** 1

- [ ] 1.1 Write the tests

**Acceptance Criteria:**
- The tests pass

### Task Group 2: Writer
**Dependencies:** 1
**Files to Modify:** writer.mjs
**Tier:** standard — new behaviour
**Serves:** 2

- [ ] 2.1 Write the tests

**Acceptance Criteria:**
- The tests pass

### Task Group 3: Test review
**Dependencies:** All previous groups
**Files to Modify:** tests/**
**Tier:** standard — reads the tests
**Serves:** None

- [ ] 3.1 Review the tests

**Acceptance Criteria:**
- The tests pass
