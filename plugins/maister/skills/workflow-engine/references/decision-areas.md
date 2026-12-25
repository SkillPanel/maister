# The decision areas

A brainstorm ends with alternatives grouped by decision area: the separate choices the problem
holds, each with its own question, its own ranked alternatives and its own recommendation. The
decision areas file is that grouping written down for a machine as well as a person. The solution
brainstormer writes it as `decision-areas.json` beside its markdown — research's
`outputs/solution-exploration.md`, product design's `analysis/alternatives.md` — and the brainstorm
node declares it as its `decision_areas` artifact. The convergence node reads it through the
engine's `area-brief` verb (its row: `references/verbs.md` § *The verbs some steps call* § `area-brief`), which asks each area from the file: in the terminal one area at a
time, and for a cockpit every area in one question set, each carrying its full write-up.

The verb renders and never writes words of its own. Every content sentence a user sees comes from
the file; the verb adds only the fixed labels listed under *What the verb adds*. That is what lets
the terminal and a cockpit show the same text, and what lets a change in that text be reviewed.

The markdown stays the document a person reads. The file carries the same areas, the same
alternatives in the same order and the same recommendations, so the two never disagree.

## The shape

```json
{"version": 1,
 "source": {"path": "outputs/solution-exploration.md", "sha256": "<64 lowercase hex digits>"},
 "areas": [{"id": "storage", "area": "Storage", "question": "Where do shared calendars live?",
   "why": "It fixes what a later migration costs.", "depends_on": [],
   "recommendation": {"alternative": "same-db", "reason": "No new service to run"},
   "alternatives": [
     {"id": "same-db", "title": "Same database", "description": "Add a sharing table beside the calendars.", "pros": ["No new service"], "cons": ["Couples the schemas"], "key_pro": "No new service", "key_con": "Couples the schemas"},
     {"id": "own-service", "title": "Own service", "description": "Run sharing as its own service.", "pros": ["Scales alone"], "cons": ["One more deploy"], "key_pro": "Scales alone", "key_con": "One more deploy"}]}]}
```

| Key | Rule |
|---|---|
| `version` | The bare number `1`; any other value is refused |
| `source` | `{path, sha256}`, both required |
| `source.path` | The markdown the file was written from, relative to the task directory, `/`-separated, no `..`, not absolute |
| `source.sha256` | 64 lowercase hex digits: the SHA-256 of that file's bytes as written |
| `areas` | A non-empty list, in the order the areas are asked |
| `areas[].id` | A slug, `^[a-z][a-z0-9-]*$`, unique in the file, at most 19 characters: the area is asked as `convergence-decisions-<area id>`, which keeps the question id rule's 41 |
| `areas[].area` | The area's name, one line |
| `areas[].question` | The area's question, one line, in the task's words |
| `areas[].why` | Why the decision matters, text |
| `areas[].depends_on` | Optional. Area ids, each listed **earlier** in `areas`, no duplicates, never the area's own id |
| `areas[].visual` | Optional bool: the area's alternatives differ in what a person sees; a product-design convergence names their sketches |
| `areas[].screen` | Optional, one line, on a `visual` area: the screen its alternatives change, by the name the product shows for it, or `new` when they draw a screen the product does not have yet. A sketch of an alternative then starts from that screen as it is. It is data for the step that draws the sketches, and no question shows it |
| `areas[].addressee` | Optional, `technical` and nothing else: every alternative is a way to build the same product and no project standard or existing code already decides between them, so the area is for the step's technical person (`references/in-node-questions.md` § *A technical choice*). Left out, the area is for the step's own person |
| `areas[].subject` | Optional, never beside `addressee`: what the area is about, `{kind: product-scope}` or `{kind: role, about: <the task's words for the role>}`, written only when the task's own text names it (`references/in-node-questions.md` § *The subject of a question*). Carried onto the driven question; no question shows it |
| `areas[].directions` | Optional bool, on the first area only and on at most one: the area's alternatives are whole directions, each what a person sees across the screens. A gate whose continue marks a direction asks this area (`references/grammar.md` § 6); no rule card asks it. Left out, every area is a rule card, as before the key existed |
| `areas[].alternatives` | At least 2, in the brainstormer's rank order, strongest first; one to ten on the direction area |
| `alternatives[].id` | A slug, unique in its area; `other`, `more-details` and `investigate-first` are reserved |
| `alternatives[].title` | One line |
| `alternatives[].description` | Text, two to three sentences (guidance, not checked) |
| `alternatives[].pros` / `cons` | Non-empty lists of text, strongest first |
| `alternatives[].key_pro` / `key_con` | One line each: the short forms an option's description shows |
| `alternatives[].moves` | Optional bool, on a direction only: motion or live state decides the direction, so a picture alone cannot show it, and the direction step offers to make it clickable first. Anywhere else the key is unknown |
| `areas[].recommendation` | A required key: `{alternative, reason}`, or `null` when the area is left open |
| `recommendation.alternative` | An alternative id of this area |
| `recommendation.reason` | One line |

