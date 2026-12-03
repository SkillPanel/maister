# Design decisions: sharing a calendar

## TL;DR

- The direction takes the answers to the three areas as given.

## Key Decisions

- **Storage: a calendar feed**, chosen by you.
- **Sharing screen: Share dialog**, chosen by you.

## Open Questions / Risks

- Guests may not see the feed → the specification says how a link is revoked.

## The chosen direction

Sharing is one dialog on the calendar, backed by a feed.

```
+-----------------+
| Share calendar  |
| [x] Anyone      |
+-----------------+
```

## Notes

A section the page has no view for.
