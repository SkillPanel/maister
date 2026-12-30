# Explainer Page Style Guide

Shared conventions for the writer of an explainer page: one designed HTML page that answers a question from several finished documents. The writer reaches this file through the `html:` line of the `run-context` block in its prompt, which names it only while the step has an explainer to write. Every other page of a run — the page of each document a workflow declares in `html_companions` (the workflow engine's `references/grammar.md` § 3.2) — is drawn by the engine from its markdown, complete with no script; no writer writes or edits one.

## Hard Rules

1. **Self-contained single file** — no external CSS/JS/fonts/CDNs. The family's styles and script are put into the page's two marked places by the engine; the page's own `<style>` follows the first. Images only via relative paths within the task directory (e.g., screenshots) or inline SVG.
2. **An explainer never says what its sources do not** — every figure is one a source states, and every section links to the source section holding its evidence.
3. **Relative links only** — link to the suite's pages relative to the explainer's own location.
4. **Never block the workflow** — if the page cannot be written, keep every document as it is, note the miss in your output, continue.

## The two marked places (required)

An explainer carries two places for the run's family of pages, each a pair of comments with nothing between them:

```html
<head> … <!-- family:styles --><!-- /family:styles -->
<style> /* the page's own rules */ </style> </head>
<body class="fam"> … <!-- family:bar --><!-- /family:bar --></body>
```

The first sits in the `<head>`, before the page's own `<style>`; the second is the last thing in the `<body>`. Once the page is written, `node <plugin root>/skills/workflow-engine/scripts/workflow.mjs draw-pages --file=<page>` fills them: one `<style>` with the family's styles in the first, one `<script>` with the family's script in the second, and the run's facts on the `<body>`. The engine fills them again at every state write, so what is between them is never the writer's. With the script, the page carries the run's bar and pages menu like every other page of the run; on a page sent alone, which cannot read the run's data, its links to the suite's pages read as plain text. With no script it is complete and its links are links. An explainer with no marked places is left as it is. There is no breadcrumb: the bar replaces it, and no writer edits another page of the suite.

## The family's tokens

The page's own rules are written under the family's root class, `.fam` on the `<body>`, and take every colour and shadow from the family's tokens by name, so the page follows the light and dark side the bar switches:

| Tokens | For |
|---|---|
| `--bg`, `--surface`, `--surface-2`, `--surface-hover`, `--stage` | The page, a card, a quiet fill, a row under the pointer, a frame around a picture |
| `--border` | Rules and outlines |
| `--text`, `--dim`, `--faint` | Words, secondary words, marks |
| `--accent`, `--accent-soft`, `--on-accent` | Links and the chosen or recommended mark, its fill, words on it |
| `--ok`, `--ok-soft`, `--warn`, `--warn-soft`, `--crit`, `--crit-soft`, `--info`, `--info-soft` | A state or severity and its fill |
| `--shadow`, `--pop` | A card's shadow, a raised layer's |

Write no colour of your own and no `prefers-color-scheme` rule: the family's dark side sets the same tokens. The family's styles also give type, cards, pills, tables and folds their look under `.fam`; the page may use them as they are.

## Explainer page

One designed page built from several finished documents, with no markdown twin. It is named `<subject>-explainer.html` and sits beside the artifact it explains. Its answer header comes first, in place of a TL;DR, and it has no `tldr` section.

**Order.** The page opens with the answer: a `<header>` holding, in order, the question the page answers as one line, a `<p class="question">` ending in a question mark, above the `<h1>` answer sentence, which says in plain words what the reader gets or learns, with no file, function or path name; the biggest stated number; 3-5 headline tiles of stated numbers; and one `a.evidence` link to the section where the answer is stated. Then, each only when its material exists:

1. a diagram for a mechanism, as inline SVG with labels as text nodes, or ASCII in `<pre>`;
2. charts for numbers, as HTML bars or SVG drawn to scale, each value written as text beside its mark;
3. a to-scale timeline for an incident, times as text;
4. the options side by side as columns against the same real cases as rows, with the recommended or chosen column marked;
5. the decisions with worked cases, or the recommendations with worked cases when nothing was decided. Each decision is a card with its badge, a worked case a source states and its own evidence link;
6. when the caller gives the checkpoint's answers, one `<aside class="answers" id="answers">` last, outside the sections, with an `<h2 id="what-each-answer-leads-to">` and one list item per answer, its label in `<b>` and its outcome after a dash, word for word, and no evidence link.

**Evidence links.** Every block is a `<section>` that opens with an `<h2>` and holds at least one `<a class="evidence" href="<page>#<heading id>">`. The answer header holds one as well. The href is a relative path to a page of the suite, with the id of the heading that holds the evidence.

**Numbers.** Stated numbers only: no computed share, sum, difference or rounding. Tiles, axis ticks and the `title`, `aria-label` and `alt` values follow the same rule. Each figure reads alone: its label says what is counted, of what, and for whom or when, without the text around it ("Tests that pass, of 214", not "Passing"). A worked case is a case a source states, with that source's figures. When no source states one, the case is told in words with no new figure.

**Self-contained.** Its own `<style>` follows the first marked place and is built on the family's tokens. A rule that sets a font size sets its line height too: the page's own is 18 px, and larger text prints over its neighbours at it. No external fonts, CSS or JS, and no `<link>`. No raw Mermaid (`class="mermaid"` or a mermaid fence). Images only by relative path.

**The check.** The page passes the check command before it is handed back: `node <plugin root>/skills/orchestrator-framework/scripts/check-explainer.mjs --page=<page> --source=<source>`, one `--source` per source file or folder. Exit 0 means no finding, exit 1 lists findings to correct or remove, exit 2 means the check could not run.

## Heading anchors (required)

Every page the engine draws gives each heading of its markdown an element whose `id` is that heading's GitHub-style slug, so an explainer links to the section that holds its evidence by that id; an `.md` document of the suite is linked by the same slug. The slug of a heading:

1. Remove inline code marks and `*`.
2. Replace a link by its text, and keep `_`.
3. Lowercase.
4. Delete every character that is not a Unicode letter, mark, number, `_`, `-` or space.
5. Turn each space into `-`, so "A — B" becomes `a--b`.
6. Suffix a repeat with `-1`, `-2` and so on.

## Tone & Size

- Same severity vocabulary everywhere: `critical` / `warning` / `info`.
- Prefer tables and badges over prose paragraphs; prefer `<details>` over scrolling walls.
- Keep total file size reasonable (<150KB excluding referenced images); no base64-embedded screenshots — reference them relatively.