The keys are closed at every level: a key the table does not name is a fault, not something a
reader skips. `recommendation` is required even when it is `null`, so "left open" is told apart
from "forgot". An area left open is asked with no option marked and no default.

**Plain text.** Every string in the file is plain text. Inline code in backticks is allowed — the
`rich` profile keeps it, the plain profile drops the backticks — but no bold and no list markers:
the verb adds its own emphasis and its own lists, and a string that carries either renders twice
over. A title and a description say what people will see or get, by the rule on an option in
`references/in-node-questions.md` § *When a question suspends*. No string names a file, a command or a way to answer either: each one is read as a
question, its why or an option (`references/in-node-questions.md` § *How a question is asked*, its *A question says
what is decided* rule). This is guidance, not checked.

## Who writes it

The solution brainstormer, at the path its caller passes as `areas_output_path` (beside its
markdown by default). It writes the file after the markdown is final, stamps `source` with the
markdown's path and the SHA-256 of its bytes, and writes it again whenever the markdown is revised
in place. A brainstorm that cannot write the file says so; the brainstorm node then records the
artifact absent with that reason, and convergence asks as it did before the file existed.

**A correction.** A correction to the markdown — a revise note, or an answer during the
convergence saying an alternative is wrong, missing or misdescribed — is the brainstormer's to
make. It is re-delegated with the note, the markdown, `areas_output_path` and this page's path,
and it revises both: the markdown in place, then the whole file rewritten from it and stamped
again. The session never edits the markdown alone and never patches the file's text: the first
leaves the file stale, the second leaves it unparseable. Before the node that asked for the
correction goes on, it runs the check form, `area-brief --check`, with `--node` the brainstorm
node while that node runs and the convergence node otherwise. A fallback warning re-delegates the
brainstormer once more, to rebuild the file from the markdown as it now stands; a second leaves
the warning in the node's summary, and convergence composes from the markdown.

A change note on a whole set of areas is read as a correction: when it changes an alternative or
adds an area, the brainstormer is re-delegated with the note and `area-brief --check` follows, as
above; a pure pick is recorded as the person's choice. Then `area-brief --area` names the areas
still open, reopened or added, and the set it writes lists as `reopened` the named areas already
answered in this attempt; an area left unnamed is not asked again.

## Who reads it

The `area-brief` verb, from the convergence node that asks the areas. It finds the file through
that node's `with: decision_areas` reference to the brainstorm node's declared artifact — never
by guessing a path — and judges the file whole before it renders any area of it. Its check form,
`--check` alone, renders nothing: it reports `{file, source, areas}`, the area ids in order, for
a file that is valid and fresh, or the warning below. Under `--check` the brainstorm node may name
itself, while it runs, to check the file it declares.

The direction area is read by the engine for the gate whose continue marks a direction, never by
the rule cards: `area-brief` lists, asks and checks every other area, and an `--area` naming the
direction area is refused as unknown. The gate's directions, the version drawn of them and its
recorded mark come from one reader in the engine, so the picker, a driver's request, the state
writer and every step after the gate read the same directions.

## The check

The check reads the whole file and reports the **first** fault as one line,
`<reason> at <dotted.path>`, with the root shown as `(root)` — for example
`unknown-key at areas.1.alternatives.0.summary`, or `version at version`. A file with any fault
is refused whole: no area is ever rendered from it. The reasons are a closed set:

