# Explainer Page Style Guide

Shared conventions for the writer of an explainer page: one designed HTML page that answers a question from several finished documents. The writer reaches this file through the `html:` line of the `run-context` block in its prompt, which names it only while the step has an explainer to write. Every other page of a run — the page of each document a workflow declares in `html_companions` (the workflow engine's `references/grammar.md` § 3.2) — is drawn by the engine from its markdown, complete with no script; no writer writes or edits one.

## Hard Rules

1. **Self-contained single file** — inline `<style>`, no external CSS/JS/fonts/CDNs. Images only via relative paths within the task directory (e.g., screenshots) or inline SVG.
2. **An explainer never says what its sources do not** — every figure is one a source states, and every section links to the source section holding its evidence.
3. **Relative links only** — link to the suite's pages relative to the explainer's own location.
4. **Never block the workflow** — if the page cannot be written, keep every document as it is, note the miss in your output, continue.

## Cross-Report Navigation (required)

The explainer opens with a breadcrumb bar linking the task's report suite, built from the `report_suite` its writer is given. Paths are relative to the explainer's own directory; link only pages that exist on disk:

```html
<nav class="crumbs">
  <a href="../dashboard.html">← Dashboard</a>
  <span class="here">Explainer</span> <a href="research-report.html">Report</a>
  <a href="research-report.md" target="_blank" rel="noopener" class="md">report md ↗</a>
</nav>
```

The explainer itself is plain text under its label; the md link is that of the artifact the explainer sits beside, labelled by it (`report md ↗`). **All `.md` links open in a new tab** (`target="_blank" rel="noopener"`), everywhere on the page. HTML-to-HTML navigation stays in-tab.

```css
.crumbs { display:flex; gap:14px; font-size:13px; margin-bottom:18px; flex-wrap:wrap; }
.crumbs a.md { margin-left:auto; color:var(--dim); }
.crumbs .here { font-weight:650; color:var(--text); }
```

## Standard CSS Block

The explainer's `<style>` starts from this block, verbatim (extend below it as needed):

```css
:root {
  --bg:#f6f7f9; --surface:#fff; --border:#e2e5ea; --text:#1a1d23; --dim:#6b7280;
  --accent:#4f46e5; --accent-soft:#eef2ff; --ok:#16a34a; --ok-soft:#ecfdf3;
  --warn:#d97706; --warn-soft:#fffbeb; --crit:#dc2626; --crit-soft:#fef2f2;
  --info:#2563eb; --info-soft:#eff6ff; --radius:10px;
}
@media (prefers-color-scheme: dark) {
  :root { --bg:#111418; --surface:#1a1f26; --border:#2e3640; --text:#e6e9ee; --dim:#9aa4b2;
    --accent:#818cf8; --accent-soft:#26294a; --ok:#4ade80; --ok-soft:#11291a;
    --warn:#fbbf24; --warn-soft:#2e2410; --crit:#f87171; --crit-soft:#321616;
    --info:#60a5fa; --info-soft:#15233a; }
}
* { box-sizing:border-box; }
body { margin:0 auto; max-width:1100px; padding:24px 20px 64px; background:var(--bg);
  color:var(--text); font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif; }
a { color:var(--accent); text-decoration:none; } a:hover { text-decoration:underline; }
h1 { font-size:22px; letter-spacing:-.01em; } h2 { font-size:16px; margin-top:28px; }
.card { background:var(--surface); border:1px solid var(--border); border-radius:var(--radius);
  padding:16px 18px; margin:14px 0; }
.badge { display:inline-block; font-size:11px; font-weight:600; text-transform:uppercase;
  letter-spacing:.04em; padding:2px 8px; border-radius:99px; background:var(--accent-soft); color:var(--accent); }
.sev { display:inline-block; font-size:10.5px; font-weight:700; text-transform:uppercase;
  padding:1.5px 7px; border-radius:99px; margin-right:6px; }
.sev.critical { background:var(--crit-soft); color:var(--crit); }
.sev.warning  { background:var(--warn-soft); color:var(--warn); }
.sev.info     { background:var(--info-soft); color:var(--info); }
.pass { color:var(--ok); font-weight:600; } .fail { color:var(--crit); font-weight:600; }
table { width:100%; border-collapse:collapse; }
th, td { text-align:left; padding:7px 10px; border-bottom:1px solid var(--border); vertical-align:top; }
th { font-size:11.5px; text-transform:uppercase; letter-spacing:.04em; color:var(--dim); }
code { font-family:ui-monospace,SFMono-Regular,Menlo,monospace; font-size:12.5px;
  background:var(--accent-soft); padding:1px 5px; border-radius:4px; }
img.shot { max-width:100%; border:1px solid var(--border); border-radius:var(--radius); }
details > summary { cursor:pointer; font-weight:600; }
.tiles { display:flex; gap:10px; flex-wrap:wrap; margin:14px 0; }
.tile { background:var(--surface); border:1px solid var(--border); border-radius:var(--radius);
  padding:10px 16px; text-align:center; min-width:90px; }
.tile b { display:block; font-size:20px; letter-spacing:-.01em; }
.tile span { font-size:10.5px; text-transform:uppercase; letter-spacing:.05em; color:var(--dim); }
```

## Explainer page

One designed page built from several finished documents, with no markdown twin. It is named `<subject>-explainer.html` and sits beside the artifact it explains. Its answer header comes first, in place of a TL;DR, and it has no `tldr` section.

**Order.** The page opens with the breadcrumb, then the answer: a `<header>` with an `<h1>` answer sentence, the biggest stated number, and 3-5 headline tiles of stated numbers. Then, each only when its material exists:

1. a diagram for a mechanism, as inline SVG with labels as text nodes, or ASCII in `<pre>`;
2. charts for numbers, as HTML bars or SVG drawn to scale, each value written as text beside its mark;
3. a to-scale timeline for an incident, times as text;
4. the options side by side as columns against the same real cases as rows, with the recommended or chosen column marked;
5. the decisions with worked cases, or the recommendations with worked cases when nothing was decided. Each decision is a card with its badge, a worked case a source states and its own evidence link.

**Evidence links.** Every block is a `<section>` that opens with an `<h2>` and holds at least one `<a class="evidence" href="<page>#<heading id>">`. The answer header holds one as well. The href is a relative path to a page of the suite, with the id of the heading that holds the evidence.

**Numbers.** Stated numbers only: no computed share, sum, difference or rounding. Tiles, axis ticks and the `title`, `aria-label` and `alt` values follow the same rule. A worked case is a case a source states, with that source's figures. When no source states one, the case is told in words with no new figure.

**Self-contained.** Inline `<style>` built on the standard CSS tokens, dark mode included. No external fonts, CSS or JS, and no `<link>`. No raw Mermaid (`class="mermaid"` or a mermaid fence). Images only by relative path.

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
