# Second check workflow — node prose

The node-by-node companion to `second-check.yml`.

## `verification`

**Does.** Changes nothing in the project: no fix, no commit, no edit of the
first run's folder. Invoke the verifier with `fixes: off`: it runs one
verification cycle, through the verification runner when the run records
`nested` delegation and here otherwise. The review brief it builds names the
first run's documents and lists that run's open points, so pass it nothing more.

**When a review or the test run gives no result**, the merge warns
`second-check-unfinished` and records no answers. Send that one again and merge
again. When it cannot give one, record this step failed with the reason: a check
that broke off is never offered as a finished one.

**Writes.** The verdict and the answers are the engine's records, made by the
merge. Never word a point's answer yourself.

**Summary.** A `headline` saying in plain words what the check found; the verdict and
what was run in `summary`. **The `risks` hold only what is new**: each open critical
or warning finding is an `open` risk with its fix as `change`, its name,
`finding-<number>`, as `point`, and what the report says it holds up; each
`carried_risks` entry of `verification/findings.json` is an `open` risk too.
The first run's points are drawn from the engine's record, so never repeat
one. The engine lists a critical one first and then recommends no answer.

**Budget.** Send a review that gave no result again before recording the step failed.

## `verification-approval`

**Exception.** This checkpoint is the last thing the run owes, so the answer to it
is followed by the closing patch, in the same turn. In a run that records
`classes_questions`, run `gate-brief --node=held-approval` before that patch and
before any close-out, as the engine's `references/gates.md` § *Ending a dispatched run* says, and
close as that section's outcomes direct. A person who wants a point fixed is
told the way the option names; fix nothing here.

**Under a dispatch driver, publish the close-out through the outbox close-out
verb once the closing patch has recorded the run finished** — the summary the
seed's close-out contract asks for, carrying how many points are gone, still
there or could not be told, and what is new. The engine refuses a dispatched
run that reaches its end with no close-out in the outbox (`RUN-FAILED:
closeout-unpublished`). A commit the task or the seed asks for goes between the
closing patch and the close-out and never ends the turn: the close-out and
`run-complete` follow in the same turn, even when the commit's hooks or tests
take a while. The driver's rule on committing the run's files wins
(`references/gates.md` § *Ending a dispatched run*). Under a terminal driver
there is no outbox, and the skill's closing message is what the user gets
instead.