| Reason | Meaning |
|---|---|
| `not-json` | The bytes do not parse as JSON |
| `wrong-type` | A value has the wrong type — a list where text belongs, text where an object belongs — or a direction area holds more than ten directions |
| `version` | `version` is not the bare number `1` |
| `missing-key` | A required key is absent |
| `unknown-key` | A key the shape does not name, `moves` on an alternative of any area but the direction area among them |
| `empty` | A string, list or object that must hold something is empty |
| `not-one-line` | A one-line value holds a line break |
| `bad-id` | An area or alternative id is not a slug |
| `id-too-long` | An area id is past 19 characters, so its question id would break the question id rule |
| `duplicate` | An id repeats where it must be unique, `depends_on` names an area twice, or a second area carries `directions: true` |
| `too-few` | An area has fewer than two alternatives, or the direction area none |
| `reserved-id` | An alternative is named `other`, `more-details` or `investigate-first` |
| `unknown-alternative` | `recommendation.alternative` names no alternative of its area |
| `unknown-area` | `depends_on` names an area id the file does not hold |
| `depends-order` | `depends_on` names the area itself or an area listed after it, or the direction area is not listed first |
| `bad-path` | `source.path` is absolute, holds `..`, or is not `/`-separated |
| `bad-digest` | `source.sha256` is not 64 lowercase hex digits |

A file that passes is then checked for freshness. `source.path` must be the markdown the
brainstorm node declares beside the file — another of that node's declared artifacts, research's
`outputs/solution-exploration.md` or product design's `analysis/alternatives.md` — and the
SHA-256 of its bytes must equal `source.sha256`. A file stamped from any other markdown, or a
markdown edited after the stamp, makes the file stale, and a stale file is never briefed — its
areas may no longer say what the document says.

**An unknown version.** A later shape raises `version`. A reader refuses a version it does not
know as `version at version` rather than guessing at its keys; the convergence node then composes
the areas from the markdown, as it does for a file that is missing, invalid or stale. None of
these stops the run: each is a warning, and the node carries on without the file.

**The warnings.** Each is one line, `<code>:<task-relative path>[:<detail>]`, and each means the
node composes every area from the markdown:

| Warning | When |
|---|---|
| `decision-areas-missing:<path>` | The file is not there; `:not-declared` in place of a path when the node names no file, `:producer-not-completed` after the path when its brainstorm did not complete |
| `decision-areas-unreadable:<path>:<code>` | The file exists but cannot be read; the detail is the error code |
| `decision-areas-invalid:<path>:<fault>` | The file fails the check; the detail is its first fault |
| `decision-areas-stale:<path>:<source>[:<detail>]` | The markdown's bytes no longer match the stamp; `:source-unreadable` when the markdown cannot be read, `:source-not-declared` when `source.path` is not the markdown the brainstorm declares |
| `decision-areas-unwritable:<patch path>:<code>` | The driven question set could not be written to the patch file; nothing was written and no temp is left |
| `decision-areas-no-direction-area:<path>` | Only when a brainstorm whose areas a marking gate asks checks its own file: no area carries `directions: true` |

## What the verb adds

These labels and separators are the only text the verb adds. Everything else comes from the file.

**The question** (every form):

- the first line: the area name, the separator `: `, then the question;
- `Why it matters:` followed by `why`;
- for an area whose `addressee` is `technical`, the line
  "A technical choice: it shapes how this is built, not what the product does or who may do it.";
- `Depends on:` followed by the names of the areas in `depends_on`, ending with a stop — only
  when the area depends on another;
- one line per alternative in rank order: `<title>`, the separator ` — `, then
  `Pro: <key_pro>`, the separator ` · `, then `Con: <key_con>`.

**The options.**

- The recommended alternative comes first, its label the title followed by `(Recommended)`.
- In the `rich` profile every alternative's description is `Pro: <key_pro> · Con: <key_con>`; the
  recommended one's goes on with a stop, then `Why recommended:` and the recommendation's reason as a
  sentence. At most three alternatives are offered, the
  recommended one and then the rank order. When more exist, the question ends with
  `Also offered, not listed:`, the titles left out, comma-separated, and `; name one to choose it.`
- In the plain profile every alternative is offered, labels only, and the question ends with
  `Recommended:` followed by `<title> — <reason>`, closed by a stop only when the reason has none.
