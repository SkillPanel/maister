# How should the todo list show overdue items?

## Context

The todo list shows every item in one flat list, ordered by due date, and an overdue item looks
like any other. The row is the `TodoRow` component. The product already has a red badge, used
for errors, and no standard says how a late item is shown.

## Options considered

### Overdue marker

How an overdue item is marked in its row.

- **Red badge**: an "Overdue" badge after the title. Pros: reuses the badge the product has; read
  at a glance. Cons: a third badge in a row that can already hold two. Cost: small, one component
  reused.
- **Tinted row**: the whole row on a light red background. Pros: seen without reading. Cons: a new
  row state to draw for dark mode. Cost: small, one style.
- **Date in red**: the due date in red text. Pros: no new element. Cons: easy to miss, and colour
  alone carries the meaning. Cost: small, one style.

### Placement

Where overdue items sit in the list.

- **Own section**: an "Overdue" section above the list. Pros: nothing overdue is below the fold.
  Cons: the list has two orders. Cost: medium, the list groups its rows.
- **In place**: each item stays where its due date puts it. Pros: one order, and nothing moves.
  Cons: an old item can sit far down. Cost: small, nothing changes.

## Decision

- **Overdue marker**: Red badge, as recommended: it reuses the badge the product already has.
- **Placement**: Own section, as recommended: nothing overdue is below the fold.

Mockups: yes — the options differ in how a row and the list look. Gallery:
[the sketches](mockups/versions/v001/index.html); the chosen screens are
[overdue-marker-red-badge](mockups/overdue-marker-red-badge.html) and
[placement-own-section](mockups/placement-own-section.html).

## Consequences

Overdue items are seen first and read as late without a date being compared. The list gains a
second order, which sorting and paging must keep.

## Unknown, to check

- Whether the badge reads as an error to people who know it from failed uploads: ask two users.

## Proposed issues or slices

- Add the "Overdue" badge to `TodoRow`.
- Group overdue items in a section above the list.
