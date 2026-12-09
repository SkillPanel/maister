# Rework workflow — node prose

Every question asked inside a node names its default here.

## `scoping`

Settle what the work covers.

**With question sets** (rework, `scope-questions`): asked through a driver,
in this node's one request. Default: the narrower scope.

**Without question sets** (`scope-questions`): the narrower scope, recorded as
the node's assumption.

## `mixed`

Settle the open choices, then ask whether to go on.

**With question sets** (rework, `mixed-choices`): asked through a driver.
Default: the recommended choice.

**Without question sets** (`mixed-choices`): the recommended choice, recorded
as the node's assumption.

**With question sets** (`mixed-go-on`): asked in the same request. Default:
go on.

**Without question sets** (`mixed-go-on`): go on.

## `design`

Settle the design's constraints and priorities. Each question id is its
declared id plus a topic, `design-constraints-<topic>` or
`design-priorities-<topic>`, the whole id 41 characters at most.

**With question sets** (rework, `design-constraints`): asked through a
driver. Default: the recommended constraint.

**Without question sets** (`design-constraints`): the recommended constraint,
recorded as the node's assumption.

**With question sets** (rework, `design-priorities`): asked in the same
request. Default: the recommended priority.

**Without question sets** (`design-priorities`): the recommended priority,
recorded as the node's assumption.

## `review`

Review the work and write `verification/review-findings.json`.

**With question sets** (rework, `review-findings`): each finding asked through
a driver, in this node's one request. Default: the recommended choice.

**Without question sets** (`review-findings`): the recommended choice,
recorded as the node's assumption.

## `convergence`

Converge on the open decision areas.

**With question sets** (rework, `convergence-decisions`): each area asked
through a driver, in this node's one request. Default: the recommended
alternative.

**Without question sets** (`convergence-decisions`): the recommended
alternative, recorded as the node's assumption.

## `triage`

Triage the findings, then settle the choices they leave. Each question id is
its declared id plus a topic, `triage-findings-<topic>` or
`triage-choices-<topic>`, the whole id 41 characters at most.

**With question sets** (rework, `triage-findings`): each finding asked through
a driver. Default: the recommended choice.

**Without question sets** (`triage-findings`): the recommended choice,
recorded as the node's assumption.

**With question sets** (rework, `triage-choices`): asked in the same request.
Default: the recommended choice.

**Without question sets** (`triage-choices`): the recommended choice, recorded
as the node's assumption.
