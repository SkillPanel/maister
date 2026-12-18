# The delivery scope

A design ends by saying where the work lands: which repositories change, what changes in each,
and in what order. The delivery scope is that answer written down for a machine as well as a
person. Product design's hand-off writes it as `outputs/delivery-scope.yml` in its task
directory, exposed as the workflow output `delivery_scope`. Whatever plans the delivery reads it
to start one development run per member in scope, a member's run after the runs it depends on.

Every discovery path ends with one. A run with nothing to scope still writes the file, so a reader
never has to tell "no scope" from "a scope nobody wrote".

## The shape

```yaml
version: 1
members:
  - name: api
    title: "Guest sharing with a permission check"
    statement: "Add the guest-sharing endpoint and its permission check"
    depends_on: []
  - name: web
    title: "Share dialog and guest calendar view"
    statement: "Add the share dialog and the guest calendar view"
    depends_on: [api]
out_of_scope:
  - {name: mobile, reason: "Guests use the web view; the app is unchanged"}
```

| Key | Rule |
|---|---|
| `version` | The bare number `1`. A later shape raises it; a reader refuses a version it does not know rather than guessing |
| `members` | A list with at least one entry, in the order a person would read the work |
| `members[].name` | The member the work lands in — see *Where the names come from* |
| `members[].title` | Optional. One line, about 60 characters: the change in that member named in plain words — what changes, never how, and no file, table or column name |
| `members[].statement` | One line: the work in that member, in plain words — every agreed point that lands there, and each agreed exclusion that touches it, stated as left out. It holds the whole of the work, whatever the title says |
| `members[].depends_on` | A list, possibly empty, of other in-scope member names whose work this member's work needs first. No cycles, and no member names itself |
| `out_of_scope` | A list, possibly empty |
| `out_of_scope[].name` | A member left out |
| `out_of_scope[].reason` | One line: why it is left out |

No name appears twice across the two lists. The file is written in the YAML subset the workflow
engine reads (the grammar reference beside the engine skill, § 2): no block scalars, no anchors,
a flow collection or a quoted scalar on one line.

A writer gives every member both a `title` and a `statement`: the title is what a reader shows
where it names the member's work — a list, a heading, a step — and the statement is the work
itself, handed on whole. A reader shows the statement where a member has no title, so a file
written without titles reads as before.

The engine checks the file against this shape and these rules when the step that writes it
closes, and again before the scope is put up for approval. A file off the shape is refused
`delivery-scope-invalid`, one line per problem naming the key and what to write instead; the
step rewrites the file and closes again. A title's length is guidance, never a refusal: the
closing write lands and notes each title that runs well past it, for the step to shorten.

## Where the names come from

**In a workspace** — the project root holds the workspace manifest, `.maister/umbrella.yml` — the
names are the keys of the manifest's `members:` map, spelled exactly as there. Every member the
manifest declares appears exactly once, in scope or out of it, so the operator who approves the
scope sees what was left out and why. Only the names come from the manifest, never its shape:
the manifest keys its members by name, while both lists here hold entries, each carrying its
own `name`.

**In a single repository** — no manifest — the scope has one member: the repository's directory
name (the top level of its git checkout, or the project root when it is not one), the feature's
short name as its title, the feature in one line as its statement, `depends_on: []`, and
`out_of_scope: []`. With no other member to leave out, the agreed exclusions live in the
statement and in the brief's scope layer.

## Agreed points

A scope is written from what the design agreed, not summarised from it. Every point the run
settled — a decision, an in-scope or out-of-scope item of the specification, an open item later
settled, a user story — is carried into the statement of the member it changes, or named as left
out with why. A statement that is shorter than what was agreed for its member is a dropped point,
and a scope with no exclusion after a design that agreed some has dropped them. The title carries
none of this: it names the change, and a point that appears only there is a dropped point too.

## In a summary

Where a step or a checkpoint tells a reader about the scope, it says what the scope lists and
what it was written from: "The delivery scope lists the two repositories this change touches,
`api` before `web`, written from what the design agreed; `mobile` is left out." To the reader a
member is a repository, and a scope with one member is "this repository alone". The file's path
and the word "member" stay out of that sentence (the workflow engine's
`references/node-summaries.md` § *In the words of the reader*); the file is among the step's
`artifacts`.

## Approval

The scope is approved with the product brief, which carries it as a layer in plain sentences —
each member in scope under its title, with what changes there and what it waits for, then each
member left out with its reason, then each agreed exclusion. Revising that layer rewrites the
brief and the file together, so the two never disagree.

Approval is never recommended while an agreed point is missing. The writer checks the scope
against the agreed points before asking; each one missing is an `open` risk naming it, and the
recommendation is to add it — at a gate, the revise that rewrites the scope, its reason naming
what is missing (the workflow engine's `references/gates.md` § *Before every gate — the gate brief*, `recommends`). The person still
decides.
