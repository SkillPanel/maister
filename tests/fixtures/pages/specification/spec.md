# Specification: the sample viewer

## TL;DR

- Built in two pieces.

## Key Decisions

- The viewer reads one file.

## Open Questions / Risks

- You have not confirmed the first story.

## Goal

Show a folder of mockups, one screen at a time, from a plain local file.

## User Stories

### user-story-choose-option (confirmed)

- **Actor**: a person at a terminal.
- **Action**: they open an option and put two side by side.
- **State change**: none.

### user-story-start-viewer (drafted, not confirmed)

- **Actor**: a person at a terminal.
- **Action**: they start the viewer and watch the folder.

## Assumptions

- The folder is local.

## Core Requirements

| Id | Requirement | Serves | Settled in |
|---|---|---|---|
| 1 | The manifest gains `areas` on a version. | choose-option | Manifest keys |
| 2 | Every addition is optional. | all | The interface file |
| R3.1 | The shell is one self-contained file. | user-story-choose-option, start-viewer | The shell page; Manifest keys |

### Requirement 2

The interface file lists each addition and takes one minor step.

- Nothing is removed.

## Technical Approach

### Manifest keys

The version gains `areas`.

### The shell page

One file that reads one data file beside it.

### The interface file

Regenerated against the published copy.

## Out of Scope

- Translating the shell.
- Storing a person's place.

## Success Criteria

- The shell opens from a plain local file.
- Every changed screen has a picture.

## Notes

Written after the audit.