- The last option is `More details`, with the description
  "Shows every alternative in full, then asks this again. Nothing is recorded." Choosing it shows
  the write-up and asks the same area again; it is never recorded as an answer. The one form
  without it is the `rich` profile of an area that offers `Investigate first`, below.

**The `rich` question's limit.** No option carries a preview: the question and the descriptions
are what a person reads. The `rich` question is held to 1,800 characters: past it, each
alternative's line is its title alone, its pro and con left to its description, and past that
`Why it matters:` keeps the sentences that fit, closed by `(The rest is under More details.)`.
The area's first line and the closing lines are never shortened.

**The write-up** — what More details or a typed "details" shows, and what a cockpit question
carries as its details:
the area name in bold, the question, the `Why it matters:` line and, when set, the `Depends on:`
line; then each alternative in rank order — its title in bold, followed by `(Recommended)` on the
recommended one, its description, then `Pros:` and `Cons:` as lists. It ends with `Recommended:`
followed by `<title> — <reason>` when the area has a recommendation. The write-up is never
clipped, and it is the same text in the terminal and in a cockpit request.

**Sketches and Investigate first** — only when the convergence node's `with:` names `sketches`, a
mockup folder relative to the task directory. Nothing here joins the question's own lines above,
its `why` or an alternative's label: a path is data and material, never question text
(`references/in-node-questions.md` § *How a question is asked*, its *A question says what is decided* rule).

The choice `Investigate first` (id `investigate-first`) is offered on every area, with this
description:
Checks what you name, or what is least certain here, in the code and the docs, then asks this again.

- In the plain profile it is an option before More details, the question says what it does in
  the line `Investigate first — <description>` before `Recommended:`. The form the `--ask` call
  carries holds the choice alone: what to check is asked after it, as a message, only when the
  option is chosen.
- In the `rich` profile it is the last option, always, after at most three alternatives, with
  that description. It takes the slot More details has without it, so that form
  lists no More details: the question's last line is `Type "details" for the full context.`,
  below the `Also offered, not listed:` line when there is one, and the output's `details` is
  `typed`, where every other form's is `option`.
- In a cockpit's question set it is each entry's last option, and `allow_other` is written true.
  The entry's `why` is the area's own.

A `visual` area's sketches are each alternative that has one, in picker order. A sketch is
`<folder>/<area id>-<alternative id>.html`, or `<folder>/ascii-mockups.md` when that document
holds the anchor `<a id="<area id>-<alternative id>"></a>`. Every path is relative to the
repository, so it opens as written. No option names one. They are carried two ways:

- as data, on the picker's output and on each entry of a cockpit's set: `sketches`, a list of
  `{option, path, section?}` (the alternative's id, the file, and the anchor for a sketch in the
  ASCII document), and `gallery`, `<folder>/versions/<latest>/index.html` with `latest` from
  `versions/index.json`, when that page exists and the area has a sketch;
- in the write-up, as a closing block of their own: `Sketches:` followed by each as
  `<title> — <path>`, the separator ` · ` between them, then `Gallery:` and its path.

**The direction step.** These fixed texts belong to the gate whose continue marks a direction,
and to the rule cards after it. `<direction title>` stands for a direction's title from the file.

- The clickable row's label: `Make <direction title> clickable`.
- The line naming the clickable round when the row does not:
  Any direction can be made clickable: name it with the word clickable.
- The same line once a direction has its clickable page, which no row offers to make again:
  Any other direction can be made clickable: name it with the word clickable.
- The line naming the comment round, shown, like the two above, only when the directions were
  drawn: Words that name a screen go to the next drawing as a comment on it.
- The line closing the question once the gate has spent its revises:
  No drawing rounds are left at this checkpoint: choose a direction, or stop.
- The note a round of more directions takes when none is given:
  Draw two or three directions unlike the ones listed
- Once a direction is marked, every rule card's question and write-up carry the line
  `Chosen direction: <direction title>` after `Why it matters:` and any `Depends on:` line; a
  driven entry's `why` ends with it.

**Question ids.** Each area is asked and recorded as `convergence-decisions-<area id>`, in every
mode, so a re-ask after a revise lands on the same id.

No schema file ships with the shape; this page and the engine's check are the whole of it.
